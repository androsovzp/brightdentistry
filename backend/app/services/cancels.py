"""Вкладка «Скасування» екрана «Дзвінки»: чому візит скасували чи перенесли.

ClinicCards не віддає через API примітку, у якій адміністратори пишуть причину. Тому причину обирають у панелі одним
натисканням, а «Статистика» рахує їх. Сам візит панель не змінює: лише записує причину поруч.

Коли візит скасували, ClinicCards теж не каже. noticed_at — мить, коли синхронізація вперше побачила зміну статусу;
для візитів, скасованих до появи вкладки, вона порожня.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import datetime, time, timedelta
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc, today_local
from app.config import get_settings
from app.db.helpers import insert_ignore
from app.db.models import CallMark, CallTask, CancelReason, CcPatient, CcVisit, Staff
from app.services import events
from app.services.calls import UNSET, Refused, _ms
from app.services.cliniccards.schemas import GONE_STATUSES

# Код у базі → підпис. Нову причину досить додати тут і в panel/src/lib/cancels.js. Старі коди не видаляти: вони є в базі
REASONS = {
    "illness": "Хвороба",
    "plans": "Змінилися плани",
    "time": "Незручний час",
    "price": "Вартість",
    "other_clinic": "Обрав іншу клініку",
    "clinic": "Скасувала клініка",
    "no_contact": "Не вдалося зв'язатися",
    "other": "Інше",
}
MOVED_REASONS = REASONS | {"clinic": "Перенесла клініка"}
PERIODS = (7, 30)  # днів; дзеркало ClinicCards оновлює минулі візити за 30 днів
LEFT_DAYS = 7  # за скільки днів рахуємо «без причини» на вкладці
LIMIT = 500


def _recent(days: int):
    """Візит був не раніше ніж days днів тому (чи ще попереду) або скасування помітили за ці дні."""
    since = datetime.combine(today_local() - timedelta(days=days), time(0), tzinfo=get_settings().tz)
    return or_(CcVisit.start_at >= since, CancelReason.noticed_at >= since)


async def left_count(session: AsyncSession) -> int:
    """Скасовані візити без причини. Перенесені не рахуємо: пацієнт лишився в клініці, причина там необов'язкова."""
    return await session.scalar(
        select(func.count()).select_from(CcVisit).outerjoin(CancelReason, CancelReason.visit_id == CcVisit.visit_id)
        .where(CcVisit.status == "CANCELLED", CcVisit.missing_since.is_(None), CancelReason.reason.is_(None), _recent(LEFT_DAYS))) or 0


async def rows(session: AsyncSession, days: int) -> tuple[list[dict[str, Any]], bool]:
    """Скасовані й перенесені візити: щойно помічені — першими, решта — від найпізнішого візиту. Другий елемент — чи є ще."""
    found = (await session.execute(
        select(CcVisit, CancelReason).outerjoin(CancelReason, CancelReason.visit_id == CcVisit.visit_id)
        .where(CcVisit.status.in_(GONE_STATUSES), CcVisit.missing_since.is_(None), _recent(days))
        .order_by(CancelReason.noticed_at.is_(None), CancelReason.noticed_at.desc(), CcVisit.start_at.desc(), CcVisit.visit_id)
        .limit(LIMIT + 1))).all()
    more, found = len(found) > LIMIT, found[:LIMIT]
    ids = [v.visit_id for v, _ in found]
    patients = {p.patient_id: p for p in await session.scalars(select(CcPatient).where(
        CcPatient.patient_id.in_({v.patient_id for v, _ in found})))}
    # Підказки до причини: про що пацієнт просив у боті й що записали під час дзвінка
    asked: dict[str, set[str]] = defaultdict(set)
    for visit_id, reason in await session.execute(select(CallTask.visit_id, CallTask.reason).where(
            CallTask.visit_id.in_(ids), CallTask.reason.in_(("cancel", "reschedule")))):
        asked[visit_id].add(reason)
    notes = dict((await session.execute(select(CallMark.visit_id, CallMark.comment).where(
        CallMark.visit_id.in_(ids), CallMark.result.is_not(None), CallMark.comment.is_not(None)))).all())

    out = []
    for v, r in found:
        p = patients.get(v.patient_id)
        out.append({
            "visit": v.visit_id, "at": _ms(v.start_at), "doctor": v.doctor_name, "title": v.title,
            "kind": "cancelled" if v.status == "CANCELLED" else "moved",
            "noticedAt": _ms(r.noticed_at) if r else None,
            "patient": {"id": v.patient_id, "name": p.full_name if p else f"Картка {v.patient_id}",
                        "phones": [x for x in dict.fromkeys((p.phone, p.phone2)) if x] if p else []},
            "asked": next((a for a in ("cancel", "reschedule") if a in asked[v.visit_id]), None),
            "callNote": notes.get(v.visit_id),
            "mark": {"reason": r.reason, "comment": r.comment, "staffId": r.staff_id, "at": _ms(r.set_at)} if r and r.reason else None,
            "version": r.version if r else 0,
        })
    return out, more


async def set_reason(session: AsyncSession, visit_id: str, staff: Staff, reason: str | None, seen: int,
                     comment: str | None = UNSET) -> CancelReason:
    """Ставить, змінює або знімає причину. seen — версія рядка на екрані: свіжу причину колеги не перезапишемо."""
    if reason is not None and reason not in REASONS:
        raise Refused("reason")
    visit = await session.get(CcVisit, visit_id)
    if visit is None:
        raise Refused("visit")
    if visit.status not in GONE_STATUSES:
        raise Refused("active")  # поки екран був відкритий, візит повернули в розклад
    await insert_ignore(session, CancelReason, {"visit_id": visit_id, "version": 0}, ["visit_id"])
    row = await session.get(CancelReason, visit_id, with_for_update=True, populate_existing=True)
    if row.version != seen:
        raise Refused("changed")
    if reason != row.reason:
        events.track(session, "cancel.reason", staff_id=staff.id, patient_id=visit.patient_id, visit_id=visit_id,
                     reason=reason or "none", prev=row.reason or "none", kind=visit.status)
        row.reason, row.staff_id, row.set_at = reason, staff.id, now_utc()
    if comment is not UNSET:
        row.comment = (comment or "").strip()[:500] or None
    row.version += 1
    return row

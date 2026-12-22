"""Екран «Анкети» вебпанелі: оцінки після візиту і загальні відгуки. Ті самі дані й формули, що в боті
(«⭐ Відгуки й анкети», services/surveys.py), але з відповідями й посиланнями на картку та розмову.

Період рахуємо за датою візиту, за Києвом: анкета приходить того ж дня, тож для оцінки лікаря це те саме, що дата відповіді.
"""
from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_local
from app.db.models import CcPatient, GeneralFeedback, SupportDialog, Survey, TgUser
from app.services.panel_state import _ms
from app.services.surveys import csat_pct, nps

PERIODS = (7, 30, 90, 0)  # 0 — увесь час
PAGE = 20
LOW_CSAT = 3  # 1–3 з 5 — незадоволений
LOW_NPS = 6  # 0–6 з 10 — критик у NPS


def _since(days: int) -> datetime | None:
    """Початок періоду: північ за Києвом. 7 днів — сьогодні й шість попередніх."""
    if not days:
        return None
    return now_local().replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=days - 1)


def is_low(s: Survey) -> bool:
    return (s.csat is not None and s.csat <= LOW_CSAT) or (s.nps is not None and s.nps <= LOW_NPS)


def _avg(values: list[int]) -> float | None:
    return round(sum(values) / len(values), 2) if values else None


def _summary(rows: list[Survey]) -> dict[str, Any]:
    cs = [r.csat for r in rows if r.csat is not None]
    ns = [r.nps for r in rows if r.nps is not None]
    return {"n": len(rows), "csat": csat_pct(cs), "csatAvg": _avg(cs), "nps": nps(ns)}


async def _dialogs(session: AsyncSession, tg_ids: set[int]) -> dict[int, int]:
    if not tg_ids:
        return {}
    return dict((await session.execute(
        select(SupportDialog.tg_user_id, SupportDialog.id).where(SupportDialog.tg_user_id.in_(tg_ids)))).tuples().all())


async def _names(session: AsyncSession, pids: set[str]) -> dict[str, str]:
    if not pids:
        return {}
    return {p.patient_id: p.full_name for p in await session.scalars(select(CcPatient).where(CcPatient.patient_id.in_(pids)))}


async def report(session: AsyncSession, days: int, doctor: str = "", only: str = "", page: int = 0) -> dict[str, Any]:
    """Зведення, лікарі й анкети за період. Фільтр only («low», «comments») звужує лише список, не числа."""
    since = _since(days)
    conds = [Survey.completed_at.is_not(None)]
    if since:
        conds.append(Survey.visit_start_at >= since)
    in_period = list(await session.scalars(select(Survey).where(*conds).order_by(Survey.completed_at.desc(), Survey.id.desc())))
    doctors = sorted({s.doctor_name for s in in_period if s.doctor_name})
    rows = [s for s in in_period if not doctor or s.doctor_name == doctor]

    invited_q = select(func.count()).select_from(Survey).where(Survey.invited_at.is_not(None))
    if since:
        invited_q = invited_q.where(Survey.visit_start_at >= since)
    if doctor:
        invited_q = invited_q.where(Survey.doctor_name == doctor)
    invited = await session.scalar(invited_q) or 0

    by: dict[str, list[Survey]] = {}
    for s in in_period:
        by.setdefault(s.doctor_name or "—", []).append(s)
    by_doctor = sorted(({"name": name} | _summary(group) for name, group in by.items()), key=lambda r: (-r["n"], r["name"]))

    listed = [s for s in rows if only != "low" or is_low(s)]
    listed = [s for s in listed if only != "comments" or s.csat_comment or s.nps_comment]
    chunk = listed[page * PAGE:(page + 1) * PAGE]
    names = await _names(session, {s.patient_id for s in chunk})
    dialogs = await _dialogs(session, {s.tg_user_id for s in chunk})
    return {
        "days": days, "doctor": doctor, "only": only, "doctors": doctors,
        "summary": _summary(rows) | {"invited": invited, "low": sum(1 for s in rows if is_low(s))},
        "byDoctor": by_doctor,
        "total": len(listed), "page": page, "pageSize": PAGE,
        "rows": [{
            "id": s.id, "visitAt": _ms(s.visit_start_at), "answeredAt": _ms(s.completed_at), "doctor": s.doctor_name or None,
            "patientId": s.patient_id if s.patient_id in names else None, "patient": names.get(s.patient_id),
            "csat": s.csat, "csatComment": s.csat_comment, "nps": s.nps, "npsComment": s.nps_comment,
            "low": is_low(s), "dialogId": dialogs.get(s.tg_user_id),
        } for s in chunk],
    }


async def feedback(session: AsyncSession, page: int = 0) -> dict[str, Any]:
    """Загальні відгуки («Залишити відгук» у меню бота), нові зверху."""
    total = await session.scalar(select(func.count()).select_from(GeneralFeedback)) or 0
    rows = (await session.execute(
        select(GeneralFeedback, TgUser).join(TgUser, TgUser.tg_user_id == GeneralFeedback.tg_user_id, isouter=True)
        .order_by(GeneralFeedback.id.desc()).offset(page * PAGE).limit(PAGE))).tuples().all()
    names = await _names(session, {str(p) for f, _ in rows for p in f.patient_ids})
    dialogs = await _dialogs(session, {f.tg_user_id for f, _ in rows})
    return {
        "total": total, "page": page, "pageSize": PAGE,
        "rows": [{
            "id": f.id, "at": _ms(f.created_at), "text": f.text,
            "name": u.display_name if u else "Без імені", "username": f"@{u.username}" if u and u.username else None,
            "patients": [{"id": str(p), "name": names[str(p)]} for p in f.patient_ids if str(p) in names],
            "dialogId": dialogs.get(f.tg_user_id),
        } for f, u in rows],
    }


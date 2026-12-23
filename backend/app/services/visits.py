"""Дзеркало візитів ClinicCards і запити до нього."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, timedelta

from sqlalchemy import and_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc, to_local
from app.config import get_settings
from app.db.helpers import upsert
from app.db.models import CallTask, CcVisit, PatientLink, Reminder
from app.services.cliniccards import ClinicCardsPort
from app.services.cliniccards.schemas import ACTIVE_STATUSES, CcVisitIn

VISIT_FIELDS = ["patient_id", "doctor_id", "doctor_name", "status", "start_at", "end_at", "title", "cabinet",
                "date_edited", "fingerprint", "synced_at", "missing_since"]


def visit_row(v: CcVisitIn) -> dict:
    return {
        "visit_id": v.visit_id, "patient_id": v.patient_id, "doctor_id": v.doctor_id,
        "doctor_name": (v.doctor or "").strip(), "status": v.status, "start_at": v.start_utc, "end_at": v.end_utc,
        "title": v.title(get_settings().visit_title_source)[:255], "cabinet": v.cabinet,
        "date_edited": v.date_edited, "fingerprint": v.fingerprint, "synced_at": now_utc(), "missing_since": None,
    }


@dataclass
class SyncStats:
    fetched: int = 0
    matched: int = 0
    changed_visit_ids: list[str] = field(default_factory=list)  # змінився час/лікар/статус або зник


async def sync_range(session: AsyncSession, cc: ClinicCardsPort, d_from: date, d_to: date) -> SyncStats:
    """Читає візити за період, оновлює дзеркало, повертає, які візити змінилися (для неактивних кнопок)."""
    items = await cc.get_visits(d_from, d_to)
    stats = SyncStats(fetched=len(items))
    tz = get_settings().tz
    start = datetime.combine(d_from, datetime.min.time(), tz)
    end = datetime.combine(d_to + timedelta(days=1), datetime.min.time(), tz)
    before = {
        v.visit_id: (v.fingerprint, v.status, v.missing_since)
        for v in await session.scalars(select(CcVisit).where(CcVisit.start_at >= start, CcVisit.start_at < end))
    }
    seen = set()
    for v in items:
        seen.add(v.visit_id)
        prev = before.get(v.visit_id)
        if prev and (prev[0] != v.fingerprint or (prev[1] in ACTIVE_STATUSES) != (v.status in ACTIVE_STATUSES)):
            stats.changed_visit_ids.append(v.visit_id)
    await upsert(session, CcVisit, [visit_row(v) for v in items], ["visit_id"], VISIT_FIELDS)
    vanished = [vid for vid, (_, _, missing) in before.items() if vid not in seen and missing is None]
    if vanished:
        await session.execute(update(CcVisit).where(CcVisit.visit_id.in_(vanished)).values(missing_since=now_utc()))
        stats.changed_visit_ids.extend(vanished)
    if items:
        linked = set(await session.scalars(select(PatientLink.patient_id).where(
            PatientLink.status == "confirmed", PatientLink.patient_id.in_({v.patient_id for v in items}))))
        stats.matched = sum(1 for v in items if v.patient_id in linked)
    return stats


async def live_visit(cc: ClinicCardsPort, visit: CcVisit) -> CcVisitIn | None:
    """Свіжі дані конкретного візиту з ClinicCards (перед надсиланням і при натисканні кнопки)."""
    day = to_local(visit.start_at).date()
    for v in await cc.get_visits(day, day):
        if v.visit_id == visit.visit_id:
            return v
    return None


def is_still_valid(snapshot_fingerprint: str, live: CcVisitIn | None) -> bool:
    return live is not None and live.fingerprint == snapshot_fingerprint and live.status in ACTIVE_STATUSES


async def refresh_one(session: AsyncSession, cc: ClinicCardsPort, visit: CcVisit) -> bool:
    """Звіряє один візит із ClinicCards просто зараз. True — змінився (час, лікар, статус запису або його вже немає)."""
    live = await live_visit(cc, visit)
    await session.refresh(visit, with_for_update=True)  # одночасні відповіді про той самий візит проходять по черзі
    before = (visit.fingerprint, visit.status in ACTIVE_STATUSES, visit.missing_since is None)
    if live is None:
        visit.missing_since = visit.missing_since or now_utc()
    else:
        for key, value in visit_row(live).items():
            setattr(visit, key, value)
    return before != (visit.fingerprint, visit.status in ACTIVE_STATUSES, visit.missing_since is None)


async def upcoming_for_patients(session: AsyncSession, patient_ids: list[str], limit: int = 10) -> list[CcVisit]:
    if not patient_ids:
        return []
    since = now_utc() - timedelta(hours=2)
    rows = await session.scalars(
        select(CcVisit).where(CcVisit.patient_id.in_(patient_ids), CcVisit.start_at >= since,
                              CcVisit.missing_since.is_(None))
        .order_by(CcVisit.start_at).limit(limit))
    return list(rows)


# Візити в картці пацієнта (бот і панель): попереду — від найближчого, минулі — від останнього.
# Поточний візит (почався до 2 год тому) — ще попереду, як у «Моїх візитах».
VISITS_AHEAD = 10
VISITS_PAST = 10
PAST_DAYS = 60
CURRENT = timedelta(hours=2)


async def for_patient(session: AsyncSession, patient_id: str) -> tuple[list[CcVisit], list[CcVisit]]:
    edge = now_utc() - CURRENT
    ahead = await session.scalars(select(CcVisit).where(CcVisit.patient_id == patient_id, CcVisit.start_at >= edge)
                                  .order_by(CcVisit.start_at).limit(VISITS_AHEAD))
    past = await session.scalars(select(CcVisit).where(
        CcVisit.patient_id == patient_id, CcVisit.start_at < edge, CcVisit.start_at >= now_utc() - timedelta(days=PAST_DAYS))
        .order_by(CcVisit.start_at.desc()).limit(VISITS_PAST))
    return list(ahead), list(past)


async def on_day(session: AsyncSession, day: date) -> list[CcVisit]:
    tz = get_settings().tz
    start = datetime.combine(day, datetime.min.time(), tz)
    rows = await session.scalars(
        select(CcVisit).where(CcVisit.start_at >= start, CcVisit.start_at < start + timedelta(days=1),
                              CcVisit.missing_since.is_(None))
        .order_by(CcVisit.start_at))
    return list(rows)


async def patient_request_state(session: AsyncSession, visit_id: str) -> str | None:
    """Що бачить пацієнт про свій запит щодо візиту (лише після відповідної дії)."""
    reminder = await session.scalar(select(Reminder).where(
        Reminder.visit_id == visit_id, Reminder.response.is_not(None)).order_by(Reminder.responded_at.desc(), Reminder.id.desc()).limit(1))
    if reminder is None:
        return None
    if reminder.response == "confirm":
        return "✅ Ви підтвердили візит"
    task = await session.scalar(select(CallTask).where(and_(CallTask.visit_id == visit_id,
                                                            CallTask.reason == reminder.response)))
    if task and task.status in ("done", "dismissed"):
        return None
    return "🩷 Ваш запит прийнято. Найближчим часом відділ турботи Bright зв'яжеться з вами."

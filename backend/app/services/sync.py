"""Синхронізація дзеркала ClinicCards і журнал sync_runs (екран «Адмінка → Синхронізація»)."""
from __future__ import annotations

import logging
from datetime import date, timedelta

from aiogram import Bot
from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc, today_local
from app.db.helpers import try_advisory_lock, upsert
from app.db.models import CcPatient, CcStaff, SyncRun
from app.db.session import session_scope
from app.services import reminders, visits
from app.services.cliniccards import ClinicCardsError, get_cc
from app.services.patients import upsert_patients

log = logging.getLogger("sync")

LOCK_VISITS, LOCK_PATIENTS = 7101, 7102


async def _finish(run: SyncRun, *, ok: bool, fetched: int = 0, matched: int = 0, error: str | None = None) -> None:
    run.finished_at = now_utc()
    run.ok, run.fetched, run.matched, run.error = ok, fetched, matched, error


async def sync_visits(bot: Bot, d_from: date, d_to: date, kind: str = "visits") -> SyncRun | None:
    cc = get_cc()
    async with session_scope() as session:
        if not await try_advisory_lock(session, LOCK_VISITS):
            return None
        run = SyncRun(kind=kind, mode=cc.mode)
        session.add(run)
        await session.flush()
        try:
            fetched = matched = 0
            changed: list[str] = []
            day = d_from
            while day <= d_to:  # шматками по місяцю: рік наперед — ~13 запитів і ~2,5 тис. візитів
                chunk_end = min(day + timedelta(days=CHUNK_DAYS - 1), d_to)
                stats = await visits.sync_range(session, cc, day, chunk_end)
                fetched += stats.fetched
                matched += stats.matched
                changed.extend(stats.changed_visit_ids)
                day = chunk_end + timedelta(days=1)
            await session.flush()
            stale = await reminders.mark_stale(session, bot, changed)
            if stale:
                log.info("Marked %d reminders stale after schedule change", stale)
            await _finish(run, ok=True, fetched=fetched, matched=matched)
        except ClinicCardsError as exc:
            log.warning("Visits sync failed: %s", exc)
            await _finish(run, ok=False, error=str(exc))
        return run


async def sync_short(bot: Bot) -> SyncRun | None:
    today = today_local()  # від учора: візит часто закривають наступного ранку, і на це чекає анкета
    return await sync_visits(bot, today - timedelta(days=1), today + timedelta(days=2), "visits")


CHUNK_DAYS = 31
AHEAD_DAYS = 365  # записи бувають і за кілька місяців; рік наперед у CC — ~2,5 тис. візитів, це дешево
PAST_DAYS = 30


async def sync_ahead(bot: Bot) -> SyncRun | None:
    """Увесь розклад на рік наперед — щоб новий запис на будь-яку дату з'являвся в «Мої візити» за хвилини, а не наступного ранку."""
    today = today_local()
    return await sync_visits(bot, today, today + timedelta(days=AHEAD_DAYS), "ahead")


async def sync_horizon(bot: Bot) -> SyncRun | None:
    today = today_local()
    return await sync_visits(bot, today - timedelta(days=PAST_DAYS), today + timedelta(days=AHEAD_DAYS), "horizon")


async def sync_patients_full(page_size: int = 500) -> SyncRun | None:
    """Нічне повне вивантаження пацієнтів (у CC немає фільтра «змінені з…»)."""
    cc = get_cc()
    async with session_scope() as session:
        if not await try_advisory_lock(session, LOCK_PATIENTS):
            return None
        run = SyncRun(kind="patients", mode=cc.mode)
        session.add(run)
        await session.flush()
        total = 0
        try:
            offset = 0
            while True:
                page = await cc.get_patients_page(page_size, offset)
                await upsert_patients(session, page, run_id=run.id)
                total += len(page)
                if len(page) < page_size:
                    break
                offset += page_size
            # Хто не прийшов у повному вивантаженні — архівний або видалений: не пишемо, але дані не видаляємо
            await session.execute(update(CcPatient).where(or_(CcPatient.sync_run_id.is_(None), CcPatient.sync_run_id != run.id),
                                                   CcPatient.missing_since.is_(None))
                                  .values(missing_since=now_utc()))
            staff = await cc.get_staff()
            await upsert(session, CcStaff, [{"doctor_id": s.doctor_id, "lastname": s.lastname or "",
                                             "firstname": s.firstname or "", "role": s.role, "synced_at": now_utc()}
                                            for s in staff], ["doctor_id"], ["lastname", "firstname", "role", "synced_at"])
            await _finish(run, ok=True, fetched=total)
        except ClinicCardsError as exc:
            log.warning("Patients sync failed: %s", exc)
            await _finish(run, ok=False, fetched=total, error=str(exc))
        return run


async def check_connection(session: AsyncSession) -> SyncRun:
    """«Перевірити зв'язок»: лише читає API, нічого не змінює в CC і не пише пацієнтам."""
    cc = get_cc()
    run = SyncRun(kind="check", mode=cc.mode)
    session.add(run)
    await session.flush()
    try:
        await cc.get_clinic_profile()
        today = today_local()
        items = await cc.get_visits(today, today)
        await _finish(run, ok=True, fetched=len(items))
    except ClinicCardsError as exc:
        await _finish(run, ok=False, error=str(exc))
    return run


async def last_runs(session: AsyncSession) -> dict[str, dict[str, SyncRun | None]]:
    out: dict[str, dict[str, SyncRun | None]] = {}
    for kind in ("visits", "ahead", "horizon", "patients", "check"):
        last = await session.scalar(select(SyncRun).where(SyncRun.kind == kind).order_by(SyncRun.id.desc()).limit(1))
        last_ok = await session.scalar(select(SyncRun).where(SyncRun.kind == kind, SyncRun.ok.is_(True))
                                       .order_by(SyncRun.id.desc()).limit(1))
        out[kind] = {"last": last, "last_ok": last_ok}
    return out


async def last_error(session: AsyncSession) -> SyncRun | None:
    return await session.scalar(select(SyncRun).where(SyncRun.ok.is_(False), SyncRun.finished_at.is_not(None))
                                .order_by(SyncRun.id.desc()).limit(1))

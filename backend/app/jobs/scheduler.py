"""Фонові задачі. Усі надсилання — «спершу унікальний рядок, потім надсилання», тож повтори безпечні."""
from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from datetime import datetime, timedelta

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_local, now_utc, today_local
from app.config import get_settings
from app.db.helpers import try_advisory_lock
from app.db.models import CabinetSession, CcVisit, DeepLinkToken, PanelSession, SyncRun
from app.db.session import session_scope
from app.services import cabinet_history, calls, events, orders, reminders, runtime, surveys, sync, threads
from app.services.cliniccards import ClinicCardsError, get_cc
from app.services.visits import on_day
from app.tg.dispatcher import get_bot
from app.tg.fsm_storage import cleanup_fsm

log = logging.getLogger("jobs")

LOCK_REMINDERS, LOCK_SURVEYS, LOCK_DEADLINES, LOCK_HISTORY = 7201, 7202, 7203, 7204


async def job_sync_short() -> None:
    await sync.sync_short(get_bot())


async def job_sync_ahead() -> None:
    await sync.sync_ahead(get_bot())


async def job_sync_horizon() -> None:
    await sync.sync_horizon(get_bot())


async def job_sync_patients() -> None:
    await sync.sync_patients_full()


async def _fresh(kind: str, max_age: timedelta) -> bool:
    """Чи був успішний запуск цього виду синхронізації в поточному режимі (demo/live) нещодавно."""
    async with session_scope() as session:
        last = await session.scalar(
            select(SyncRun.started_at).where(SyncRun.kind == kind, SyncRun.mode == get_cc().mode, SyncRun.ok.is_(True))
            .order_by(SyncRun.id.desc()).limit(1))
    return last is not None and now_utc() - last < max_age


async def job_catch_up() -> list[str]:
    """Після запуску чи перемикання demo → live: не чекати ночі, а одразу підтягнути розклад (−30 днів…+рік) і пацієнтів."""
    done: list[str] = []
    if not await _fresh("horizon", timedelta(hours=20)):
        await sync.sync_horizon(get_bot())
        done.append("horizon")
    if not await _fresh("patients", timedelta(hours=26)):
        await sync.sync_patients_full()
        done.append("patients")
    recent = timedelta(minutes=15)  # горизонт уже покриває «наперед», тож двічі поспіль не тягнемо
    if not await _fresh("horizon", recent) and not await _fresh("ahead", recent):
        await sync.sync_ahead(get_bot())  # після деплою — одразу свіжий розклад наперед
        done.append("ahead")
    if done:
        log.info("Catch-up sync done: %s", ", ".join(done))
    return done


async def _each_visit(what: str, visits: list[CcVisit], send: Callable[[AsyncSession, CcVisit], Awaitable[None]]) -> None:
    """Окрема транзакція на візит: збій на одному не зупиняє решту й не скасовує вже надіслане.

    Зовнішня сесія задачі лише тримає advisory lock, тому commit робимо тут, а не в ній.
    """
    for visit_id in [v.visit_id for v in visits]:
        try:
            async with session_scope() as session:
                await send(session, (await session.scalars(select(CcVisit).where(CcVisit.visit_id == visit_id))).one())
        except Exception:
            log.exception("%s failed for visit %s", what, visit_id)


async def job_auto_reminders() -> None:
    s = get_settings()
    if not runtime.flag("auto_reminders_enabled"):
        return
    start, end = s.reminder_window
    if not start <= now_local().time() < end:
        return
    bot, cc = get_bot(), get_cc()
    async with session_scope() as session:
        if not await try_advisory_lock(session, LOCK_REMINDERS):
            return

        async def send(own: AsyncSession, visit: CcVisit) -> None:
            report = await reminders.send_reminder(own, bot, cc, visit, kind="auto")
            if report.errors:
                log.info("Auto reminder %s: %s", visit.visit_id, "; ".join(report.errors))

        await _each_visit("Auto reminder", await reminders.due_auto(session), send)


async def job_deadlines() -> None:
    async with session_scope() as session:
        if await try_advisory_lock(session, LOCK_DEADLINES):
            await reminders.process_deadlines(session, get_bot())


async def job_not_connected() -> None:
    if not get_settings().call_queue_autofill_enabled:
        return
    async with session_scope() as session:
        created = await reminders.not_connected_tomorrow(session, await on_day(session, today_local() + timedelta(days=1)))
        log.info("Not-connected call tasks created: %d", created)


async def job_surveys() -> None:
    if not runtime.flag("surveys_enabled"):
        return
    bot = get_bot()
    async with session_scope() as session:
        if not await try_advisory_lock(session, LOCK_SURVEYS):
            return

        async def invite(own: AsyncSession, visit: CcVisit) -> None:
            _survey, error = await surveys.invite(own, bot, visit)
            if error:
                log.info("Survey invite %s: %s", visit.visit_id, error)

        await _each_visit("Survey invite", await surveys.due(session), invite)


async def job_settle_calls() -> None:
    """Наслідки відміток дзвінків з панелі, які не виконалися одразу (наприклад, сервер перезапускався)."""
    await calls.settle_due(get_bot())


async def job_orders() -> None:
    """Замовлення магазину, які не вдалося надіслати в чат одразу."""
    await orders.retry_undelivered()


async def job_cabinet_history() -> None:
    """Давні візити карток, прив'язаних після останнього запуску: для «Минулих» у кабінеті."""
    try:
        async with session_scope() as session:
            if await try_advisory_lock(session, LOCK_HISTORY):
                await cabinet_history.fill(session, get_cc())
    except ClinicCardsError as exc:  # наступної ночі спробуємо знову
        log.warning("Past visits for the cabinet failed: %s", exc)


async def job_threads() -> None:
    """Гілки в групі, які не вдалося оновити одразу."""
    await threads.sync_pending()


async def job_reload_settings() -> None:
    """Підхоплює зміни з «⚙️ Налаштування» й «📝 Тексти бота», зроблені іншим інстансом (під час деплою)."""
    from app.services import texts_store

    async with session_scope() as session:
        await runtime.load(session)
        await texts_store.load(session)


async def job_cleanup() -> None:
    from sqlalchemy import delete

    from app.clock import now_utc

    removed = await cleanup_fsm()
    async with session_scope() as session:
        await session.execute(delete(DeepLinkToken).where(DeepLinkToken.expires_at < now_utc() - timedelta(days=30)))
        await session.execute(delete(PanelSession).where(PanelSession.expires_at < now_utc()))
        await session.execute(delete(CabinetSession).where(CabinetSession.expires_at < now_utc()))
        pruned = await events.prune(session, get_settings().events_keep_days)
    log.info("Cleanup: %d stale FSM states, %d old events", removed, pruned)


def build_scheduler() -> AsyncIOScheduler:
    tz = get_settings().tz
    sch = AsyncIOScheduler(timezone=tz, job_defaults={"max_instances": 1, "coalesce": True, "misfire_grace_time": 120})
    sch.add_job(job_sync_short, CronTrigger(minute="*/5", hour="7-21", timezone=tz), id="sync_day")
    sch.add_job(job_sync_short, CronTrigger(minute="2,32", hour="0-6,22-23", timezone=tz), id="sync_night")
    sch.add_job(job_sync_ahead, CronTrigger(minute="4-59/10", hour="7-21", timezone=tz), id="sync_ahead")
    sch.add_job(job_sync_horizon, CronTrigger(hour=5, minute=30, timezone=tz), id="sync_horizon")
    sch.add_job(job_sync_patients, CronTrigger(hour=3, minute=15, timezone=tz), id="sync_patients")
    sch.add_job(job_cabinet_history, CronTrigger(hour=4, minute=15, timezone=tz), id="cabinet_history")
    sch.add_job(job_auto_reminders, CronTrigger(minute="1-59/5", timezone=tz), id="auto_reminders")
    sch.add_job(job_deadlines, CronTrigger(minute="*/10", timezone=tz), id="deadlines")
    sch.add_job(job_not_connected, CronTrigger(hour=18, minute=0, timezone=tz), id="not_connected")
    sch.add_job(job_surveys, CronTrigger(minute="3-59/10", hour="8-21", timezone=tz), id="surveys")
    sch.add_job(job_orders, CronTrigger(minute="*", timezone=tz), id="orders")
    sch.add_job(job_settle_calls, CronTrigger(minute="*", timezone=tz), id="settle_calls")
    sch.add_job(job_threads, CronTrigger(minute="*", second=30, timezone=tz), id="threads")
    sch.add_job(job_cleanup, CronTrigger(hour=3, minute=0, timezone=tz), id="cleanup")
    sch.add_job(job_reload_settings, CronTrigger(minute="*", timezone=tz), id="reload_settings")
    # Одноразово після старту (за 20 с, щоб webhook і перші апдейти встигли обробитись)
    sch.add_job(job_catch_up, "date", run_date=datetime.now(tz) + timedelta(seconds=20), id="catch_up",
                misfire_grace_time=600)
    return sch

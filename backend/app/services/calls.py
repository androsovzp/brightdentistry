"""Екран «Дзвінки» вебпанелі: кому з пацієнтів дня ще треба подзвонити, результат дзвінка, завдання черги дзвінків.

Процес клініки: напередодні адміністратор проходить розклад кожного лікаря й дзвонить пацієнтам. Бот за 48 год надсилає
нагадування, і частина пацієнтів підтверджує візит сама: їм дзвонити не треба.

Панель сама ставить у ClinicCards лише «Підтверджено», як і бот після кнопки «Підтверджую». Решту статусів адміністратор
змінює в ClinicCards вручну. Доки дзеркало не покаже потрібний статус, рядок нагадує: «Змінити в ClinicCards».
Наслідки відмітки виконуються з затримкою SETTLE_AFTER: стільки панель дає на «Скасувати».
"""
from __future__ import annotations

import asyncio
import logging
from collections import defaultdict
from datetime import date, datetime, timedelta
from typing import Any

from aiogram import Bot
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc
from app.config import get_settings
from app.db.helpers import insert_ignore
from app.db.models import CallMark, CallTask, CcPatient, CcVisit, PatientLink, Reminder, Staff, VisitRequest
from app.db.session import session_scope
from app.services import events
from app.services.cc_status import CONFIRM_FROM, push_status
from app.services.cliniccards import ClinicCardsPort, get_cc
from app.services.cliniccards.schemas import ACTIVE_STATUSES, STATUS_LABELS
from app.services.visit_wishes import details
from app.services.visits import on_day

log = logging.getLogger("calls")

RESULTS = ("ok", "miss", "move", "cancel")
RESULT_LABELS = {"ok": "Підтверджено", "miss": "Не додзвонилися", "move": "Перенесено", "cancel": "Скасовано"}
# Після якого статусу в ClinicCards рядок більше не нагадує його змінити. «Не додзвонилися» в API — NOT_CONFIRMED
CC_DONE = {"miss": {"NOT_CONFIRMED"}, "move": {"MOVED"}, "cancel": {"CANCELLED"}}
SETTLE_AFTER = timedelta(seconds=10)
CALLING_FOR = timedelta(minutes=3)  # скільки рядок показує «дзвонить» після того, як колега взяв номер
TASK_ORDER = ("cancel", "reschedule", "call_me", "undelivered", "no_response", "not_connected")
ACTIVE_TASK = ("open", "in_progress")
# Нагадування без відповіді → причина дзвінка. sending — ще надсилається, stale — про старий час візиту
REMINDER_REASON = {"failed": "undelivered", "no_response": "no_response", "sent": "waiting"}
TASK_STATES = {"active": ACTIVE_TASK, "done": ("done", "dismissed")}
TASK_LIMIT = 200


class Refused(Exception):
    """Дію не виконано, бо стан щойно змінився. detail — код для панелі."""

    def __init__(self, detail: str) -> None:
        super().__init__(detail)
        self.detail = detail


def _ms(value: datetime | None) -> int | None:
    return int(value.timestamp() * 1000) if value else None


def _confirmed() -> str:
    return get_settings().cc_status_confirmed


def _reason(visit: CcVisit, tasks: list[CallTask], reminders: list[Reminder], linked: bool) -> str | None:
    """Чому дзвонимо: спершу відкрите завдання черги, тоді будь-яке, тоді остання відповідь чи стан нагадування."""
    for pool in ([t for t in tasks if t.status in ACTIVE_TASK], tasks):
        found = [t.reason for t in pool if t.reason in TASK_ORDER]
        if found:
            return min(found, key=TASK_ORDER.index)
    for r in reversed(reminders):
        if r.fingerprint != visit.fingerprint:
            continue
        if r.response:
            return None if r.response == "confirm" else r.response
        if r.status in REMINDER_REASON:
            return REMINDER_REASON[r.status]
    return "no_reminder" if linked else "not_connected"


def _need_cc(visit: CcVisit, mark: CallMark | None, kind: str) -> bool:
    """Чи треба ще змінити статус у ClinicCards вручну."""
    if kind == "confirmed":
        return visit.status != _confirmed()  # бот не зміг або запис у ClinicCards вимкнено
    if kind != "done" or mark is None or mark.fingerprint != visit.fingerprint:
        return False  # запис змінили в ClinicCards після дзвінка: там уже попрацювали
    if mark.result == "ok":
        return not mark.pending and visit.status != _confirmed()
    return visit.status not in CC_DONE[mark.result]


def _calling(mark: CallMark | None, now: datetime) -> dict | None:
    if mark is None or mark.calling_staff_id is None or mark.calling_at is None or now - mark.calling_at >= CALLING_FOR:
        return None
    return {"staffId": mark.calling_staff_id, "at": _ms(mark.calling_at)}


async def day_rows(session: AsyncSession, day: date) -> list[dict[str, Any]]:
    """Візити дня з тим, що потрібно для дзвінків. Скасовані й перенесені без відмітки не показуємо: дзвонити нікому."""
    now = now_utc()
    visits = await on_day(session, day)
    ids = [v.visit_id for v in visits]
    pids = {v.patient_id for v in visits}
    marks = {m.visit_id: m for m in await session.scalars(select(CallMark).where(CallMark.visit_id.in_(ids)))}
    patients = {p.patient_id: p for p in await session.scalars(select(CcPatient).where(CcPatient.patient_id.in_(pids)))}
    linked = set(await session.scalars(select(PatientLink.patient_id).where(
        PatientLink.patient_id.in_(pids), PatientLink.status == "confirmed")))
    reminders: dict[str, list[Reminder]] = defaultdict(list)
    for r in await session.scalars(select(Reminder).where(Reminder.visit_id.in_(ids)).order_by(Reminder.id)):
        reminders[r.visit_id].append(r)
    tasks: dict[str, list[CallTask]] = defaultdict(list)
    for t in await session.scalars(select(CallTask).where(CallTask.visit_id.in_(ids)).order_by(CallTask.id)):
        tasks[t.visit_id].append(t)

    rows = []
    for v in visits:
        mark = marks.get(v.visit_id)
        result = mark.result if mark else None
        if v.status not in ACTIVE_STATUSES and not result:
            continue
        own = tasks[v.visit_id]
        asks_change = any(t.reason in ("reschedule", "cancel") and t.status in ACTIVE_TASK for t in own)
        bot_ok = not asks_change and any(r.response == "confirm" and r.fingerprint == v.fingerprint for r in reminders[v.visit_id])
        if result:
            kind, by = "done", None
        elif bot_ok:
            kind, by = "confirmed", "bot"
        elif v.status == _confirmed():
            kind, by = "confirmed", "cc"
        else:
            kind, by = "todo", None
        p = patients.get(v.patient_id)
        rows.append({
            "visit": v.visit_id, "at": _ms(v.start_at), "doctorId": v.doctor_id, "doctor": v.doctor_name, "title": v.title,
            "status": v.status, "statusLabel": STATUS_LABELS.get(v.status, v.status),
            "patient": {
                "id": v.patient_id, "name": p.full_name if p else f"Картка {v.patient_id}",
                "phones": [x for x in dict.fromkeys((p.phone, p.phone2)) if x] if p else [],
                "card": (p.code or p.patient_id) if p else v.patient_id,
            },
            "linked": v.patient_id in linked,
            "kind": kind, "confirmedBy": by,
            "reason": None if kind == "confirmed" else _reason(v, own, reminders[v.visit_id], v.patient_id in linked),
            "mark": {"result": result, "comment": mark.comment, "staffId": mark.staff_id, "at": _ms(mark.marked_at)} if result else None,
            "version": mark.version if mark else 0,
            "needCc": _need_cc(v, mark, kind),
            "ccPending": bool(mark and result == "ok" and mark.pending),
            "calling": _calling(mark, now),
        })
    return rows


async def left_count(session: AsyncSession, day: date) -> int:
    """Скільки пацієнтам дня ще треба подзвонити — лічильник у меню панелі."""
    return sum(1 for r in await day_rows(session, day) if r["kind"] == "todo")


async def _locked(session: AsyncSession, visit_id: str) -> CallMark:
    await insert_ignore(session, CallMark, {"visit_id": visit_id, "version": 0, "pending": False}, ["visit_id"])
    return await session.get(CallMark, visit_id, with_for_update=True, populate_existing=True)


def _busy(mark: CallMark, staff_id: int) -> bool:
    calling = _calling(mark, now_utc())
    return bool(calling and calling["staffId"] != staff_id)


UNSET: Any = object()


async def mark(session: AsyncSession, visit_id: str, staff: Staff, result: str | None, seen: int,
               comment: str | None = UNSET) -> CallMark:
    """Ставить, змінює або знімає результат дзвінка. seen — версія рядка на екрані: чужу свіжу відмітку не перезапишемо."""
    if result is not None and result not in RESULTS:
        raise Refused("result")
    visit = await session.get(CcVisit, visit_id)
    if visit is None:
        raise Refused("visit")
    row = await _locked(session, visit_id)
    if row.version != seen:
        raise Refused("changed")
    if _busy(row, staff.id):
        raise Refused("calling")
    if result != row.result:
        events.track(session, "call.mark", staff_id=staff.id, patient_id=visit.patient_id, visit_id=visit_id,
                     result=result or "none", prev=row.result or "none")
        row.result, row.staff_id, row.marked_at, row.fingerprint = result, staff.id, now_utc(), visit.fingerprint
        row.pending, row.cc_result = result is not None, None
    if comment is not UNSET:
        row.comment = (comment or "").strip()[:500] or None
    row.calling_staff_id = row.calling_at = None
    row.version += 1
    return row


async def calling(session: AsyncSession, visit_id: str, staff: Staff) -> None:
    """Адміністратор узяв номер (скопіював чи набрав): колеги кілька хвилин бачать, що пацієнтові вже дзвонять."""
    visit = await session.get(CcVisit, visit_id)
    if visit is None:
        raise Refused("visit")
    row = await _locked(session, visit_id)
    if _busy(row, staff.id):
        raise Refused("calling")
    if row.calling_staff_id != staff.id:  # повторне копіювання того самого номера — та сама спроба
        events.track(session, "call.calling", staff_id=staff.id, patient_id=visit.patient_id, visit_id=visit_id)
    row.calling_staff_id, row.calling_at = staff.id, now_utc()


async def _settle(session: AsyncSession, bot: Bot | None, cc: ClinicCardsPort, row: CallMark) -> None:
    staff = await session.get(Staff, row.staff_id) if row.staff_id else None
    who = f" — {staff.signature}" if staff else ""
    await session.execute(update(CallTask).where(CallTask.visit_id == row.visit_id, CallTask.status.in_(ACTIVE_TASK)).values(
        status="done", outcome=f"Дзвінок: {RESULT_LABELS[row.result]}{who}"[:255], updated_at=now_utc(),
        assignee_tg_id=staff.tg_user_id if staff else CallTask.assignee_tg_id))
    if row.result == "ok":
        visit = await session.get(CcVisit, row.visit_id)
        if visit is not None and bot is not None:
            row.cc_result = await push_status(session, bot, cc, visit, _confirmed(), CONFIRM_FROM)
            events.track(session, "call.cc", staff_id=row.staff_id, patient_id=visit.patient_id, visit_id=row.visit_id,
                         result=row.cc_result)
    row.pending = False


async def settle_due(bot: Bot | None, cc: ClinicCardsPort | None = None) -> int:
    """Наслідки відміток, які вже не скасують. Кожна — в окремій транзакції: збій однієї не зупиняє інші."""
    cc = cc or get_cc()
    async with session_scope() as session:
        due = list(await session.scalars(select(CallMark.visit_id).where(
            CallMark.pending.is_(True), CallMark.marked_at <= now_utc() - SETTLE_AFTER)))
    done = 0
    for visit_id in due:
        try:
            async with session_scope() as session:
                row = await session.get(CallMark, visit_id, with_for_update=True, populate_existing=True)
                if row is None or not row.pending or row.result is None or row.marked_at > now_utc() - SETTLE_AFTER:
                    continue
                await _settle(session, bot, cc, row)
                done += 1
        except Exception:
            log.exception("Call result for visit %s was not settled", visit_id)
    return done


_later: set[asyncio.Task] = set()


def settle_soon(bot: Bot | None) -> None:
    """Виконати наслідки одразу після вікна «Скасувати», не чекаючи щохвилинного завдання. Лише коли фонова робота ввімкнена."""
    if not get_settings().scheduler_enabled:
        return

    async def run() -> None:
        await asyncio.sleep(SETTLE_AFTER.total_seconds() + 1)
        await settle_due(bot)

    task = asyncio.get_running_loop().create_task(run())
    _later.add(task)
    task.add_done_callback(_later.discard)


async def marked(session: AsyncSession, visit_ids: list[str]) -> set[str]:
    """Візити, яким уже подзвонили з панелі: їх не треба вдруге ставити в чергу дзвінків."""
    if not visit_ids:
        return set()
    return set(await session.scalars(select(CallMark.visit_id).where(
        CallMark.visit_id.in_(visit_ids), CallMark.result.is_not(None))))


# ---------------------------------------------------------------- завдання черги дзвінків (спільні з ботом)
def with_colleague(task: CallTask, staff: Staff) -> bool:
    return task.status == "in_progress" and task.assignee_tg_id not in (None, staff.tg_user_id)


async def task_action(session: AsyncSession, task_id: int, staff: Staff, action: str, *, via: str = "panel") -> CallTask:
    """take | grab | done | dismiss. Екран міг застаріти: пацієнтові двічі не дзвонимо, виконане випадково не відкриваємо."""
    task = await session.get(CallTask, task_id, with_for_update=True, populate_existing=True)
    if task is None:
        raise Refused("task")
    if task.status not in ACTIVE_TASK:
        raise Refused("handled")
    if with_colleague(task, staff) and action != "grab":
        raise Refused("taken")
    task.status = {"take": "in_progress", "grab": "in_progress", "done": "done", "dismiss": "dismissed"}[action]
    task.assignee_tg_id = staff.tg_user_id
    task.updated_at = now_utc()
    if task.status != "in_progress":
        task.outcome = f"{'Виконано' if action == 'done' else 'Відхилено'}: {staff.signature}"
    events.track(session, "task.action", staff_id=staff.id, patient_id=task.patient_id, visit_id=task.visit_id,
                 action=action, reason=task.reason, via=via)
    return task


async def task_rows(session: AsyncSession, state: str) -> list[dict[str, Any]]:
    tasks = list(await session.scalars(select(CallTask).where(CallTask.status.in_(TASK_STATES[state]))
                                       .order_by(CallTask.id.desc()).limit(TASK_LIMIT)))
    patients = {p.patient_id: p for p in await session.scalars(select(CcPatient).where(
        CcPatient.patient_id.in_({t.patient_id for t in tasks if t.patient_id})))}
    visits = {v.visit_id: v for v in await session.scalars(select(CcVisit).where(
        CcVisit.visit_id.in_({t.visit_id for t in tasks if t.visit_id})))}
    staff = {s.tg_user_id: s.id for s in await session.scalars(select(Staff))}
    wishes = {r.task_id: r for r in await session.scalars(select(VisitRequest).where(
        VisitRequest.task_id.in_([t.id for t in tasks])).order_by(VisitRequest.id))}  # останнє прохання з кабінету
    rows = []
    for t in tasks:
        p, v = patients.get(t.patient_id or ""), visits.get(t.visit_id or "")
        rows.append({
            "id": t.id, "reason": t.reason, "status": t.status, "outcome": t.outcome,
            "assigneeId": staff.get(t.assignee_tg_id) if t.assignee_tg_id else None,
            "wish": details(w.reason, w.days, w.part, w.comment) if (w := wishes.get(t.id)) else [],
            "createdAt": _ms(t.created_at), "updatedAt": _ms(t.updated_at),
            "patient": {"id": t.patient_id, "name": p.full_name if p else (f"Картка {t.patient_id}" if t.patient_id else "Без картки"),
                        "phones": [x for x in dict.fromkeys((p.phone, p.phone2)) if x] if p else []},
            "visit": {"at": _ms(v.start_at), "doctor": v.doctor_name, "title": v.title, "status": v.status,
                      "statusLabel": STATUS_LABELS.get(v.status, v.status), "gone": v.missing_since is not None}
            if v else None,
        })
    return rows

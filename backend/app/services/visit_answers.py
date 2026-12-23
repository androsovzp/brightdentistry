"""Відповіді про візит із кабінету: підтвердити, попросити перенести чи скасувати.

Правила ті самі, що після кнопок нагадування в боті (services/reminders.py), і відповідь спільна: підтверджене в кабінеті
бот удруге не питає, а прохання потрапляє в ту саму чергу дзвінків. Сам візит кабінет не переносить і не скасовує.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import timedelta

from aiogram import Bot
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc
from app.config import get_settings
from app.db.helpers import insert_ignore
from app.db.models import CallTask, CcVisit, Reminder, VisitRequest
from app.services import events, reminders, visits
from app.services.cc_status import CONFIRM_FROM
from app.services.cliniccards import ClinicCardsError, ClinicCardsPort
from app.services.cliniccards.schemas import ACTIVE_STATUSES
from app.services.support import esc
from app.services.visit_wishes import details

RESPONSE = {"move": "reschedule", "cancel": "cancel"}
ACTIONS = {v: k for k, v in RESPONSE.items()}


class Refused(Exception):
    """Відповідь не прийнято. detail: changed — запис змінився, asked — прохання вже передано, early — ще рано, offline — ClinicCards мовчить."""

    def __init__(self, detail: str) -> None:
        super().__init__(detail)
        self.detail = detail


@dataclass
class Wish:
    action: str  # move | cancel
    request_id: str
    reason: str | None = None
    days: list[int] = field(default_factory=list)
    part: str | None = None
    comment: str = ""


def _waiting(visit_ids: list[str]):
    """Прохання перенести чи скасувати, які ще не опрацювали."""
    return select(CallTask).where(CallTask.visit_id.in_(visit_ids), CallTask.reason.in_(tuple(ACTIONS)),
                                  CallTask.status.in_(("open", "in_progress"))).order_by(CallTask.id)


def _editable(task: CallTask, tg_user_id: int) -> bool:
    return task.status == "open" and task.tg_user_id == tg_user_id


def _open(visit: CcVisit) -> bool:
    return visit.missing_since is None and visit.status in ACTIVE_STATUSES and visit.start_at > now_utc()


def confirm_from(visit: CcVisit):
    return visit.start_at - timedelta(hours=get_settings().reminder_lead_hours)


async def _check(session: AsyncSession, bot: Bot | None, cc: ClinicCardsPort, visit: CcVisit, seen: str, *, need_live: bool) -> None:
    """seen — відбиток візиту на екрані: людина відповідає про той час і лікаря, які бачила."""
    try:
        if await visits.refresh_one(session, cc, visit):
            await session.flush()
            await reminders.mark_stale(session, bot, [visit.visit_id])
    except ClinicCardsError:
        if need_live:
            raise Refused("offline") from None
    if visit.fingerprint != seen or not _open(visit):
        await session.commit()  # свіжий стан візиту лишаємо: екран одразу покаже його
        raise Refused("changed")


async def _record(session: AsyncSession, bot: Bot | None, visit: CcVisit, tg_user_id: int, response: str) -> Reminder:
    """Відповідь на нагадування, яке вже чекає в боті; якщо його немає — окремий рядок kind="cabinet"."""
    row = await session.scalar(select(Reminder).where(
        Reminder.visit_id == visit.visit_id, Reminder.tg_user_id == tg_user_id, Reminder.fingerprint == visit.fingerprint,
        Reminder.kind != "cabinet", Reminder.response.is_(None), Reminder.status.in_(("sent", "no_response")))
        .order_by(Reminder.id.desc()).limit(1))
    if row is None:
        keys = {"visit_id": visit.visit_id, "tg_user_id": tg_user_id, "kind": "cabinet", "fingerprint": visit.fingerprint}
        await insert_ignore(session, Reminder, {**keys, "patient_id": visit.patient_id, "visit_start_at": visit.start_at,
                                                "status": "sent"}, list(keys))
        row = (await session.scalars(select(Reminder).filter_by(**keys))).one()
    row.response, row.responded_at = response, now_utc()
    await session.flush()
    await reminders.show_answer(bot, row, visit)
    return row


async def confirm(session: AsyncSession, bot: Bot | None, cc: ClinicCardsPort, tg_user_id: int, visit: CcVisit, seen: str) -> None:
    await _check(session, bot, cc, visit, seen, need_live=True)
    if await reminders.asked_to_change(session, visit.visit_id):
        raise Refused("asked")
    if visit.status not in CONFIRM_FROM or await confirmed(session, visit):
        return  # уже підтверджено: у клініці, у боті або іншим із батьків
    if now_utc() < confirm_from(visit):
        raise Refused("early")
    row = await _record(session, bot, visit, tg_user_id, "confirm")
    await reminders.apply_response(session, bot, cc, visit, "confirm", tg_user_id, row.id, place="у кабінеті")
    events.track(session, "cabinet.confirm", tg_user_id=tg_user_id, patient_id=visit.patient_id, visit_id=visit.visit_id)


async def ask(session: AsyncSession, bot: Bot | None, cc: ClinicCardsPort, tg_user_id: int, visit: CcVisit, seen: str, wish: Wish) -> None:
    """Прохання перенести чи скасувати. Якщо ClinicCards не відповідає, приймаємо й так: адміністратор усе одно телефонує."""
    if await session.scalar(select(VisitRequest.id).where(VisitRequest.request_id == wish.request_id, VisitRequest.tg_user_id == tg_user_id)):
        return  # зв'язок обірвався, і кабінет повторив запит
    await _check(session, bot, cc, visit, seen, need_live=False)
    for task in await session.scalars(_waiting([visit.visit_id])):
        if not _editable(task, tg_user_id):
            raise Refused("asked")
        # Людина змінила власне прохання, поки його ніхто не взяв: старе закриваємо, нижче з'явиться нове
        task.status, task.outcome, task.updated_at = "done", "Пацієнт змінив прохання в кабінеті", now_utc()
    await session.flush()
    response = RESPONSE[wish.action]
    row = VisitRequest(request_id=wish.request_id, visit_id=visit.visit_id, patient_id=visit.patient_id, tg_user_id=tg_user_id,
                       action=wish.action, reason=wish.reason, days=sorted(set(wish.days)), part=wish.part, comment=wish.comment,
                       fingerprint=visit.fingerprint)
    session.add(row)
    reminder = await _record(session, bot, visit, tg_user_id, response)
    more = "".join(f"\n{esc(line)}" for line in details(row.reason, row.days, row.part, row.comment))
    row.task_id = await reminders.apply_response(session, bot, cc, visit, response, tg_user_id, reminder.id, place="у кабінеті",
                                                 details=f"\n{more}" if more else "")
    events.track(session, "cabinet.request", tg_user_id=tg_user_id, patient_id=visit.patient_id, visit_id=visit.visit_id,
                 action=wish.action, reason=wish.reason)


@dataclass
class Answer:
    kind: str  # confirm | move | cancel
    editable: bool = False  # власне прохання, якого ще ніхто не взяв у роботу
    task_id: int | None = None


async def answers(session: AsyncSession, rows: list[CcVisit], tg_user_id: int) -> dict[str, Answer]:
    """Що вже відповіли про ці візити, у боті чи кабінеті. Опрацьоване прохання вже не показуємо."""
    ids = [v.visit_id for v in rows]
    prints = {v.visit_id: v.fingerprint for v in rows}
    out: dict[str, Answer] = {}
    for r in await session.scalars(select(Reminder).where(Reminder.visit_id.in_(ids), Reminder.response == "confirm")):
        if r.fingerprint == prints[r.visit_id]:
            out[r.visit_id] = Answer("confirm")
    for t in await session.scalars(_waiting(ids)):
        out[t.visit_id] = Answer(ACTIONS[t.reason], _editable(t, tg_user_id), t.id)
    return out


async def confirmed(session: AsyncSession, visit: CcVisit) -> bool:
    return await session.scalar(select(Reminder.id).where(
        Reminder.visit_id == visit.visit_id, Reminder.fingerprint == visit.fingerprint, Reminder.response == "confirm").limit(1)) is not None

"""Нагадування про візит («Підтверджую» / «Потрібно перенести») + черга дзвінків.

За 48 год бот надсилає нагадування. «Підтверджую» → статус «Підтверджено» в ClinicCards (якщо запис увімкнено),
візит виходить із черги дзвінків. Без відповіді за 24 год до прийому → «Не дозвонились» і черга дзвінків.
«Потрібно перенести» → запит відділу турботи; такий візит не потрапляє в обдзвін як «без відповіді».
"""
from __future__ import annotations

import contextlib
import logging
from dataclasses import dataclass, field
from datetime import timedelta

from aiogram import Bot
from aiogram.exceptions import TelegramAPIError
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup
from aiogram.utils.keyboard import InlineKeyboardBuilder
from sqlalchemy import and_, exists, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import fmt_date, fmt_time, now_utc
from app.config import get_settings
from app.db.helpers import insert_ignore
from app.db.models import CallTask, CcPatient, CcVisit, PatientLink, Reminder
from app.services import calls
from app.services.cc_status import CONFIRM_FROM, NO_ANSWER_FROM, push_status
from app.services.cliniccards import ClinicCardsError, ClinicCardsPort, get_cc
from app.services.cliniccards.schemas import ACTIVE_STATUSES
from app.services.notify import notify_staff, pilot_blocked, pilot_links, send_to_patient
from app.services.staff import fallback_recipients
from app.services.support import esc
from app.services.users import chats_for_patient
from app.services.visits import is_still_valid, live_visit
from app.tg import texts
from app.tg.callbacks import CallCb, MenuCb, RemCb

log = logging.getLogger("reminders")

REASON_LABELS = {
    "call_me": "Потрібен дзвінок",
    "reschedule": "Запит на перенесення",
    "cancel": "Запит на скасування",
    "no_response": "Не дозвонились (немає відповіді на нагадування)",
    "undelivered": "Нагадування не доставлено",
    "not_connected": "Не підключений до бота",
}
RESPONSE_LABELS = {"confirm": "Підтверджено", "reschedule": "Потрібно перенести",
                   "cancel": "Запит на скасування", "call_me": "Потрібен дзвінок"}
ACTION_TO_RESPONSE = {"c": "confirm", "r": "reschedule", "xy": "cancel", "call": "call_me"}


def reminder_text(visit: CcVisit) -> str:
    return texts.REMINDER.format(date=fmt_date(visit.start_at), time=fmt_time(visit.start_at),
                                 doctor=esc(visit.doctor_name) or "—")


def reminder_kb(rid: int) -> InlineKeyboardMarkup:
    kb = InlineKeyboardBuilder()
    kb.row(InlineKeyboardButton(text=texts.RM_CONFIRM, callback_data=RemCb(r=rid, a="c").pack()))
    kb.row(InlineKeyboardButton(text=texts.RM_RESCHEDULE, callback_data=RemCb(r=rid, a="r").pack()))
    return kb.as_markup()


def cancel_confirm_kb(rid: int) -> InlineKeyboardMarkup:
    kb = InlineKeyboardBuilder()
    kb.row(InlineKeyboardButton(text=texts.BTN_BACK, callback_data=RemCb(r=rid, a="back").pack()),
           InlineKeyboardButton(text=texts.RM_CANCEL_YES, callback_data=RemCb(r=rid, a="xy").pack()))
    return kb.as_markup()


def support_kb() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(text=texts.BTN_CARE, callback_data=MenuCb(a="care").pack())]])


def answered_kb(rid: int) -> InlineKeyboardMarkup:
    """Меню відкривається новим повідомленням — дата й час візиту лишаються в чаті."""
    return InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(text=texts.MENU_BUTTON, callback_data=RemCb(r=rid, a="menu").pack())]])


def _deadline(visit_start, sent_at):
    """Відповідь чекаємо до «за 24 год до прийому». Якщо візит записали пізніше — даємо хоча б кілька годин."""
    s = get_settings()
    deadline = visit_start - timedelta(hours=s.reminder_no_answer_hours)
    min_wait = sent_at + timedelta(hours=s.reminder_deadline_hours)
    if deadline < min_wait:
        deadline = min(min_wait, visit_start - timedelta(hours=1))
    return max(deadline, sent_at + timedelta(minutes=30))


async def _claim(session: AsyncSession, visit: CcVisit, tg_id: int, kind: str, sent_by: int | None) -> int | None:
    """Рядок нагадування перед надсиланням, одразу з commit. None — таке вже надсилали.

    Без commit збій посеред розсилки скасував би рядки вже надісланих нагадувань, і вони пішли б удруге.
    """
    keys = {"visit_id": visit.visit_id, "tg_user_id": tg_id, "kind": kind, "fingerprint": visit.fingerprint}
    rid = await insert_ignore(session, Reminder, {
        **keys, "patient_id": visit.patient_id, "visit_start_at": visit.start_at, "sent_by": sent_by}, list(keys))
    if rid is None:  # візит перенесли й повернули на той самий час: у старому повідомленні кнопок уже немає
        rid = await session.scalar(update(Reminder).where(
            *(getattr(Reminder, k) == v for k, v in keys.items()), Reminder.status == "stale", Reminder.response.is_(None))
            .values(status="sending", sent_by=sent_by, created_at=now_utc(), tg_message_id=None, deadline_at=None, error=None)
            .returning(Reminder.id))
    await session.commit()
    return rid


@dataclass
class SendReport:
    sent: int = 0
    skipped: int = 0
    errors: list[str] = field(default_factory=list)


async def send_reminder(session: AsyncSession, bot: Bot, cc: ClinicCardsPort, visit: CcVisit, *, kind: str,
                        sent_by: int | None = None) -> SendReport:
    report = SendReport()
    try:
        live = await live_visit(cc, visit)
    except ClinicCardsError as exc:
        report.errors.append(f"ClinicCards недоступний: {exc}")
        return report
    if not is_still_valid(visit.fingerprint, live):
        report.errors.append("Запис змінився або вже неактивний — оновіть розклад")
        return report
    chats = await chats_for_patient(session, visit.patient_id)
    if not chats:
        report.errors.append("Пацієнт не підключив бота — потрібен дзвінок")
        return report
    text = reminder_text(visit)
    for tg_id in chats:
        if blocked := pilot_blocked(tg_id):  # без рядка в БД: після пілоту цей візит ще отримає нагадування
            report.errors.append(blocked)
            continue
        rid = await _claim(session, visit, tg_id, kind, sent_by)
        if rid is None:
            report.skipped += 1
            continue
        result = await send_to_patient(bot, session, tg_id, text, reminder_kb(rid), purpose="service")
        now = now_utc()
        if result.ok:
            await session.execute(update(Reminder).where(Reminder.id == rid).values(
                status="sent", tg_message_id=result.message_id, deadline_at=_deadline(visit.start_at, now)))
            report.sent += 1
        else:
            await session.execute(update(Reminder).where(Reminder.id == rid).values(status="failed", error=result.error))
            report.errors.append(result.error or "Не доставлено")
            await _call_task(session, bot, visit, "undelivered", tg_id, rid, notify=False)
        await session.commit()
    return report


async def _call_task(session: AsyncSession, bot: Bot | None, visit: CcVisit, reason: str, tg_id: int | None,
                     reminder_id: int | None, *, notify: bool = True, details: str = "") -> int | None:
    """details — рядки для сповіщення працівникам, уже безпечні для HTML."""
    task_id = await insert_ignore(session, CallTask, {
        "patient_id": visit.patient_id, "tg_user_id": tg_id, "visit_id": visit.visit_id,
        "reminder_id": reminder_id, "reason": reason,
    }, ["visit_id", "reason"])
    key = f"call:{task_id}"
    if task_id is None:  # уже був: відкритий лишаємо як є, опрацьований відкриваємо знову як новий
        task_id = await session.scalar(update(CallTask).where(
            CallTask.visit_id == visit.visit_id, CallTask.reason == reason, CallTask.status.in_(("done", "dismissed")))
            .values(status="open", assignee_tg_id=None, outcome=None, reminder_id=reminder_id, updated_at=now_utc())
            .returning(CallTask.id))
        if task_id is None:
            return None
        key = f"call:{task_id}:{reminder_id}:{now_utc():%y%m%d%H%M%S}"
    if notify:
        patient = await session.get(CcPatient, visit.patient_id)
        name = patient.full_name if patient else f"картка {visit.patient_id}"
        phone = f"\n📞 +{patient.phone}" if patient and patient.phone else ""
        body = (f"📞 <b>{REASON_LABELS[reason]}</b>\n👤 {esc(name)}{phone}\n"
                f"📅 {fmt_date(visit.start_at)}, {fmt_time(visit.start_at)} — {esc(visit.doctor_name)}\n🦷 {esc(visit.title)}{details}")
        kb = InlineKeyboardBuilder()
        kb.button(text="📋 Відкрити в черзі дзвінків", callback_data=CallCb(a="open", t=task_id))
        await notify_staff(bot, session, key, [s.tg_user_id for s in await fallback_recipients(session)],
                           body, kb.as_markup())
    return task_id


@dataclass
class PressResult:
    toast: str | None
    text: str | None
    markup: InlineKeyboardMarkup | None = None


async def handle_press(session: AsyncSession, bot: Bot, cc: ClinicCardsPort, rid: int, action: str,
                       tg_user_id: int) -> PressResult:
    reminder = await session.get(Reminder, rid)
    if reminder is None or reminder.tg_user_id != tg_user_id:
        return PressResult("Нагадування недоступне", None)
    visit = await session.get(CcVisit, reminder.visit_id)
    if reminder.response:
        return PressResult(texts.RM_ALREADY, _final_text(reminder, visit), answered_kb(rid))
    if reminder.status in ("stale",) or visit is None:
        return PressResult(None, texts.RM_STALE, support_kb())
    if action == "back":
        return PressResult(None, reminder_text(visit), reminder_kb(rid))
    if action == "x":
        return PressResult(None, texts.RM_CANCEL_ASK.format(date=fmt_date(visit.start_at), time=fmt_time(visit.start_at)),
                           cancel_confirm_kb(rid))
    response = ACTION_TO_RESPONSE.get(action)
    if response is None:
        return PressResult(None, None)

    try:
        live = await live_visit(cc, visit)
        if not is_still_valid(reminder.fingerprint, live):
            reminder.status = "stale"
            return PressResult(None, texts.RM_STALE, support_kb())
    except ClinicCardsError as exc:  # CC недоступний — відповідь пацієнта все одно приймаємо, рецепція перевірить
        log.warning("Live check failed on reminder press: %s", exc)

    now = now_utc()
    result = await session.execute(update(Reminder).where(Reminder.id == rid, Reminder.response.is_(None))
                                   .values(response=response, responded_at=now))
    if result.rowcount != 1:
        await session.refresh(reminder)
        return PressResult(texts.RM_ALREADY, _final_text(reminder, visit), answered_kb(rid))
    reminder.response = response
    await apply_response(session, bot, cc, visit, response, tg_user_id, rid)
    return PressResult(None, _final_text(reminder, visit), answered_kb(rid))


async def apply_response(session: AsyncSession, bot: Bot | None, cc: ClinicCardsPort, visit: CcVisit, response: str, tg_user_id: int,
                         rid: int, *, place: str = "у боті", details: str = "") -> int | None:
    """Наслідки відповіді пацієнта про візит — спільні для бота й кабінету. Повертає id завдання, якщо його створено."""
    # Будь-яка відповідь пацієнта прибирає візит з обдзвону «без відповіді» (якщо до дзвінка ще не дійшло)
    outcome = f"Пацієнт підтвердив {place}" if response == "confirm" else f"Пацієнт відповів {place}: {RESPONSE_LABELS[response]}"
    await session.execute(update(CallTask).where(
        CallTask.visit_id == visit.visit_id, CallTask.reason.in_(("no_response", "undelivered")), CallTask.status.in_(("open", "in_progress")))
        .values(status="done", outcome=outcome, updated_at=now_utc()))
    if response != "confirm":
        return await _call_task(session, bot, visit, response, tg_user_id, rid, details=details)
    if await asked_to_change(session, visit.visit_id):
        await _notify_conflict(session, bot, visit, rid)
    else:
        await push_status(session, bot, cc, visit, get_settings().cc_status_confirmed, CONFIRM_FROM)
    return None


async def show_answer(bot: Bot | None, reminder: Reminder, visit: CcVisit) -> None:
    """На нагадування відповіли в кабінеті: у чаті бота замість кнопок теж стоїть відповідь."""
    if bot and reminder.tg_message_id:
        with contextlib.suppress(TelegramAPIError):
            await bot.edit_message_text(_final_text(reminder, visit), chat_id=reminder.tg_user_id, message_id=reminder.tg_message_id,
                                        reply_markup=answered_kb(reminder.id))


async def asked_to_change(session: AsyncSession, visit_id: str) -> bool:
    """Із другого чату (напр., інший із батьків) уже просили перенести чи скасувати, і запит ще не опрацювали."""
    return await session.scalar(select(CallTask.id).where(
        CallTask.visit_id == visit_id, CallTask.reason.in_(("reschedule", "cancel")),
        CallTask.status.in_(("open", "in_progress"))).limit(1)) is not None


async def _notify_conflict(session: AsyncSession, bot: Bot | None, visit: CcVisit, rid: int) -> None:
    patient = await session.get(CcPatient, visit.patient_id)
    body = (f"⚠️ <b>Відповіді про візит різні</b>\n👤 {esc(patient.full_name if patient else f'картка {visit.patient_id}')}\n"
            f"📅 {fmt_date(visit.start_at)}, {fmt_time(visit.start_at)} — {esc(visit.doctor_name)}\n\n"
            "Спершу просили перенести або скасувати, тепер з іншого нагадування візит підтвердили. "
            "Статус у ClinicCards не змінено — уточніть телефоном.")
    await notify_staff(bot, session, f"conflict:{rid}", [s.tg_user_id for s in await fallback_recipients(session)], body)


def _final_text(reminder: Reminder, visit: CcVisit | None) -> str:
    when_date = fmt_date(visit.start_at if visit else reminder.visit_start_at)
    when_time = fmt_time(visit.start_at if visit else reminder.visit_start_at)
    head = reminder_text(visit).rsplit("\n\n", 1)[0] if visit else ""
    tail = {
        "confirm": texts.RM_THANKS_CONFIRM.format(date=when_date, time=when_time),
        "reschedule": texts.RM_RESCHEDULE_DONE,
        "cancel": texts.RM_CANCEL_DONE,
        "call_me": texts.RM_CALL_DONE,
    }.get(reminder.response or "", "")
    return f"{head}\n\n{tail}".strip()


async def mark_stale(session: AsyncSession, bot: Bot | None, visit_ids: list[str]) -> int:
    """Після зміни чи скасування візиту старі кнопки стають неактивними."""
    if not visit_ids:
        return 0
    rows = (await session.execute(
        select(Reminder, CcVisit).join(CcVisit, CcVisit.visit_id == Reminder.visit_id, isouter=True)
        .where(Reminder.visit_id.in_(visit_ids), Reminder.response.is_(None), Reminder.status == "sent"))).all()
    count = 0
    for reminder, visit in rows:
        still_ok = (visit is not None and visit.missing_since is None and visit.fingerprint == reminder.fingerprint
                    and visit.status in ACTIVE_STATUSES)
        if still_ok:
            continue
        reminder.status = "stale"
        count += 1
        if bot and reminder.tg_message_id:
            with contextlib.suppress(TelegramAPIError):
                await bot.edit_message_reply_markup(chat_id=reminder.tg_user_id, message_id=reminder.tg_message_id,
                                                    reply_markup=support_kb())
    return count


async def due_auto(session: AsyncSession) -> list[CcVisit]:
    s = get_settings()
    now = now_utc()
    already = exists().where(and_(Reminder.visit_id == CcVisit.visit_id, Reminder.kind == "auto",
                                  Reminder.fingerprint == CcVisit.fingerprint, Reminder.status != "stale"))
    # Просили перенести чи скасувати ще до нагадування (з кабінету можна раніше), і запит не опрацювали: «підтвердьте» було б недоречне
    asked = exists().where(and_(CallTask.visit_id == CcVisit.visit_id, CallTask.reason.in_(("reschedule", "cancel")),
                                CallTask.status.in_(("open", "in_progress"))))
    linked = exists().where(and_(PatientLink.patient_id == CcVisit.patient_id, PatientLink.status == "confirmed", pilot_links()))
    rows = await session.scalars(select(CcVisit).where(
        CcVisit.start_at >= now + timedelta(hours=s.reminder_min_lead_hours),
        CcVisit.start_at <= now + timedelta(hours=s.reminder_lead_hours),
        CcVisit.status.in_(ACTIVE_STATUSES), CcVisit.missing_since.is_(None), linked, ~already, ~asked,
    ).order_by(CcVisit.start_at))
    visits = list(rows)
    by_hand = await _reminded_by_hand(session, visits)
    return [v for v in visits if v.visit_id not in by_hand]


async def _reminded_by_hand(session: AsyncSession, visits: list[CcVisit]) -> set[str]:
    """Візити, де автоматичне нагадування зайве: пацієнт уже підтвердив у кабінеті, на ручне відповіли або його надіслали менш ніж за добу до автоматичного."""
    counts_from = timedelta(hours=get_settings().reminder_lead_hours + 24)
    fingerprints = {v.visit_id: v.fingerprint for v in visits}
    rows = await session.scalars(select(Reminder).where(
        Reminder.visit_id.in_(fingerprints), Reminder.kind.in_(("manual", "cabinet")), Reminder.status.not_in(("stale", "failed"))))
    return {r.visit_id for r in rows if r.fingerprint == fingerprints[r.visit_id] and (
        r.response == "confirm" if r.kind == "cabinet" else r.response or r.created_at >= r.visit_start_at - counts_from)}


async def _recover_interrupted(session: AsyncSession, bot: Bot) -> None:
    """Сервер зупинився під час надсилання: невідомо, чи дійшло. Удруге не надсилаємо, а передаємо в чергу дзвінків."""
    now = now_utc()
    rows = (await session.execute(
        select(Reminder, CcVisit).join(CcVisit, CcVisit.visit_id == Reminder.visit_id)
        .where(Reminder.status == "sending", Reminder.created_at <= now - timedelta(minutes=10)))).all()
    for reminder, visit in rows:
        reminder.status, reminder.error = "failed", "Надсилання перервалося: невідомо, чи дійшло"
        if reminder.response is None and visit.start_at > now and visit.status in ACTIVE_STATUSES and visit.missing_since is None:
            await _call_task(session, bot, visit, "undelivered", reminder.tg_user_id, reminder.id, notify=False)


async def process_deadlines(session: AsyncSession, bot: Bot, cc: ClinicCardsPort | None = None) -> int:
    """Немає відповіді за 24 год до прийому → черга дзвінків. Статус у CC змінюємо, лише якщо задано CC_STATUS_NO_ANSWER
    (клініка вирішила не чіпати: «Не додзвонилися» ставить адміністратор після власного дзвінка)."""
    cc = cc or get_cc()
    await _recover_interrupted(session, bot)
    no_answer_status = get_settings().cc_status_no_answer
    now = now_utc()
    rows = (await session.execute(
        select(Reminder, CcVisit).join(CcVisit, CcVisit.visit_id == Reminder.visit_id)
        .where(Reminder.status == "sent", Reminder.response.is_(None), Reminder.deadline_at <= now))).all()
    created = 0
    for reminder, visit in rows:
        reminder.status = "no_response"
        if visit.status not in ACTIVE_STATUSES or visit.missing_since is not None:
            continue
        if visit.status == get_settings().cc_status_confirmed:
            continue  # рецепція вже підтвердила візит іншим шляхом — дзвонити не треба
        if await calls.marked(session, [visit.visit_id]):
            continue  # пацієнтові вже подзвонили з панелі
        # Пацієнт міг відповісти на інше нагадування про цей самий візит (напр., з другого акаунта опікуна)
        answered = await session.scalar(select(func.count()).select_from(Reminder).where(
            Reminder.visit_id == visit.visit_id, Reminder.response.is_not(None)))
        if answered:
            continue
        if await _call_task(session, bot, visit, "no_response", reminder.tg_user_id, reminder.id, notify=False):
            created += 1
            if no_answer_status:
                await push_status(session, bot, cc, visit, no_answer_status, NO_ANSWER_FROM)
    if created:
        body = f"📞 У черзі дзвінків нових завдань: {created} (не відповіли на нагадування)."
        kb = InlineKeyboardBuilder()
        kb.button(text="📋 Черга дзвінків", callback_data=CallCb(a="list"))
        await notify_staff(bot, session, f"deadline:{now:%Y%m%d%H%M}", [x.tg_user_id for x in await fallback_recipients(session)],
                           body, kb.as_markup())
    return created


async def not_connected_tomorrow(session: AsyncSession, visits_tomorrow: list[CcVisit]) -> int:
    created = 0
    called = await calls.marked(session, [v.visit_id for v in visits_tomorrow])
    for visit in visits_tomorrow:
        if visit.status not in ACTIVE_STATUSES or visit.visit_id in called:
            continue
        if await chats_for_patient(session, visit.patient_id):
            continue
        if await insert_ignore(session, CallTask, {"patient_id": visit.patient_id, "visit_id": visit.visit_id,
                                                   "reason": "not_connected"}, ["visit_id", "reason"]):
            created += 1
    return created


async def reminder_summary(session: AsyncSession, visit_id: str) -> str | None:
    """Що бачить рецепція по візиту: «Підтверджено», «Запит на перенесення»…"""
    r = await session.scalar(select(Reminder).where(Reminder.visit_id == visit_id).order_by(Reminder.id.desc()).limit(1))
    if r is None:
        return None
    if r.response:
        return RESPONSE_LABELS[r.response]
    return {"sent": "Нагадування надіслано, без відповіді", "failed": "Не доставлено", "stale": "Запис змінився",
            "no_response": "Не відповів у строк", "sending": "Надсилається"}.get(r.status, r.status)


async def count_open_calls(session: AsyncSession) -> int:
    return await session.scalar(select(func.count()).select_from(CallTask).where(CallTask.status.in_(("open", "in_progress")))) or 0

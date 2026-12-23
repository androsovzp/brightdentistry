"""Звернення пацієнтів до рецепції: один тред на чат, епізоди, відповідальний, сповіщення."""
from __future__ import annotations

import html
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import timedelta
from typing import Any

from aiogram import Bot
from aiogram.utils.keyboard import InlineKeyboardBuilder
from sqlalchemy import and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc
from app.db.helpers import insert_ignore
from app.db.models import Staff, SupportDialog, SupportEvent, SupportMessage, TgUser
from app.services import catalog, media, runtime
from app.services.notify import SendResult, notify_staff, send_to_patient
from app.services.staff import fallback_recipients
from app.services.users import patient_label_for_user
from app.tg import texts
from app.tg.callbacks import DlgCb

QUEUES = {
    "new": "🆕 Нові",
    "unassigned": "🙋 Без відповідального",
    "work": "🛠 У роботі",
    "mine": "👤 Мої",
    "closed": "✅ Закриті",
}
PAGE = 8
TOUCHED = "touched_dialogs"  # session.info: розмови, які після commit треба оновити в групі


@dataclass
class Intake:
    dialog: SupportDialog
    message_id: int | None  # None — дубль
    new_episode: bool
    offhours_text: str | None


def esc(text: str | None) -> str:
    return html.escape(text or "", quote=False)


def preview(text: str, limit: int = 60) -> str:
    text = " ".join((text or "").split())
    return text if len(text) <= limit else text[: limit - 1] + "…"


async def get_or_create_dialog(session: AsyncSession, tg_user_id: int) -> SupportDialog:
    """Рядок заблоковано до кінця транзакції: повідомлення пацієнта й відповідь працівника не затирають одне одного."""
    locked = (select(SupportDialog).where(SupportDialog.tg_user_id == tg_user_id).with_for_update()
              .execution_options(populate_existing=True))
    dialog = await session.scalar(locked)
    if dialog is None:
        dialog_id = await insert_ignore(session, SupportDialog, {"tg_user_id": tg_user_id, "status": "new"}, ["tg_user_id"])
        dialog = await session.scalar(locked)
        if dialog_id:
            session.add(SupportEvent(dialog_id=dialog.id, kind="opened"))
    return dialog


async def lock_dialog(session: AsyncSession, dialog_id: int) -> SupportDialog | None:
    """Свіжий стан розмови під блокуванням: двоє, що натиснули одночасно, проходять по черзі."""
    return await session.get(SupportDialog, dialog_id, with_for_update=True, populate_existing=True)


def touch(session: AsyncSession, dialog: SupportDialog) -> None:
    """Розмова змінилася: після commit services/threads.py оновить її гілку в групі. Рядок має бути заблокований."""
    if runtime.value(runtime.SUPPORT_GROUP):
        dialog.thread_rev = (dialog.thread_rev or 0) + 1
        session.info.setdefault(TOUCHED, set()).add(dialog.id)


def leader_id(dialog: SupportDialog) -> int | None:
    """Хто веде розмову. Закриту не веде ніхто: відповісти й узяти її може кожен."""
    return None if dialog.status == "closed" else dialog.assignee_staff_id


def led_by_other(dialog: SupportDialog, staff_id: int, seen: int | None = None) -> bool:
    """Розмову веде колега, і автор дії цього не бачив. seen — хто вів її на екрані (None — ніхто або була закрита)."""
    return leader_id(dialog) not in (None, staff_id, seen)


async def last_in_id(session: AsyncSession, dialog_id: int) -> int:
    return await session.scalar(select(func.max(SupportMessage.id)).where(
        SupportMessage.dialog_id == dialog_id, SupportMessage.direction == "in")) or 0


async def wrote_after(session: AsyncSession, dialog_id: int, last_seen: int | None) -> bool:
    """Чи є повідомлення пацієнта, новіші за останнє, яке бачив працівник."""
    return await last_in_id(session, dialog_id) > (last_seen or 0)


def _start_episode(dialog: SupportDialog) -> None:
    dialog.episode_opened_at = now_utc()
    dialog.episode_first_response_at = None
    dialog.closed_at = None
    dialog.status = "in_work" if dialog.assignee_staff_id else "new"


async def _event(session: AsyncSession, dialog: SupportDialog, kind: str, **kw) -> SupportEvent:
    ev = SupportEvent(dialog_id=dialog.id, kind=kind, **kw)
    session.add(ev)
    await session.flush()
    return ev


async def patient_message(session: AsyncSession, bot: Bot | None, user: TgUser, text: str, *,
                          tg_message_id: int | None = None, media_type: str | None = None, media_meta: dict | None = None,
                          topic_hint: str | None = None, request_id: str | None = None) -> Intake:
    """request_id — ключ повтору з кабінету: однакові тексти поспіль там дозволені, дубль лише той самий запит."""
    dialog = await get_or_create_dialog(session, user.tg_user_id)
    now = now_utc()

    # Дія кнопкою (без tg_message_id): повторне натискання за 10 хв не створює дубль
    if tg_message_id is None and request_id is None:
        recent = await session.scalar(
            select(SupportMessage.id).where(
                SupportMessage.dialog_id == dialog.id, SupportMessage.direction == "in",
                SupportMessage.text == text, SupportMessage.created_at >= now - timedelta(minutes=10)))
        if recent:
            return Intake(dialog, None, False, None)

    msg_id = await insert_ignore(session, SupportMessage, {
        "dialog_id": dialog.id, "direction": "in", "tg_message_id": tg_message_id,
        "text": text or "", "media_type": media_type, "media_meta": media_meta,
        "request_id": request_id,
    }, ["request_id"] if request_id else ["dialog_id", "direction", "tg_message_id"])
    if msg_id is None:  # Telegram повторив апдейт або кабінет — запит
        return Intake(dialog, None, False, None)

    new_episode = dialog.status == "closed" or dialog.last_in_at is None
    if dialog.status == "closed":
        _start_episode(dialog)
        await _event(session, dialog, "reopened")
    if new_episode or not dialog.topic:
        dialog.topic = preview(topic_hint or text or media_label(media_type), 60)
    dialog.awaiting_reply = True
    dialog.last_in_at = now

    offhours = None
    if not catalog.is_open():
        if dialog.offhours_notice_at is None or now - dialog.offhours_notice_at > timedelta(hours=8):
            dialog.offhours_notice_at = now
            offhours = texts.SUPPORT_OFFHOURS.format(when=catalog.next_open_text())
    touch(session, dialog)
    await session.commit()  # повідомлення збережено, навіть якщо сповістити працівників не вийде

    await _notify_new_message(session, bot, dialog, user, msg_id, text or media_label(media_type))
    return Intake(dialog, msg_id, new_episode, offhours)


def media_label(media_type: str | None) -> str:
    return {"photo": "📷 Фото", "document": "📎 Документ", "voice": "🎤 Голосове", "video": "🎬 Відео",
            "video_note": "🎬 Відеоповідомлення", "audio": "🎵 Аудіо", "sticker": "Стікер"}.get(media_type or "", "Вкладення")


def open_dialog_kb(dialog: SupportDialog):
    from app.services import threads  # threads спирається на цей модуль

    kb = InlineKeyboardBuilder()
    if url := threads.dialog_link(dialog):
        kb.button(text="💬 Гілка в групі", url=url)
    kb.button(text="⚙️ Відкрити в боті" if url else "💬 Відкрити діалог", callback_data=DlgCb(a="open", d=dialog.id))
    return kb.adjust(1).as_markup()


async def _notify_new_message(session: AsyncSession, bot: Bot | None, dialog: SupportDialog, user: TgUser,
                              msg_id: int, text: str) -> None:
    recipients: list[Staff] = []
    if dialog.assignee_staff_id:
        assignee = await session.get(Staff, dialog.assignee_staff_id)
        if assignee and assignee.active:
            recipients = [assignee]
    who = "відповідальному" if recipients else "без відповідального"
    if not recipients:
        recipients = await fallback_recipients(session)
    label = await patient_label_for_user(session, user)
    if runtime.value(runtime.SUPPORT_GROUP):
        from app.services import threads

        await threads.ready(dialog.id)
        await session.refresh(dialog)  # гілку могли щойно створити
    body = f"💬 <b>Нове повідомлення</b> ({who})\n👤 {esc(label)}\n\n«{esc(preview(text, 300))}»"
    await notify_staff(bot, session, f"msg:{msg_id}", [s.tg_user_id for s in recipients], body, open_dialog_kb(dialog))


# ---------------------------------------------------------------- дії працівників
async def take(session: AsyncSession, dialog: SupportDialog, staff: Staff) -> bool:
    if dialog.assignee_staff_id == staff.id and dialog.status != "closed":
        return False
    prev = dialog.assignee_staff_id
    dialog.assignee_staff_id = staff.id
    if dialog.status == "closed":
        _start_episode(dialog)
    dialog.status = "in_work"
    await _event(session, dialog, "taken", actor_staff_id=staff.id, from_staff_id=prev, to_staff_id=staff.id)
    touch(session, dialog)
    return True


def format_reply(text: str) -> str:
    return f"{esc(text)}\n\n<i>{texts.SUPPORT_SIGNATURE}</i>".strip()


async def reply(session: AsyncSession, bot: Bot, dialog: SupportDialog, staff: Staff, text: str, last_seen: int) -> SendResult:
    """dialog — з lock_dialog, і його не веде колега. last_seen — останнє повідомлення пацієнта, яке бачив автор:
    на новіші він ще не відповів, тож розмова далі чекає."""
    result = await send_to_patient(bot, session, dialog.tg_user_id, format_reply(text), purpose="reply")
    session.add(SupportMessage(
        dialog_id=dialog.id, direction="out", staff_id=staff.id, tg_message_id=result.message_id, text=text,
        delivery_status="ok" if result.ok else "failed", delivery_error=result.error))
    touch(session, dialog)
    if not result.ok:
        await _event(session, dialog, "delivery_failed", actor_staff_id=staff.id, meta={"error": result.error})
        return result
    if dialog.status == "closed":
        _start_episode(dialog)
    if dialog.assignee_staff_id != staff.id:
        prev, dialog.assignee_staff_id = dialog.assignee_staff_id, staff.id
        await _event(session, dialog, "taken", actor_staff_id=staff.id, from_staff_id=prev, to_staff_id=staff.id)
    dialog.status = "in_work"
    await _answered(session, dialog, staff.id)
    dialog.awaiting_reply = dialog.awaiting_reply and await wrote_after(session, dialog.id, last_seen)
    await session.flush()
    return result


async def _answered(session: AsyncSession, dialog: SupportDialog, staff_id: int) -> None:
    """Відповідь доставлено. Викликати до зміни awaiting_reply: час першої відповіді — лише для звернень пацієнта."""
    now = now_utc()
    dialog.last_out_at = now
    if dialog.episode_first_response_at is None:
        dialog.episode_first_response_at = now
        if dialog.awaiting_reply:
            secs = int((now - dialog.episode_opened_at).total_seconds())
            await _event(session, dialog, "first_response", actor_staff_id=staff_id, meta={"seconds": secs})


async def queue_reply(session: AsyncSession, dialog: SupportDialog, staff: Staff, text: str, request_id: str, *,
                      media_type: str | None = None, media_meta: dict | None = None,
                      thread_msg_id: int | None = None) -> int | None:
    """Відповідь із панелі або гілки, крок 1: записати й узяти розмову. Після commit — deliver_reply.

    None — цей запит уже був (зв'язок обірвався, і панель повторила): вдруге не надсилаємо.
    """
    now = now_utc()  # в історії «взято в роботу» стоїть перед відповіддю
    msg_id = await insert_ignore(session, SupportMessage, {
        "dialog_id": dialog.id, "direction": "out", "staff_id": staff.id, "text": text,
        "delivery_status": "sending", "request_id": request_id, "media_type": media_type, "media_meta": media_meta,
        "thread_msg_id": thread_msg_id}, ["request_id"])
    if msg_id is None:
        return None
    if dialog.status == "closed":
        _start_episode(dialog)
    if dialog.assignee_staff_id != staff.id:
        prev, dialog.assignee_staff_id = dialog.assignee_staff_id, staff.id
        await _event(session, dialog, "taken", actor_staff_id=staff.id, from_staff_id=prev, to_staff_id=staff.id, created_at=now)
    dialog.status = "in_work"
    touch(session, dialog)
    await session.flush()
    return msg_id


async def deliver_reply(session: AsyncSession, bot: Bot | None, message_id: int, last_seen: int | None,
                        send: Callable[[], Awaitable[Any]] | None = None) -> SendResult:
    """Відповідь із панелі або гілки, крок 2: надіслати й записати результат. bot=None — Telegram вимкнено (локальний запуск).

    last_seen — останнє повідомлення пацієнта, яке бачив автор відповіді: на новіші він ще не відповів.
    """
    msg = await session.get(SupportMessage, message_id)
    dialog = await session.get(SupportDialog, msg.dialog_id)
    result = (await send_to_patient(bot, session, dialog.tg_user_id, format_reply(msg.text), purpose="reply", send=send)
              if bot else SendResult(False, error="Telegram вимкнено (локальний запуск)"))
    # Поки надсилали, пацієнт міг написати, а колега — закрити розмову: беремо свіжий стан
    await session.refresh(dialog, with_for_update=True)
    touch(session, dialog)
    msg.tg_message_id = result.message_id
    if sent := media.describe(result.message):  # тепер файл у Telegram, і панель може його відкрити
        msg.media_type, msg.media_meta = media.kind_of(result.message), {**(msg.media_meta or {}), **sent}
    msg.delivery_status, msg.delivery_error = ("ok", None) if result.ok else ("failed", result.error)
    if not result.ok:
        await _event(session, dialog, "delivery_failed", actor_staff_id=msg.staff_id, meta={"error": result.error})
        return result
    await _answered(session, dialog, msg.staff_id)
    dialog.awaiting_reply = dialog.awaiting_reply and await wrote_after(session, dialog.id, last_seen)
    return result


async def withdraw(session: AsyncSession, dialog: SupportDialog, staff: Staff, messages: list[SupportMessage]) -> None:
    """Відповіді видалено в пацієнта. Якщо інших після його повідомлення не було — розмова знову чекає."""
    for m in messages:
        m.delivery_status = "deleted"
    await _event(session, dialog, "withdrawn", actor_staff_id=staff.id, meta={"messages": [m.id for m in messages]})
    answered = await session.scalar(select(func.max(SupportMessage.id)).where(
        SupportMessage.dialog_id == dialog.id, SupportMessage.direction == "out", SupportMessage.delivery_status == "ok")) or 0
    if dialog.status != "closed" and await wrote_after(session, dialog.id, answered):
        dialog.awaiting_reply = True
    touch(session, dialog)


async def handover(session: AsyncSession, bot: Bot | None, dialog: SupportDialog, actor: Staff, to: Staff) -> bool:
    if dialog.assignee_staff_id == to.id:
        return False
    prev = dialog.assignee_staff_id
    dialog.assignee_staff_id = to.id
    if dialog.status == "closed":
        _start_episode(dialog)
    dialog.status = "in_work"
    ev = await _event(session, dialog, "handed_over", actor_staff_id=actor.id, from_staff_id=prev, to_staff_id=to.id)
    touch(session, dialog)
    user = await session.get(TgUser, dialog.tg_user_id)
    label = await patient_label_for_user(session, user) if user else f"ID {dialog.tg_user_id}"
    body = f"🔁 <b>Вам передали діалог</b>\n👤 {esc(label)}\nТема: {esc(dialog.topic)}\nПередав(ла): {esc(actor.signature)}"
    await notify_staff(bot, session, f"handover:{ev.id}", [to.tg_user_id], body, open_dialog_kb(dialog))
    return True


async def close(session: AsyncSession, dialog: SupportDialog, staff: Staff) -> bool:
    if dialog.status == "closed":
        return False
    dialog.status = "closed"
    dialog.closed_at = now_utc()
    dialog.awaiting_reply = False
    await _event(session, dialog, "closed", actor_staff_id=staff.id)
    touch(session, dialog)
    return True


async def start_outgoing(session: AsyncSession, dialog: SupportDialog, staff: Staff) -> None:
    """Пишемо першими: діалог із цим пацієнтом стає «У роботі» за працівником."""
    if dialog.status == "closed":
        _start_episode(dialog)
    if dialog.assignee_staff_id is None:
        dialog.assignee_staff_id = staff.id
        await _event(session, dialog, "taken", actor_staff_id=staff.id, to_staff_id=staff.id)
    dialog.status = "in_work"
    if not dialog.topic:
        dialog.topic = "Повідомлення від відділу турботи"
    await session.flush()


# ---------------------------------------------------------------- черги й історія
def _queue_filter(queue: str, me: Staff | None, staff_filter: int = 0):
    open_ = SupportDialog.status != "closed"
    conds = {
        "new": and_(open_, SupportDialog.episode_first_response_at.is_(None), SupportDialog.last_in_at.is_not(None)),
        "unassigned": and_(open_, SupportDialog.assignee_staff_id.is_(None)),
        "work": and_(open_, SupportDialog.assignee_staff_id.is_not(None)),
        "mine": and_(open_, SupportDialog.assignee_staff_id == (me.id if me else -1)),
        "closed": SupportDialog.status == "closed",
    }[queue]
    if staff_filter:
        conds = and_(conds, SupportDialog.assignee_staff_id == staff_filter)
    return conds


async def queue_counts(session: AsyncSession, me: Staff | None) -> dict[str, int]:
    out = {}
    for q in QUEUES:
        out[q] = await session.scalar(select(func.count()).select_from(SupportDialog).where(_queue_filter(q, me))) or 0
    return out


async def list_queue(session: AsyncSession, queue: str, me: Staff | None, page: int = 0, staff_filter: int = 0):
    where = _queue_filter(queue, me, staff_filter)
    total = await session.scalar(select(func.count()).select_from(SupportDialog).where(where)) or 0
    order = SupportDialog.closed_at.desc() if queue == "closed" else SupportDialog.last_in_at.desc().nulls_last()
    rows = await session.execute(
        select(SupportDialog, TgUser)
        .join(TgUser, TgUser.tg_user_id == SupportDialog.tg_user_id, isouter=True)
        .where(where).order_by(SupportDialog.awaiting_reply.desc(), order).offset(page * PAGE).limit(PAGE))
    return rows.all(), total


async def history(session: AsyncSession, dialog_id: int, limit: int = 12) -> list[tuple[SupportMessage, Staff | None]]:
    rows = await session.execute(
        select(SupportMessage, Staff).join(Staff, Staff.id == SupportMessage.staff_id, isouter=True)
        .where(SupportMessage.dialog_id == dialog_id).order_by(SupportMessage.id.desc()).limit(limit))
    return list(reversed(rows.all()))


async def stats(session: AsyncSession, days: int = 7) -> dict:
    since = now_utc() - timedelta(days=days)
    events = (await session.scalars(select(SupportEvent).where(SupportEvent.created_at >= since))).all()
    staff = {s.id: s for s in await session.scalars(select(Staff))}
    first = [e for e in events if e.kind == "first_response"]
    per_staff: dict[int, list[int]] = {}
    for e in first:
        per_staff.setdefault(e.actor_staff_id or 0, []).append(int(e.meta.get("seconds", 0)))
    return {
        "dialogs": len({e.dialog_id for e in events if e.kind in ("opened", "reopened")}),
        "first_response": [int(e.meta.get("seconds", 0)) for e in first],
        "per_staff": {staff[k].signature if k in staff else "—": v for k, v in per_staff.items()},
        "handovers": sum(1 for e in events if e.kind == "handed_over"),
        "delivery_failed": sum(1 for e in events if e.kind == "delivery_failed"),
    }

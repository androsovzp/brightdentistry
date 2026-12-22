"""Група працівників з гілками: одна гілка — один пацієнт.

База — головна, гілка лише показує її стан. Зміна в розмові збільшує `thread_rev` (support.touch), а `sync` дописує в гілку
те, чого там ще немає, і зрівнює `thread_done`. Тому збій Telegram чи перезапуск сервера нічого не губить:
недописане раз на хвилину підбирає `sync_pending`.
"""
from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable, Coroutine
from typing import Any, TypeVar
from weakref import WeakValueDictionary

from aiogram import Bot
from aiogram.exceptions import TelegramAPIError, TelegramBadRequest, TelegramRetryAfter
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup, Message, ReactionTypeEmoji, ReplyParameters
from sqlalchemy import event, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session

from app.clock import fmt_dt_short, now_local
from app.db.models import Staff, SupportDialog, SupportEvent, SupportMessage, TgUser
from app.db.session import session_scope
from app.services import runtime, support, traffic
from app.services.notify import describe_error, notify_staff
from app.services.staff import active_staff
from app.services.support import esc
from app.services.users import patient_label_for_user
from app.tg.callbacks import ThreadCb
from app.tg.dispatcher import bot_or_none

log = logging.getLogger("threads")
T = TypeVar("T")

START_PREFIX = "dlg_"  # t.me/<bot>?start=dlg_<id> — розмова в адмінці бота
NOTE_MARK = "."
# Значки гілок — лише з набору Telegram (getForumTopicIconStickers): ❗️ ❓ 💬 ✅
ICONS = {"new": "5379748062124056162", "wait": "5377316857231450742", "work": "5417915203100613993", "closed": "5237699328843200968"}
HISTORY = 8  # скільки попередніх повідомлень показати в новій гілці
NO_CAPTION = ("sticker", "video_note")


class ThreadGone(Exception):
    """Гілку видалили вручну."""


def group_id() -> int | None:
    return runtime.value(runtime.SUPPORT_GROUP) or None


def dialog_link(dialog: SupportDialog) -> str | None:
    if not dialog.thread_id or dialog.thread_chat_id != group_id():
        return None
    return f"https://t.me/c/{str(dialog.thread_chat_id).removeprefix('-100')}/{dialog.thread_id}"


# ---------------------------------------------------------------- фонові задачі
_tasks: set[asyncio.Task] = set()
_latest: dict[int, asyncio.Task] = {}
_locks: WeakValueDictionary[int, asyncio.Lock] = WeakValueDictionary()
_resume_at = 0.0  # Telegram попросив зачекати: до цього часу (loop.time) у групу не пишемо


def spawn(coro: Coroutine[Any, Any, Any]) -> asyncio.Task:
    task = asyncio.get_running_loop().create_task(coro)
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)
    return task


async def drain(timeout: float = 20.0) -> None:
    while _tasks:
        done, _ = await asyncio.wait(list(_tasks), timeout=timeout)
        if not done:
            return


@event.listens_for(Session, "after_commit")
def _after_commit(session: Session) -> None:
    ids = session.info.pop(support.TOUCHED, None)
    if not ids or bot_or_none() is None:
        return
    for dialog_id in ids:
        _latest[dialog_id] = task = spawn(_sync_safely(dialog_id))
        task.add_done_callback(lambda t, d=dialog_id: _latest.pop(d, None) if _latest.get(d) is t else None)


@event.listens_for(Session, "after_rollback")
def _after_rollback(session: Session) -> None:
    session.info.pop(support.TOUCHED, None)


async def ready(dialog_id: int, timeout: float = 3.0) -> None:
    """Чекає, поки свіжі зміни з'являться в гілці, але недовго: сповіщення важливіше за посилання."""
    if task := _latest.get(dialog_id):
        await asyncio.wait([task], timeout=timeout)


def _hold(exc: TelegramRetryAfter) -> None:
    global _resume_at
    log.info("Telegram asks to wait %d s", exc.retry_after)
    _resume_at = max(_resume_at, asyncio.get_running_loop().time() + exc.retry_after + 0.5)


async def call(make: Callable[[], Awaitable[T]]) -> T:
    """Запит до групи. Бот може надсилати в неї близько 20 повідомлень на хвилину: понад це чекаємо, скільки скаже Telegram."""
    for _ in range(8):
        if (wait := _resume_at - asyncio.get_running_loop().time()) > 0:
            await asyncio.sleep(wait)
        try:
            return await make()
        except TelegramRetryAfter as exc:
            _hold(exc)
    return await make()


async def _in_thread(make: Callable[[], Awaitable[T]]) -> T | None:
    try:
        return await call(make)
    except TelegramBadRequest as exc:
        text = exc.message.lower()
        if "not_modified" in text or "not modified" in text:
            return None
        if "thread not found" in text or "topic_deleted" in text or "topic_id_invalid" in text:
            raise ThreadGone from exc
        raise


# ---------------------------------------------------------------- вигляд
def keyboard(dialog_id: int, leader: int | None, upto: int, *, offer_take: bool = False) -> InlineKeyboardMarkup:
    """upto — id останнього повідомлення, яке видно над кнопками: новіше від пацієнта не дасть закрити розмову."""
    def b(text: str, a: str) -> InlineKeyboardButton:
        return InlineKeyboardButton(text=text, callback_data=ThreadCb(a=a, d=dialog_id, s=leader or 0, m=upto).pack())

    row = [b("🔁 Передати", "ho"), b("✅ Закрити", "close")]
    if not leader or offer_take:
        row.insert(0, b("✋ Взяти собі" if leader else "✋ Взяти", "take"))
    return InlineKeyboardMarkup(inline_keyboard=[row])


def _icon(d: SupportDialog) -> str:
    if d.status == "closed":
        return "closed"
    if not d.awaiting_reply:
        return "work"
    return "new" if d.episode_first_response_at is None else "wait"


def state(icon: str, leader: int | None, closed: bool) -> str:
    return f"{icon}:{leader or 0}:{int(closed)}"


def shown(d: SupportDialog) -> tuple[str, int, bool]:
    """Що вже видно в гілці: значок, хто веде, чи закрита вона."""
    icon, leader, closed = (d.thread_state or ":0:0").split(":")
    return icon, int(leader), closed == "1"


def _history_line(m: SupportMessage, author: Staff | None) -> str:
    who = "👤" if m.direction == "in" else f"🩷 {esc(author.signature)}:" if author else "🩷"
    media = support.media_label(m.media_type) if m.media_type else ""
    return f"<i>{fmt_dt_short(m.created_at)}</i> {who} " + " · ".join(x for x in (media, esc(support.preview(m.text, 200))) if x)


async def _card(session: AsyncSession, bot: Bot, d: SupportDialog, user: TgUser | None, label: str) -> str:
    username = f" (@{esc(user.username)})" if user and user.username else ""
    text = (f"👤 <b>{esc(label)}</b>{username}\nДжерело: {esc(await traffic.source_label(session, user))}\n"
            f'<a href="https://t.me/{(await bot.me()).username}?start={START_PREFIX}{d.id}">Картка й дії в боті</a>\n\n'
            "Пишіть просто в цій гілці: пацієнт отримає повідомлення від імені бота.\n"
            f"Нотатка для колег починається з крапки: «{NOTE_MARK}передзвонити о 15:00». Пацієнт її не побачить.")
    before = [(m, a) for m, a in await support.history(session, d.id, 60) if m.id <= d.thread_from_id and m.delivery_status != "deleted"]
    if before:
        text += "\n\n<b>Раніше</b>\n" + "\n".join(_history_line(m, a) for m, a in before[-HISTORY:])
    return text


# ---------------------------------------------------------------- синхронізація
async def _sync_safely(dialog_id: int) -> None:
    try:
        await sync(dialog_id)
    except TelegramAPIError as exc:  # спробує ще раз щохвилинна задача
        log.warning("Thread of dialog %d is not updated: %s", dialog_id, exc.__class__.__name__)
        await _tell_heads(exc)
    except Exception:
        log.exception("Thread of dialog %d is not updated", dialog_id)


async def _tell_heads(exc: TelegramAPIError) -> None:
    async with session_scope() as session:
        heads = [s.tg_user_id for s in await active_staff(session) if s.is_head]
        await notify_staff(bot_or_none(), session, f"threads_error:{now_local():%Y%m%d}", heads,
                           "⚠️ <b>Не вдається писати в групу з гілками</b>\n"
                           f"{esc(describe_error(exc))}\n\nПеревірте, чи бот у групі й чи має право «Керування темами». "
                           "Відповідати пацієнтам можна в адмінці: «💬 Повідомлення».")


async def sync_pending(limit: int = 15) -> None:
    """Те, що не вдалося дописати одразу: збій Telegram, перезапуск, щойно підключена група."""
    if not group_id():
        return
    async with session_scope() as session:
        ids = (await session.scalars(select(SupportDialog.id).where(SupportDialog.thread_rev != SupportDialog.thread_done)
                                     .order_by(SupportDialog.last_in_at.desc().nulls_last()).limit(limit))).all()
    for dialog_id in ids:
        await _sync_safely(dialog_id)


async def sync(dialog_id: int) -> None:
    bot, chat = bot_or_none(), group_id()
    if bot is None or chat is None:
        return
    lock = _locks.setdefault(dialog_id, asyncio.Lock())
    async with lock:
        try:
            await _sync(bot, chat, dialog_id)
        except ThreadGone:
            log.info("Thread of dialog %d was deleted, creating a new one", dialog_id)
            await _set(dialog_id, thread_id=None)
            await _sync(bot, chat, dialog_id)


async def _set(dialog_id: int, **values: Any) -> None:
    async with session_scope() as session:
        await session.execute(update(SupportDialog).where(SupportDialog.id == dialog_id).values(**values))


async def _sync(bot: Bot, chat: int, dialog_id: int) -> None:
    async with session_scope() as session:
        d = await session.get(SupportDialog, dialog_id)
        if d is None or (d.thread_rev == d.thread_done and d.thread_chat_id == chat and d.thread_id):
            return
        user = await session.get(TgUser, d.tg_user_id)
        label = await patient_label_for_user(session, user) if user else f"ID {d.tg_user_id}"
        leader = await session.get(Staff, support.leader_id(d)) if support.leader_id(d) else None
    rev, icon, closed = d.thread_rev, _icon(d), d.status == "closed"

    if not d.thread_id or d.thread_chat_id != chat:
        d = await _create(bot, chat, d, user, label, icon)
        if d is None:
            return
    old_icon, old_leader, old_closed = shown(d)
    thread = d.thread_id

    if old_closed and not closed:
        await _in_thread(lambda: bot.reopen_forum_topic(chat, thread))
        old_closed = False
        await _set(dialog_id, thread_state=state(old_icon, old_leader, old_closed))
    await _post_messages(bot, chat, d, user, leader)
    if leader and leader.id != old_leader:
        await _in_thread(lambda: bot.send_message(chat, f"✋ Веде: <b>{esc(leader.signature)}</b>", message_thread_id=thread,
                                                  disable_notification=True))
        old_leader = leader.id
        await _set(dialog_id, thread_state=state(old_icon, old_leader, old_closed))
    if icon != old_icon:
        await _in_thread(lambda: bot.edit_forum_topic(chat, thread, name=label[:128], icon_custom_emoji_id=ICONS[icon]))
        await _set(dialog_id, thread_state=state(icon, old_leader, old_closed))
    if closed and not old_closed:
        await _in_thread(lambda: _post_closed(bot, chat, thread, dialog_id))
        await _set(dialog_id, thread_state=state(icon, 0, True))
        await _in_thread(lambda: bot.close_forum_topic(chat, thread))
    await _set(dialog_id, thread_done=rev)


async def _create(bot: Bot, chat: int, d: SupportDialog, user: TgUser | None, label: str, icon: str) -> SupportDialog | None:
    topic = await call(lambda: bot.create_forum_topic(chat, label[:128], icon_custom_emoji_id=ICONS[icon]))
    thread = topic.message_thread_id
    async with session_scope() as session:
        # Окремими повідомленнями показуємо лише останню репліку (усе поспіль від однієї сторони), решту — короткою історією
        rows = (await session.execute(select(SupportMessage.id, SupportMessage.direction).where(
            SupportMessage.dialog_id == d.id).order_by(SupportMessage.id.desc()).limit(20))).all()
        start = next((i for i, direction in rows if direction != rows[0][1]), rows[-1][0] - 1 if rows else 0)
        # Два екземпляри сервера під час деплою могли створити гілку одночасно: лишається перша
        mine = (await session.execute(update(SupportDialog).where(
            SupportDialog.id == d.id, or_(SupportDialog.thread_id.is_(None), SupportDialog.thread_chat_id != chat)).values(
            thread_chat_id=chat, thread_id=thread, thread_from_id=start, thread_state=state(icon, None, False)))).rowcount == 1
        if mine:
            await session.execute(update(SupportMessage).where(SupportMessage.dialog_id == d.id).values(thread_msg_id=None))
            d = await session.get(SupportDialog, d.id, populate_existing=True)
            card = await _card(session, bot, d, user, label)
    if not mine:
        await _in_thread(lambda: bot.delete_forum_topic(chat, thread))
        return None
    await _in_thread(lambda: bot.send_message(chat, card, message_thread_id=thread, disable_web_page_preview=True,
                                              disable_notification=True))
    return d


async def _post_messages(bot: Bot, chat: int, d: SupportDialog, user: TgUser | None, leader: Staff | None) -> None:
    name = user.display_name if user else f"ID {d.tg_user_id}"
    while True:
        async with session_scope() as session:
            found = (await session.execute(
                select(SupportMessage, Staff).join(Staff, Staff.id == SupportMessage.staff_id, isouter=True).where(
                    SupportMessage.dialog_id == d.id, SupportMessage.id > d.thread_from_id, SupportMessage.thread_msg_id.is_(None),
                    SupportMessage.delivery_status.in_(("ok", "failed"))).order_by(SupportMessage.id).limit(1))).first()
        if found is None:
            return
        m, author = found
        sent = await _post(bot, chat, d, m, name, author, keyboard(d.id, leader.id if leader else None, m.id))
        async with session_scope() as session:
            await session.execute(update(SupportMessage).where(SupportMessage.id == m.id).values(thread_msg_id=sent.message_id))


async def _post(bot: Bot, chat: int, d: SupportDialog, m: SupportMessage, name: str, author: Staff | None,
                kb: InlineKeyboardMarkup) -> Any:
    if m.direction == "in":
        head = f"👤 <b>{esc(name)}</b>"
    else:
        head = f"🩷 <b>{esc(author.signature) if author else 'Bright'}</b> (з адмінки)"
        if m.delivery_status == "failed":
            head += f"\n⚠️ Не доставлено: {esc(m.delivery_error)}"
    # Файл — копією з розмови з пацієнтом: і від пацієнта, і надісланий йому з панелі
    if m.media_type and m.tg_message_id and m.delivery_status == "ok":
        # Підпис до фото — до 1024 символів: довгий лишаємо як є, без імені
        caption = {} if m.media_type in NO_CAPTION or len(m.text) > 900 else {"caption": f"{head}\n{esc(m.text)}".strip()}
        try:
            return await _in_thread(lambda: bot.copy_message(chat, d.tg_user_id, m.tg_message_id, message_thread_id=d.thread_id,
                                                             reply_markup=kb, **caption))
        except TelegramBadRequest:  # повідомлення вже видалили в розмові з пацієнтом
            head += f"\n{support.media_label(m.media_type)} — відкрити не вдалося"
    elif m.media_type:  # файл із панелі не дійшов до пацієнта: копіювати нічого
        head += f"\n{support.media_label(m.media_type)}"
    body = esc(m.text)
    text = f"{head}\n{body}" if len(m.text) <= 3900 else body  # Telegram приймає до 4096 символів
    return await _in_thread(lambda: bot.send_message(chat, text, message_thread_id=d.thread_id, reply_markup=kb))


async def _post_closed(bot: Bot, chat: int, thread: int, dialog_id: int) -> Message:
    async with session_scope() as session:
        who = await session.scalar(select(Staff.signature).join(SupportEvent, SupportEvent.actor_staff_id == Staff.id).where(
            SupportEvent.dialog_id == dialog_id, SupportEvent.kind == "closed").order_by(SupportEvent.id.desc()).limit(1))
        upto = await support.last_in_id(session, dialog_id)
    kb = InlineKeyboardMarkup(inline_keyboard=[[
        InlineKeyboardButton(text="🔓 Відкрити знову", callback_data=ThreadCb(a="take", d=dialog_id, m=upto).pack())]])
    return await bot.send_message(chat, "✅ Розмову закрито" + (f" · {esc(who)}" if who else ""), message_thread_id=thread,
                                  reply_markup=kb, disable_notification=True)


# ---------------------------------------------------------------- відповіді бота працівникам у гілці
async def react(message: Message, emoji: str) -> None:
    try:
        await message.bot.set_message_reaction(message.chat.id, message.message_id, [ReactionTypeEmoji(emoji=emoji)])
    except TelegramAPIError:  # реакції в групі можуть бути вимкнені
        log.info("Reaction is not set")


async def say(message: Message, text: str, kb: InlineKeyboardMarkup | None = None, *, emoji: str | None = None) -> None:
    """Відповідь на повідомлення працівника. Якщо Telegram просить зачекати — одразу реакція, а текст трохи згодом."""
    async def send() -> Message:
        return await message.bot.send_message(
            message.chat.id, text, message_thread_id=message.message_thread_id, reply_markup=kb, disable_notification=True,
            reply_parameters=ReplyParameters(message_id=message.message_id, allow_sending_without_reply=True))

    async def later() -> None:
        try:
            await call(send)
        except TelegramAPIError as exc:
            log.warning("Reply in a thread failed: %s", exc.__class__.__name__)

    if _resume_at <= asyncio.get_running_loop().time():
        try:
            await send()
            return
        except TelegramRetryAfter as exc:
            _hold(exc)
        except TelegramAPIError as exc:
            log.warning("Reply in a thread failed: %s", exc.__class__.__name__)
            return
    if emoji:
        await react(message, emoji)
    spawn(later())


# ---------------------------------------------------------------- пошук і склад групи
async def by_thread(session: AsyncSession, chat_id: int, thread_id: int | None) -> int | None:
    if thread_id is None:
        return None
    return await session.scalar(select(SupportDialog.id).where(
        SupportDialog.thread_chat_id == chat_id, SupportDialog.thread_id == thread_id))


async def seen_before(session: AsyncSession, dialog_id: int, message_id: int) -> int:
    """Останнє повідомлення пацієнта, яке було в гілці, коли працівник писав: номери повідомлень у групі лише зростають."""
    return await session.scalar(select(func.max(SupportMessage.id)).where(
        SupportMessage.dialog_id == dialog_id, SupportMessage.direction == "in", SupportMessage.thread_msg_id < message_id)) or 0


async def connect(session: AsyncSession, chat_id: int, title: str, actor_tg_id: int) -> None:
    await runtime.put(session, runtime.SUPPORT_GROUP_TITLE, title, actor_tg_id)
    await runtime.put(session, runtime.SUPPORT_GROUP, chat_id, actor_tg_id)
    # Відкриті розмови з'являться в групі самі, протягом кількох хвилин
    await session.execute(update(SupportDialog).where(SupportDialog.status != "closed").values(thread_rev=SupportDialog.thread_rev + 1))


async def disconnect(session: AsyncSession, actor_tg_id: int | None) -> None:
    await runtime.put(session, runtime.SUPPORT_GROUP, 0, actor_tg_id)


async def remove_member(bot: Bot, tg_user_id: int) -> bool:
    """Колишній працівник не має читати розмови. False — не вдалося, треба видалити вручну."""
    chat = group_id()
    if chat is None:
        return True
    try:
        await bot.ban_chat_member(chat, tg_user_id)
        await bot.unban_chat_member(chat, tg_user_id, only_if_banned=True)  # щоб людину можна було запросити знову
        return True
    except TelegramAPIError as exc:
        log.warning("Cannot remove staff from the group: %s", exc.__class__.__name__)
        return False

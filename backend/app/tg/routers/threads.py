"""Група працівників з гілками (бік працівників): відповіді, нотатки, кнопки, підключення групи.

Правила розмов — у services/support.py, ті самі, що в адмінці й панелі. Сама гілка оновлюється в services/threads.py.
"""
from __future__ import annotations

import asyncio
from typing import Any

from aiogram import Bot, F, Router
from aiogram.exceptions import TelegramAPIError, TelegramBadRequest
from aiogram.filters import Command, Filter
from aiogram.types import (
    CallbackQuery,
    ChatMemberUpdated,
    InlineKeyboardButton,
    InlineKeyboardMarkup,
    Message,
    ReplyParameters,
)
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Staff, SupportDialog, SupportMessage
from app.db.session import session_scope
from app.services import media, support, threads
from app.services.notify import notify_staff
from app.services.staff import active_staff, get_staff_by_tg
from app.services.support import esc
from app.tg import texts
from app.tg.callbacks import ThreadCb

router = Router(name="threads")

ANONYMOUS = 1087968824  # від імені цього «бота» пишуть адміністратори з увімкненою анонімністю
UNSUPPORTED = ("contact", "location", "venue", "poll", "dice", "game", "story", "checklist", "paid_media")
TEXT_LIMIT, CAPTION_LIMIT = 4000, 980  # Telegram: 4096 і 1024 разом із підписом відділу турботи
ALBUM_WAIT = 1.5  # секунд: фото альбому приходять окремими повідомленнями


class InGroup(Filter):
    """Лише підключена група. В інших групах бот мовчить."""

    async def __call__(self, event: Message | CallbackQuery | ChatMemberUpdated) -> bool:
        chat = event.message.chat if isinstance(event, CallbackQuery) and event.message else getattr(event, "chat", None)
        return chat is not None and chat.id == threads.group_id()


# ---------------------------------------------------------------- підключення
@router.message(F.chat.type.in_({"group", "supergroup"}), Command("connect"))
async def connect(message: Message, session: AsyncSession) -> None:
    if message.from_user and message.from_user.id == ANONYMOUS:
        await message.reply("Вимкніть для себе «Анонімність» у правах адміністратора й надішліть /connect ще раз.")
        return
    staff = await get_staff_by_tg(session, message.from_user.id) if message.from_user else None
    if staff is None or not staff.is_head:
        return  # чужа група: не підказуємо, що це за бот
    if not message.chat.is_forum:
        await message.reply("Спершу увімкніть у налаштуваннях групи «Теми», тоді надішліть /connect ще раз.")
        return
    me = await message.bot.get_chat_member(message.chat.id, message.bot.id)
    if not getattr(me, "can_manage_topics", False):
        await message.reply("Зробіть бота адміністратором групи з правом «Керування темами» й надішліть /connect ще раз.")
        return
    again = threads.group_id() == message.chat.id
    if not again:
        await threads.connect(session, message.chat.id, message.chat.title or "", staff.tg_user_id)
    missing = [name for right, name in (("can_delete_messages", "«Видалення повідомлень» (прибирати службові записи)"),
                                        ("can_restrict_members", "«Блокування користувачів» (видаляти колишніх працівників)"))
               if not getattr(me, right, False)]
    await message.reply(
        ("✅ Цю групу вже підключено." if again else
         "✅ Групу підключено. Кожен пацієнт отримає свою гілку, відкриті розмови з'являться протягом кількох хвилин.") +
        "\n\nУчасники групи бачать усі розмови, тому додавайте лише працівників." +
        ("\n\n⚠️ Боту ще потрібні права:\n• " + "\n• ".join(missing) if missing else ""))
    if not again:
        heads = [s.tg_user_id for s in await active_staff(session) if s.is_head and s.id != staff.id]
        await notify_staff(message.bot, session, f"group:{message.chat.id}:{message.message_id}", heads,
                           f"⚙️ {esc(staff.signature)}: підключено групу з гілками «{esc(message.chat.title)}»")


@router.my_chat_member(InGroup())
async def bot_rights(event: ChatMemberUpdated, session: AsyncSession) -> None:
    status = event.new_chat_member.status
    if status in ("left", "kicked"):
        await threads.disconnect(session, None)
        text = "Бота видалили з групи з гілками, тому її вимкнено. Розмови — в адмінці, «💬 Повідомлення»."
    elif not getattr(event.new_chat_member, "can_manage_topics", False):
        text = "У групі з гілками бот втратив право «Керування темами»: нові розмови там не з'являтимуться."
    else:
        return
    heads = [s.tg_user_id for s in await active_staff(session) if s.is_head]
    await notify_staff(event.bot, session, f"group_rights:{int(event.date.timestamp())}:{status}", heads, f"⚠️ {text}")


@router.message(InGroup(), F.new_chat_members)
async def newcomers(message: Message, session: AsyncSession) -> None:
    strangers = [u for u in message.new_chat_members if not u.is_bot and await get_staff_by_tg(session, u.id) is None]
    if not strangers:
        return
    heads = [s.tg_user_id for s in await active_staff(session) if s.is_head]
    names = ", ".join(esc(u.full_name) for u in strangers)
    await notify_staff(message.bot, session, f"group_stranger:{message.message_id}", heads,
                       f"⚠️ У групі з гілками з'явилася людина, якої немає серед працівників: <b>{names}</b>. "
                       "Вона бачить розмови з пацієнтами. Видаліть її з групи або запросіть у «⚙️ Налаштування → Працівники».")


# ---------------------------------------------------------------- службові записи гілок
def _from_this_bot(message: Message) -> bool:
    return message.from_user is not None and message.from_user.id == message.bot.id


@router.message(InGroup(), _from_this_bot, F.forum_topic_edited | F.forum_topic_closed | F.forum_topic_reopened)
async def own_service_message(message: Message) -> None:
    """«Бот змінив значок» після кожного повідомлення лише заважає читати."""
    try:
        await message.delete()
    except TelegramAPIError:
        pass  # немає права «Видалення повідомлень»


@router.message(InGroup(), F.forum_topic_closed)
async def closed_by_hand(message: Message, session: AsyncSession) -> None:
    """Гілку закрили в самому Telegram — це те саме, що «✅ Закрити»."""
    dialog_id = await threads.by_thread(session, message.chat.id, message.message_thread_id)
    if dialog_id is None:
        return
    staff = await get_staff_by_tg(session, message.from_user.id)
    dialog = await support.lock_dialog(session, dialog_id)
    icon, leader, _ = threads.shown(dialog)
    dialog.thread_state = threads.state(icon, leader, True)
    unseen = await support.wrote_after(session, dialog_id, await threads.seen_before(session, dialog_id, message.message_id))
    if staff and not unseen:
        await support.close(session, dialog, staff)
    support.touch(session, dialog)  # не закрили — гілка відкриється знову


@router.message(InGroup(), F.forum_topic_reopened)
async def reopened_by_hand(message: Message, session: AsyncSession) -> None:
    dialog_id = await threads.by_thread(session, message.chat.id, message.message_thread_id)
    if dialog_id is not None:
        dialog = await support.lock_dialog(session, dialog_id)
        icon, leader, _ = threads.shown(dialog)
        dialog.thread_state = threads.state(icon, leader, False)


# ---------------------------------------------------------------- відповідь пацієнту
_albums: dict[str, list[Message]] = {}


@router.message(InGroup())
async def staff_message(message: Message, session: AsyncSession) -> None:
    user = message.from_user
    content = message.text is not None or media.kind_of(message) is not None
    unsupported = any(getattr(message, kind, None) for kind in UNSUPPORTED)
    if user is None or not (content or unsupported) or (user.is_bot and user.id != ANONYMOUS):
        return
    dialog_id = await threads.by_thread(session, message.chat.id, message.message_thread_id)
    if dialog_id is None:
        return  # «Загальна» та інші теми — для самих працівників
    if (message.text or message.caption or "").lstrip().startswith(threads.NOTE_MARK) and not message.media_group_id:
        await threads.react(message, "✍")
        return
    staff = await get_staff_by_tg(session, user.id)
    if staff is None:
        why = ("вимкніть для себе «Анонімність» у правах адміністратора" if user.id == ANONYMOUS
               else "вас немає серед працівників Bright")
        await threads.say(message, f"❌ <b>Не надіслано:</b> {why}.")
        return
    if unsupported and not content:
        await threads.say(message, "❌ <b>Не надіслано:</b> пацієнту можна надіслати текст, фото, відео, документ або голосове.")
        return
    if not message.media_group_id:
        await answer(message.bot, dialog_id, staff.id, [message])
        return
    # Альбом розглядаємо цілим: крапка стоїть лише в підписі одного з фото, а нотаткою є всі
    key = f"{message.chat.id}:{message.media_group_id}"
    if key in _albums:
        _albums[key].append(message)
    else:
        _albums[key] = [message]
        threads.spawn(_answer_album(key, dialog_id, staff.id))


async def _answer_album(key: str, dialog_id: int, staff_id: int) -> None:
    await asyncio.sleep(ALBUM_WAIT)
    messages = sorted(_albums.pop(key), key=lambda m: m.message_id)
    if any((m.caption or "").lstrip().startswith(threads.NOTE_MARK) for m in messages):
        await threads.react(messages[0], "✍")
        return
    await answer(messages[0].bot, dialog_id, staff_id, messages)


def _problem(message: Message) -> str | None:
    if message.text is not None:
        if message.text.startswith("/"):
            return "повідомлення починається з «/», тобто схоже на команду"
        if len(message.text) > TEXT_LIMIT:
            return f"текст задовгий ({len(message.text)} символів, можна до {TEXT_LIMIT}). Поділіть його на частини"
    elif len(message.caption or "") > CAPTION_LIMIT:
        return f"підпис задовгий ({len(message.caption)} символів, можна до {CAPTION_LIMIT})"
    return None


async def answer(bot: Bot, dialog_id: int, staff_id: int, messages: list[Message], *, seen: int | None = None) -> bool:
    """Надсилає пацієнтові те, що написано в гілці. seen — кого працівник бачив відповідальним, коли забирав розмову."""
    first = messages[0]
    if problem := next((p for m in messages if (p := _problem(m))), None):
        await threads.say(first, f"❌ <b>Не надіслано:</b> {problem}.")
        return False
    held, queued = None, []
    async with session_scope() as session:
        dialog = await support.lock_dialog(session, dialog_id)
        staff = await session.get(Staff, staff_id)
        before = support.leader_id(dialog)
        if support.led_by_other(dialog, staff_id, seen):
            held = await session.get(Staff, before)
        else:
            last_seen = await threads.seen_before(session, dialog_id, first.message_id)
            for m in messages:
                # Той самий номер повідомлення вдруге — це повтор від Telegram: другої відповіді не буде
                message_id = await support.queue_reply(session, dialog, staff, m.text or m.caption or "", f"tg:{m.chat.id}:{m.message_id}",
                                                       media_type=media.kind_of(m), media_meta=media.describe(m),
                                                       thread_msg_id=m.message_id)
                if message_id is not None:
                    queued.append((message_id, m))
            if queued and before != staff_id:  # хто веде, напишемо в «Надіслано»: окремий рядок у гілці не потрібен
                icon, _, closed = threads.shown(dialog)
                dialog.thread_state = threads.state(icon, staff_id, closed)
    if held:
        a, label = ("force", "✋ Взяти собі й надіслати") if len(messages) == 1 else ("take", "✋ Взяти собі")
        kb = InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(
            text=label, callback_data=ThreadCb(a=a, d=dialog_id, s=held.id).pack())]])
        hint = "" if len(messages) == 1 else " Візьміть її собі й надішліть альбом ще раз."
        await threads.say(first, f"❌ <b>Не надіслано:</b> розмову веде {esc(held.signature)}.{hint}", kb, emoji="🤷")
        return False
    if not queued:
        return False
    errors = []
    for message_id, m in queued:
        async with session_scope() as session:
            result = await support.deliver_reply(session, bot, message_id, last_seen, await _sender(session, bot, dialog, m))
        if not result.ok:
            errors.append(result.error)
    if errors:
        part = f" ({len(errors)} з {len(queued)})" if len(queued) > 1 else ""
        await threads.say(first, f"❌ <b>Не доставлено{part}:</b> {esc(errors[0])}", emoji="👎")
    if len(errors) < len(queued):
        kb = InlineKeyboardMarkup(inline_keyboard=[[
            InlineKeyboardButton(text="↩️ Відкликати", callback_data=ThreadCb(a="undo", d=dialog_id, m=queued[0][0], x=queued[-1][0]).pack()),
            InlineKeyboardButton(text="✅ Закрити", callback_data=ThreadCb(a="close", d=dialog_id, s=staff_id, m=queued[-1][0]).pack())]])
        await threads.say(first, "✅ Надіслано" + (f" · веде {esc(staff.signature)}" if before != staff_id else ""), kb, emoji="👌")
    return not errors


def _signed(html: str) -> str:
    return f"{html}\n\n<i>{texts.SUPPORT_SIGNATURE}</i>".strip()


async def _sender(session: AsyncSession, bot: Bot, dialog: SupportDialog, m: Message) -> Any:
    """Як надіслати пацієнтові саме це повідомлення: з форматуванням, вкладенням і цитатою."""
    quoted = m.reply_to_message.message_id if m.reply_to_message else 0
    original = await session.scalar(select(SupportMessage.tg_message_id).where(
        SupportMessage.dialog_id == dialog.id, SupportMessage.thread_msg_id == quoted)) if quoted else None
    reply = {"reply_parameters": ReplyParameters(message_id=original, allow_sending_without_reply=True)} if original else {}
    patient = dialog.tg_user_id
    if m.text is not None:
        return lambda: bot.send_message(patient, _signed(m.html_text), **reply)
    caption = {}
    if media.kind_of(m) not in threads.NO_CAPTION and (m.caption or not m.media_group_id):  # в альбомі підпис потрібен лише раз
        caption = {"caption": _signed(m.html_text if m.caption else "")}
    return lambda: bot.copy_message(patient, m.chat.id, m.message_id, **caption, **reply)


@router.edited_message(InGroup())
async def staff_edit(message: Message, session: AsyncSession) -> None:
    """Виправлення в гілці змінює повідомлення і в пацієнта."""
    dialog_id = await threads.by_thread(session, message.chat.id, message.message_thread_id)
    row = await session.scalar(select(SupportMessage).where(
        SupportMessage.dialog_id == dialog_id, SupportMessage.direction == "out", SupportMessage.thread_msg_id == message.message_id,
        SupportMessage.delivery_status == "ok")) if dialog_id else None
    text = message.text or message.caption or ""
    if row is None or row.tg_message_id is None or text == row.text:
        return
    problem = _problem(message)
    if text.lstrip().startswith(threads.NOTE_MARK):
        problem = "пацієнт уже отримав це повідомлення, нотаткою воно не стане. Щоб прибрати його, натисніть «↩️ Відкликати»"
    if problem:
        await threads.say(message, f"❌ <b>У пацієнта без змін:</b> {problem}.")
        return
    dialog = await session.get(SupportDialog, dialog_id)
    try:
        if message.text is not None:
            await message.bot.edit_message_text(_signed(message.html_text), chat_id=dialog.tg_user_id, message_id=row.tg_message_id)
        else:
            await message.bot.edit_message_caption(chat_id=dialog.tg_user_id, message_id=row.tg_message_id,
                                                   caption=_signed(message.html_text if message.caption else ""))
    except TelegramAPIError as exc:
        if not (isinstance(exc, TelegramBadRequest) and "not modified" in exc.message):
            await threads.say(message, "❌ <b>У пацієнта без змін:</b> Telegram не дав виправити повідомлення.")
            return
    row.text = text
    await threads.react(message, "👌")


# ---------------------------------------------------------------- кнопки
async def _markup(cb: CallbackQuery, kb: InlineKeyboardMarkup | None) -> None:
    try:
        await cb.message.edit_reply_markup(reply_markup=kb)
    except TelegramAPIError:
        pass  # повідомлення вже має такі кнопки або застаре


@router.callback_query(InGroup(), ThreadCb.filter())
async def press(cb: CallbackQuery, callback_data: ThreadCb, session: AsyncSession) -> None:
    c = callback_data
    staff = await get_staff_by_tg(session, cb.from_user.id)
    if staff is None:
        await cb.answer("Доступно лише працівникам Bright", show_alert=True)
        return
    if c.a == "force":
        await _force(cb, c, session, staff)
        return
    dialog = await support.lock_dialog(session, c.d)
    if dialog is None:
        await cb.answer("Діалог не знайдено", show_alert=True)
        return
    if c.a == "undo":
        await _undo(cb, c, session, staff, dialog)
        return
    leader = support.leader_id(dialog)
    if c.a == "back":
        await cb.answer()
        await _markup(cb, threads.keyboard(dialog.id, leader, c.m))
        return
    if support.led_by_other(dialog, staff.id, c.s or None):
        # Кнопка застаріла: показуємо, хто веде тепер. Друге натискання вже свідоме
        colleague = await session.get(Staff, leader)
        await cb.answer(f"Розмову веде {colleague.signature}. Щоб забрати її, натисніть «✋ Взяти собі»"[:200], show_alert=True)
        await _markup(cb, threads.keyboard(dialog.id, leader, c.m, offer_take=True))
        return
    if c.a == "take":
        changed = await support.take(session, dialog, staff)
        await cb.answer("Розмова за вами" if changed else "Розмова вже ваша")
        await _markup(cb, threads.keyboard(dialog.id, staff.id, c.m))
    elif c.a == "close":
        if await support.wrote_after(session, dialog.id, c.m):
            await cb.answer("Є новіше повідомлення пацієнта. Закрити розмову можна кнопкою під ним", show_alert=True)
            return
        changed = await support.close(session, dialog, staff)
        await cb.answer("Розмову закрито" if changed else "Розмова вже закрита")
    elif c.a == "ho":
        await cb.answer()
        others = [s for s in await active_staff(session) if s.id != dialog.assignee_staff_id]
        rows = [[InlineKeyboardButton(text=f"👤 {s.signature}" + (" (черговий)" if s.is_duty else ""), callback_data=ThreadCb(
            a="to", d=dialog.id, s=leader or 0, m=c.m, x=s.id).pack())] for s in others]
        rows.append([InlineKeyboardButton(text="↩️ Назад", callback_data=ThreadCb(a="back", d=dialog.id, s=leader or 0, m=c.m).pack())])
        await _markup(cb, InlineKeyboardMarkup(inline_keyboard=rows))
    elif c.a == "to":
        target = await session.get(Staff, c.x)
        if target is None or not target.active:
            await cb.answer("Працівника не знайдено", show_alert=True)
            return
        await support.handover(session, cb.bot, dialog, staff, target)
        await cb.answer(f"Передано: {target.signature}"[:200])
        await _markup(cb, threads.keyboard(dialog.id, target.id, c.m))


async def _force(cb: CallbackQuery, c: ThreadCb, session: AsyncSession, staff: Staff) -> None:
    """«Взяти собі й надіслати» під відповіддю, яку бот притримав, бо розмову веде колега."""
    original = getattr(cb.message, "reply_to_message", None)
    if original is None or original.from_user is None:
        await cb.answer("Не бачу вашого повідомлення. Надішліть його ще раз", show_alert=True)
        return
    if original.from_user.id != cb.from_user.id:
        await cb.answer("Надіслати може лише автор повідомлення", show_alert=True)
        return
    async with session_scope() as own:
        dialog = await own.get(SupportDialog, c.d)
        now = await own.get(Staff, support.leader_id(dialog)) if support.led_by_other(dialog, staff.id, c.s) else None
    if now:
        await cb.answer(f"Тепер розмову веде {now.signature}"[:200], show_alert=True)
        kb = InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(
            text="✋ Взяти собі й надіслати", callback_data=ThreadCb(a="force", d=c.d, s=now.id).pack())]])
        await _markup(cb, kb)
        return
    await cb.answer()
    # Повідомлення у відповіді Telegram віддає без гілки, а вона потрібна для «Надіслано»
    original = original.model_copy(update={"message_thread_id": cb.message.message_thread_id, "reply_to_message": None}).as_(cb.bot)
    if await answer(cb.bot, c.d, staff.id, [original], seen=c.s):
        try:
            await cb.message.delete()
        except TelegramAPIError:
            await _markup(cb, None)


async def _undo(cb: CallbackQuery, c: ThreadCb, session: AsyncSession, staff: Staff, dialog: SupportDialog) -> None:
    rows = (await session.scalars(select(SupportMessage).where(
        SupportMessage.dialog_id == dialog.id, SupportMessage.direction == "out", SupportMessage.id.between(c.m, c.x),
        SupportMessage.delivery_status == "ok", SupportMessage.tg_message_id.is_not(None)))).all()
    if not rows:
        await cb.answer("Уже відкликано")
        await _markup(cb, None)
        return
    gone = []
    for m in rows:
        try:
            await cb.bot.delete_message(dialog.tg_user_id, m.tg_message_id)
            gone.append(m)
        except TelegramBadRequest as exc:
            if "not found" in exc.message:  # пацієнт уже видалив його сам
                gone.append(m)
        except TelegramAPIError:
            pass
    if gone:
        await support.withdraw(session, dialog, staff, gone)
    if len(gone) < len(rows):
        await cb.answer("Не вдалося: Telegram дозволяє видаляти лише протягом 48 годин", show_alert=True)
        return
    await cb.answer("Відкликано: у пацієнта повідомлення видалено")
    try:
        await cb.message.edit_text(f"↩️ Відкликано · {esc(staff.signature)}\nПацієнт міг устигнути прочитати.")
    except TelegramAPIError:
        pass


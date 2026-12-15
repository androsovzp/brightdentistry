"""Адмінка → «📝 Тексти бота»: зміна текстів без розробника. Доступ — головні адміністратори й ті,
кому головний увімкнув «Редагує тексти» (⚙️ Налаштування → Працівники).

Сценарій: розділ → текст → «✏️ Змінити» → бот надсилає поточний текст (його зручно скопіювати й виправити) →
новий текст одним повідомленням (форматування Telegram зберігається) → попередній перегляд → «✅ Зберегти».
"""
from __future__ import annotations

from aiogram import F, Router
from aiogram.exceptions import TelegramBadRequest
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup, Message
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import fmt_dt_short
from app.db.models import Staff
from app.services import texts_store as ts
from app.services.staff import active_staff
from app.services.support import esc
from app.tg.callbacks import TxCb
from app.tg.routers.admin.common import btn, nav
from app.tg.states import AdminSt
from app.tg.ui import show

router = Router(name="admin_texts")


def can_edit(staff: Staff) -> bool:
    return staff.is_head or staff.can_edit_texts


async def _guard(cb: CallbackQuery, staff: Staff) -> bool:
    if not can_edit(staff):
        await cb.answer("Редагування текстів вмикає головний адміністратор", show_alert=True)
        return False
    return True


@router.callback_query(TxCb.filter(F.a == "home"))
async def home(cb: CallbackQuery, staff: Staff, state: FSMContext) -> None:
    if not await _guard(cb, staff):
        return
    await cb.answer()
    await state.set_state(None)
    rows = []
    for g, title in ts.GROUPS.items():
        keys = ts.keys_in(g)
        changed = sum(ts.is_changed(k) for k in keys)
        rows.append([btn(f"{title}{f' · змінено {changed}' if changed else ''}", TxCb(a="grp", g=g))])
    text = ("📝 <b>Тексти бота</b>\n\nОберіть розділ і текст. Зміни діють одразу після збереження; "
            "стандартний текст завжди можна повернути.\n\n✏️ — текст уже змінено.")
    await show(cb, text, nav(*rows))


@router.callback_query(TxCb.filter(F.a == "grp"))
async def group(cb: CallbackQuery, callback_data: TxCb, staff: Staff, state: FSMContext) -> None:
    if not await _guard(cb, staff) or callback_data.g not in ts.GROUPS:
        return
    await cb.answer()
    await state.set_state(None)
    rows = [[btn(("✏️ " if ts.is_changed(k) else "") + ts.label(k), TxCb(a="key", k=k))] for k in ts.keys_in(callback_data.g)]
    rows.append([btn("↩️ До розділів", TxCb(a="home"))])
    await show(cb, f"📝 <b>{ts.GROUPS[callback_data.g]}</b>\n\nОберіть текст:", nav(*rows, back=None))


def _shown(key: str, value: str) -> str:
    """Як показати текст усередині службового повідомлення (HTML)."""
    return esc(value) if ts.is_plain(key) else value


async def render_key(event: CallbackQuery | Message, session: AsyncSession, key: str, note: str = "") -> None:
    row = await ts.info(session, key)
    who = ""
    if row is not None:
        author = next((s.signature for s in await active_staff(session) if s.tg_user_id == row.updated_by), None)
        who = f"Змінено: {fmt_dt_short(row.updated_at)}{', ' + esc(author) if author else ''}"
    status = who or "Стандартний текст"
    hints = []
    if key in ts.PLACEHOLDERS:
        hints.append("Підстановки: " + ", ".join(f"<code>{{{k}}}</code> — {v}" for k, v in ts.PLACEHOLDERS[key].items()))
    hints.append("Звичайний текст, без форматування." if ts.is_plain(key)
                 else "Можна жирний, курсив, посилання — звичайним форматуванням Telegram.")
    if ts.is_button(key):
        hints.append(f"Кнопка: до {ts.BUTTON_LIMIT} символів, один рядок.")
    text = ((f"{note}\n\n" if note else "") +
            f"📝 <b>{esc(ts.label(key))}</b>\n{ts.GROUPS[ts.group_of(key)]} · {status}\n" + "\n".join(f"<i>{h}</i>" for h in hints) +
            "\n\n<b>Зараз:</b>\n" + _shown(key, ts.current(key)))
    rows = [[btn("✏️ Змінити", TxCb(a="edit", k=key))]]
    if ts.is_changed(key):
        rows.append([btn("↩️ Повернути стандартний", TxCb(a="reset", k=key))])
    rows.append([btn("↩️ До розділу", TxCb(a="grp", g=ts.group_of(key)))])
    await show(event, text, nav(*rows, back=None))


def _key_ok(key: str) -> bool:
    return key in ts.DEFAULTS and key not in ts.NOT_EDITABLE


@router.callback_query(TxCb.filter(F.a == "key"))
async def key_screen(cb: CallbackQuery, callback_data: TxCb, session: AsyncSession, staff: Staff, state: FSMContext) -> None:
    if not await _guard(cb, staff) or not _key_ok(callback_data.k):
        return
    await cb.answer()
    await state.set_state(None)
    await render_key(cb, session, callback_data.k)


@router.callback_query(TxCb.filter(F.a == "edit"))
async def edit(cb: CallbackQuery, callback_data: TxCb, staff: Staff, state: FSMContext) -> None:
    key = callback_data.k
    if not await _guard(cb, staff) or not _key_ok(key):
        return
    await cb.answer()
    await state.set_state(AdminSt.text_edit)
    await state.set_data({"tx_key": key})
    await show(cb, f"✏️ <b>{esc(ts.label(key))}</b>\n\nНадішліть новий текст одним повідомленням. "
                   "Нижче — поточний текст: його можна скопіювати, виправити й надіслати.",
               nav([btn("✖️ Скасувати", TxCb(a="key", k=key))], back=None))
    try:  # поточний текст окремим повідомленням — щоб копіювався з форматуванням і з {підстановками}
        await cb.bot.send_message(cb.from_user.id, ts.current(key), parse_mode=None if ts.is_plain(key) else "HTML")
    except TelegramBadRequest:
        await cb.bot.send_message(cb.from_user.id, ts.current(key), parse_mode=None)


@router.message(AdminSt.text_edit, F.text)
async def got_text(message: Message, staff: Staff, state: FSMContext) -> None:
    data = await state.get_data()
    key = data.get("tx_key", "")
    if not can_edit(staff) or not _key_ok(key):
        await state.set_state(None)
        return
    value = (message.text if ts.is_plain(key) else message.html_text).strip()
    check = ts.validate(key, value)
    cancel = nav([btn("✖️ Скасувати", TxCb(a="key", k=key))], back=None)
    if check.error:
        await message.answer(f"⚠️ {esc(check.error)}\n\nНадішліть виправлений текст.", reply_markup=cancel)
        return
    sample = ts.render_sample(key, value)
    await message.answer("👀 <b>Так це побачить пацієнт</b>" +
                         (" (замість підстановок — приклад):" if key in ts.PLACEHOLDERS else ":"))
    try:
        if ts.is_button(key):
            await message.answer("Кнопка під повідомленням:", reply_markup=InlineKeyboardMarkup(
                inline_keyboard=[[InlineKeyboardButton(text=value, callback_data=TxCb(a="noop").pack())]]))
        else:
            await message.answer(sample, parse_mode=None if ts.is_plain(key) else "HTML")
    except TelegramBadRequest as exc:
        await message.answer(f"⚠️ Telegram не зміг показати цей текст ({esc(str(exc))[:200]}). "
                             "Надішліть інший варіант.", reply_markup=cancel)
        return
    await state.update_data(tx_draft=value)
    warn = f"\n\n⚠️ {esc(check.warning)}" if check.warning else ""
    await message.answer(f"Зберегти цей текст?{warn}", reply_markup=nav(
        [btn("✅ Зберегти", TxCb(a="save", k=key))],
        [btn("✏️ Інший варіант", TxCb(a="edit", k=key)), btn("✖️ Скасувати", TxCb(a="key", k=key))], back=None))


@router.message(AdminSt.text_edit)
async def got_not_text(message: Message) -> None:
    await message.answer("Надішліть, будь ласка, текст одним повідомленням.")


@router.callback_query(TxCb.filter(F.a == "save"))
async def save(cb: CallbackQuery, callback_data: TxCb, session: AsyncSession, staff: Staff, state: FSMContext) -> None:
    data = await state.get_data()
    key, draft = data.get("tx_key"), data.get("tx_draft")
    if not await _guard(cb, staff):
        return
    if key != callback_data.k or not draft or not _key_ok(key):
        await cb.answer("Чернетку не знайдено — почніть ще раз", show_alert=True)
        return
    check = ts.validate(key, draft)
    if check.error:
        await cb.answer(check.error, show_alert=True)
        return
    await ts.save(session, key, draft, staff.tg_user_id)
    await state.set_state(None)
    await state.set_data({})
    error = await _sync_bot_profile(cb, key)
    await cb.answer("Збережено")
    await render_key(cb, session, key, note=error or "✅ Збережено. Діє одразу.")


@router.callback_query(TxCb.filter(F.a.in_({"reset", "resetok"})))
async def reset(cb: CallbackQuery, callback_data: TxCb, session: AsyncSession, staff: Staff) -> None:
    key = callback_data.k
    if not await _guard(cb, staff) or not _key_ok(key):
        return
    await cb.answer()
    if callback_data.a == "reset":
        await show(cb, f"Повернути стандартний текст для «{esc(ts.label(key))}»?\n\n<b>Стандартний:</b>\n" +
                   _shown(key, ts.DEFAULTS[key]),
                   nav([btn("✅ Так, повернути", TxCb(a="resetok", k=key)), btn("✖️ Скасувати", TxCb(a="key", k=key))], back=None))
        return
    await ts.restore(session, key, staff.tg_user_id)
    error = await _sync_bot_profile(cb, key)
    await render_key(cb, session, key, note=error or "↩️ Повернуто стандартний текст.")


@router.callback_query(TxCb.filter(F.a == "noop"))
async def noop(cb: CallbackQuery) -> None:
    await cb.answer("Це лише попередній перегляд кнопки")


async def _sync_bot_profile(cb: CallbackQuery, key: str) -> str | None:
    """Опис бота живе в Telegram — оновлюємо його одразу. Повертає текст помилки або None."""
    from aiogram.exceptions import TelegramAPIError

    from app.tg import texts

    try:
        if key == "BOT_DESCRIPTION":
            await cb.bot.set_my_description(texts.BOT_DESCRIPTION)
        elif key == "BOT_SHORT_DESCRIPTION":
            await cb.bot.set_my_short_description(texts.BOT_SHORT_DESCRIPTION)
    except TelegramAPIError:
        return "⚠️ Текст збережено, але Telegram поки не прийняв новий опис бота. Він оновиться під час наступного запуску."
    return None

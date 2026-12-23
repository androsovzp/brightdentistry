from __future__ import annotations

import contextlib

from aiogram import Bot
from aiogram.exceptions import TelegramBadRequest
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, InlineKeyboardMarkup, Message
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Staff
from app.services import cabinet
from app.services.users import confirmed_patient_ids
from app.tg import keyboards, texts


async def show(event: Message | CallbackQuery, text: str, markup: InlineKeyboardMarkup | None = None) -> Message | None:
    """Для кнопки — редагуємо поточне повідомлення (чистий чат), інакше надсилаємо нове."""
    if isinstance(event, CallbackQuery):
        msg = event.message
        if isinstance(msg, Message) and msg.text is not None:
            try:
                await msg.edit_text(text, reply_markup=markup, disable_web_page_preview=True)
                return msg
            except TelegramBadRequest as exc:
                if "message is not modified" in str(exc):
                    return msg
        with contextlib.suppress(TelegramBadRequest):
            if isinstance(msg, Message):
                await msg.edit_reply_markup(reply_markup=None)
        return await event.bot.send_message(event.from_user.id, text, reply_markup=markup, disable_web_page_preview=True)
    return await event.answer(text, reply_markup=markup, disable_web_page_preview=True)


async def restore_reply_kb(bot: Bot, chat_id: int, state: FSMContext, text: str = "👌") -> None:
    """Прибирає клавіатуру передачі номера (після вибору, виходу з профілю, переходу в адмінку)."""
    data = await state.get_data()
    if data.get("phone_kb"):
        await state.update_data(phone_kb=False)
        await bot.send_message(chat_id, text, reply_markup=keyboards.reply_main())


async def send_main_menu(event: Message | CallbackQuery, session: AsyncSession, state: FSMContext,
                         staff: Staff | None, *, edit: bool = True) -> None:
    await state.set_state(None)
    data = await state.get_data()
    phone_kb = data.get("phone_kb")
    await state.set_data({})
    user_id = event.from_user.id
    linked = bool(await confirmed_patient_ids(session, user_id))
    markup = keyboards.main_menu(is_staff=staff is not None, linked=linked, cabinet=await cabinet.allowed(session, user_id))
    if phone_kb:
        await event.bot.send_message(user_id, texts.MENU_BUTTON, reply_markup=keyboards.reply_main())
        edit = False
    if isinstance(event, CallbackQuery) and edit:
        await show(event, texts.MENU_TITLE, markup)
    else:
        await event.bot.send_message(user_id, texts.MENU_TITLE, reply_markup=markup)

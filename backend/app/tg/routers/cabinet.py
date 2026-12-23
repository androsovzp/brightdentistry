"""Вхід в особистий кабінет: команда /cabinet і посилання ?start=cabinet, яке відкриває сторінка входу."""
from __future__ import annotations

from aiogram import F, Router
from aiogram.filters import Command
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup, Message
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.services import cabinet
from app.tg import keyboards, texts

router = Router(name="cabinet")
router.message.filter(F.chat.type == "private")


async def send_login(message: Message, session: AsyncSession) -> None:
    """Одноразове посилання для браузера. Усередині Telegram кабінет відкриває кнопка меню — там воно не потрібне."""
    tg_id = message.from_user.id
    if not await cabinet.allowed(session, tg_id):
        await message.answer(texts.CABINET_CLOSED, reply_markup=keyboards.back_to_menu())
        return
    link = cabinet.login_link(await cabinet.create_code(session, tg_id))
    if get_settings().cabinet_base.startswith("https://"):
        kb = InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(text=texts.BTN_CABINET, url=link)]])
        await message.answer(texts.CABINET_LOGIN, reply_markup=kb)
    else:  # http://localhost Telegram у кнопках не приймає
        await message.answer(f"{texts.CABINET_LOGIN}\n\n{link}", disable_web_page_preview=True)


@router.message(Command("cabinet"))
async def cabinet_cmd(message: Message, session: AsyncSession) -> None:
    await send_login(message, session)

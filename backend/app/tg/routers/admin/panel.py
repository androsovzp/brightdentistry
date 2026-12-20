"""«🖥 Панель на комп'ютері»: одноразова кнопка входу й код для іншого пристрою."""
from __future__ import annotations

from aiogram import F, Router
from aiogram.filters import Command
from aiogram.types import CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup, Message
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.models import Staff
from app.services import panel
from app.services.support import esc
from app.tg.callbacks import AdmCb

router = Router(name="admin_panel")

NO_ACCESS = "Цей акаунт Telegram не в списку працівників. Зверніться до головного адміністратора."
DISABLED = "Панель ще не підключено. Користуйтеся адмінкою в боті: /admin"


async def send_login(message: Message, session: AsyncSession, staff: Staff | None) -> None:
    if staff is None:
        await message.answer(NO_ACCESS)
        return
    base = get_settings().panel_base
    if not base:
        await message.answer(DISABLED)
        return
    code = await panel.create_code(session, staff)
    # Telegram приймає в кнопках лише справжні адреси; http://localhost — для локального запуску, там вхід за кодом
    https = base.startswith("https://")
    how = ("Натисніть кнопку — панель відкриється, і ви одразу ввійдете.\n\nПанель на іншому пристрої? Відкрийте там "
           f"{esc(base.removeprefix('https://'))} і введіть код:" if https else f"Відкрийте {esc(base)} і введіть код:")
    await message.answer(
        f"🖥 <b>Вхід у панель</b>\n\n{how}\n<code>{code[:4]}-{code[4:]}</code>\n\n"
        f"Діє {panel.CODE_TTL_MINUTES} хвилин і лише один раз. Нікому не передавайте код: з ним увійдуть під вашим іменем.",
        reply_markup=InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(text="🖥 Відкрити панель", url=panel.login_link(code))]])
        if https else None, disable_web_page_preview=True)


@router.message(Command("panel"))
async def panel_cmd(message: Message, session: AsyncSession, staff: Staff) -> None:
    await send_login(message, session, staff)


@router.callback_query(AdmCb.filter(F.s == "panel"))
async def panel_cb(cb: CallbackQuery, session: AsyncSession, staff: Staff) -> None:
    await cb.answer()
    await send_login(cb.message, session, staff)

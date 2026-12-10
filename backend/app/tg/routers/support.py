"""🩷 Відділ турботи Bright (бік пацієнта). Підключається ОСТАННІМ: будь-яке повідомлення поза сценаріями йде в діалог."""
from __future__ import annotations

from aiogram import F, Router
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, Message
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Staff, TgUser
from app.services import support
from app.tg import keyboards, texts
from app.tg.callbacks import MenuCb
from app.tg.ui import show

router = Router(name="support")
router.message.filter(F.chat.type == "private")

MEDIA_TYPES = ("photo", "document", "voice", "video", "video_note", "audio", "sticker")


@router.callback_query(MenuCb.filter(F.a == "care"))
async def care(cb: CallbackQuery, state: FSMContext) -> None:
    await cb.answer()
    await state.set_state(None)
    await show(cb, texts.CARE_INTRO, keyboards.care_menu())


@router.callback_query(MenuCb.filter(F.a == "support"))
async def intro(cb: CallbackQuery, state: FSMContext) -> None:
    await cb.answer()
    await state.set_state(None)
    await show(cb, texts.SUPPORT_INTRO, keyboards.back_to(MenuCb(a="care").pack()))


def _media_type(message: Message) -> str | None:
    for kind in MEDIA_TYPES:
        if getattr(message, kind, None):
            return kind
    return None


@router.message(F.text.startswith("/"))
async def unknown_command(message: Message) -> None:
    await message.answer("Невідома команда. Скористайтеся меню 👇", reply_markup=keyboards.reply_main())


@router.message()
async def patient_message(message: Message, session: AsyncSession, tg_user: TgUser | None, staff: Staff | None) -> None:
    if tg_user is None:
        return
    if staff is not None:
        await message.answer(texts.STAFF_FREE_TEXT_HINT)
        return
    media = _media_type(message)
    if media is None and not message.text:
        return  # контакт поза профілем, локація тощо
    text = message.text or message.caption or ""
    intake = await support.patient_message(session, message.bot, tg_user, text,
                                           tg_message_id=message.message_id, media_type=media)
    if intake.message_id is None:
        return
    reply = []
    if intake.new_episode:
        reply.append(texts.SUPPORT_RECEIVED)
    if intake.offhours_text:
        reply.append(intake.offhours_text)
    if reply:
        await message.answer("\n\n".join(reply))

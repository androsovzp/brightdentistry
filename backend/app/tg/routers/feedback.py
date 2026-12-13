"""💬 Загальний відгук: доступний будь-коли, не прив'язується до випадкового візиту."""
from __future__ import annotations

from aiogram import F, Router
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, Message
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import GeneralFeedback, Staff
from app.services.users import confirmed_patient_ids
from app.tg import keyboards, texts
from app.tg.callbacks import MenuCb
from app.tg.states import FeedbackSt
from app.tg.ui import send_main_menu, show

router = Router(name="feedback")


@router.callback_query(MenuCb.filter(F.a == "feedback"))
async def ask(cb: CallbackQuery, state: FSMContext) -> None:
    await cb.answer()
    await state.set_state(FeedbackSt.text)
    await show(cb, texts.FEEDBACK_PROMPT, keyboards.back_to(MenuCb(a="care").pack()))


@router.message(FeedbackSt.text, F.text, ~F.text.startswith("/"), F.text != texts.MENU_BUTTON)
async def save(message: Message, session: AsyncSession, state: FSMContext, staff: Staff | None) -> None:
    session.add(GeneralFeedback(
        tg_user_id=message.from_user.id,
        patient_ids=await confirmed_patient_ids(session, message.from_user.id),
        text=message.text[:4000],
    ))
    await message.answer(texts.FEEDBACK_THANKS)
    await send_main_menu(message, session, state, staff, edit=False)


@router.message(FeedbackSt.text)
async def not_text(message: Message) -> None:
    await message.answer("Будь ласка, напишіть відгук текстом 🩷", reply_markup=keyboards.back_to(MenuCb(a="care").pack()))

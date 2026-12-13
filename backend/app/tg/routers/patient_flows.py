"""Кнопки під нагадуванням і анкета після прийому (бік пацієнта)."""
from __future__ import annotations

import contextlib

from aiogram import F, Router
from aiogram.exceptions import TelegramBadRequest
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup, Message
from aiogram.utils.keyboard import InlineKeyboardBuilder
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc
from app.db.models import Staff, Survey
from app.services import reminders
from app.services.cliniccards import get_cc
from app.tg import texts
from app.tg.callbacks import MenuCb, RemCb, SurveyCb
from app.tg.states import SurveySt
from app.tg.ui import send_main_menu, show

router = Router(name="patient_flows")


# ---------------------------------------------------------------- нагадування
@router.callback_query(RemCb.filter(F.a == "menu"))
async def reminder_menu(cb: CallbackQuery, session: AsyncSession, state: FSMContext, staff: Staff | None) -> None:
    await cb.answer()
    if isinstance(cb.message, Message):
        with contextlib.suppress(TelegramBadRequest):
            await cb.message.edit_reply_markup(reply_markup=None)
    await send_main_menu(cb, session, state, staff, edit=False)


@router.callback_query(RemCb.filter())
async def reminder_press(cb: CallbackQuery, callback_data: RemCb, session: AsyncSession) -> None:
    res = await reminders.handle_press(session, cb.bot, get_cc(), callback_data.r, callback_data.a, cb.from_user.id)
    await cb.answer(res.toast or None)
    if res.text:
        await show(cb, res.text, res.markup)


# ---------------------------------------------------------------- анкета
def _back(sid: int, to: int) -> InlineKeyboardButton:
    return InlineKeyboardButton(text=texts.BTN_BACK, callback_data=SurveyCb(s=sid, a="back", v=to).pack())


def _scale(sid: int, kind: str, lo: int, hi: int) -> InlineKeyboardMarkup:
    kb = InlineKeyboardBuilder()
    values = list(range(lo, hi + 1))
    rows = [values] if len(values) <= 5 else [values[:6], values[6:]]
    for row in rows:
        kb.row(*[InlineKeyboardButton(text=str(v), callback_data=SurveyCb(s=sid, a=kind, v=v).pack()) for v in row])
    if kind == "n":
        kb.row(_back(sid, 2))
    return kb.as_markup()


def _skip(sid: int, step: int) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text=texts.BTN_SKIP, callback_data=SurveyCb(s=sid, a="skip", v=step).pack())],
        [_back(sid, 1 if step == 1 else 3)],
    ])


def _done_kb() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(text=texts.BTN_BACK_MENU, callback_data=MenuCb(a="home").pack())]])


async def _own_survey(session: AsyncSession, sid: int, user_id: int) -> Survey | None:
    survey = await session.get(Survey, sid)
    return survey if survey and survey.tg_user_id == user_id else None


async def _finish(event: CallbackQuery | Message, survey: Survey, state: FSMContext) -> None:
    survey.completed_at = survey.completed_at or now_utc()
    await state.set_state(None)
    await state.set_data({})
    await show(event, texts.SURVEY_THANKS, _done_kb())


@router.callback_query(SurveyCb.filter())
async def survey_press(cb: CallbackQuery, callback_data: SurveyCb, session: AsyncSession, state: FSMContext) -> None:
    survey = await _own_survey(session, callback_data.s, cb.from_user.id)
    if survey is None:
        await cb.answer("Анкета недоступна")
        return
    await cb.answer()
    if survey.completed_at:
        await show(cb, texts.SURVEY_ALREADY, _done_kb())
        return
    a, v = callback_data.a, callback_data.v
    if a == "start":
        if survey.csat is None:
            await show(cb, texts.SURVEY_Q1, _scale(survey.id, "c", 1, 5))
        else:
            await show(cb, texts.SURVEY_Q2, _scale(survey.id, "n", 0, 10))
    elif a == "back" and v == 1:
        await state.set_state(None)
        await show(cb, texts.SURVEY_Q1, _scale(survey.id, "c", 1, 5))
    elif a == "back" and v == 3:
        await state.set_state(None)
        await show(cb, texts.SURVEY_Q2, _scale(survey.id, "n", 0, 10))
    elif (a == "c" and 1 <= v <= 5) or (a == "back" and v == 2 and survey.csat is not None):
        if a == "c":
            survey.csat = v
        await state.set_state(SurveySt.csat_comment)
        await state.set_data({"survey_id": survey.id})
        await show(cb, f"Ваша оцінка: {survey.csat} ⭐\n\n{texts.SURVEY_Q1_COMMENT}", _skip(survey.id, 1))
    elif a == "skip" and v == 1:
        await state.set_state(None)
        await show(cb, texts.SURVEY_Q2, _scale(survey.id, "n", 0, 10))
    elif a == "n" and 0 <= v <= 10 and survey.csat is not None:
        survey.nps = v
        await state.set_state(SurveySt.nps_comment)
        await state.set_data({"survey_id": survey.id})
        await show(cb, f"Ваша оцінка: {v}\n\n{texts.SURVEY_Q2_COMMENT}", _skip(survey.id, 2))
    elif a == "skip" and v == 2 and survey.nps is not None:
        await _finish(cb, survey, state)


@router.message(SurveySt.csat_comment, F.text, ~F.text.startswith("/"), F.text != texts.MENU_BUTTON)
async def csat_comment(message: Message, session: AsyncSession, state: FSMContext) -> None:
    survey = await _own_survey(session, (await state.get_data()).get("survey_id", 0), message.from_user.id)
    if survey is None or survey.completed_at:
        await state.set_state(None)
        return
    survey.csat_comment = message.text[:2000]
    await state.set_state(None)
    await message.answer(texts.SURVEY_Q2, reply_markup=_scale(survey.id, "n", 0, 10))


@router.message(SurveySt.nps_comment, F.text, ~F.text.startswith("/"), F.text != texts.MENU_BUTTON)
async def nps_comment(message: Message, session: AsyncSession, state: FSMContext) -> None:
    survey = await _own_survey(session, (await state.get_data()).get("survey_id", 0), message.from_user.id)
    if survey is None or survey.completed_at:
        await state.set_state(None)
        return
    survey.nps_comment = message.text[:2000]
    await _finish(message, survey, state)

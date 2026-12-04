"""«Про клініку», «Наші лікарі», «Корисні відео» — доступні без прив'язки картки."""
from __future__ import annotations

from aiogram import F, Router
from aiogram.types import CallbackQuery, InlineKeyboardButton
from aiogram.utils.keyboard import InlineKeyboardBuilder
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.models import TgUser
from app.services import catalog, support
from app.services.support import esc
from app.tg import keyboards, texts
from app.tg.callbacks import DoctorCb, MenuCb
from app.tg.ui import show

router = Router(name="info")


@router.callback_query(MenuCb.filter(F.a == "about"))
async def about(cb: CallbackQuery) -> None:
    await cb.answer()
    c = catalog.clinic()
    directions = "\n".join(f"• {esc(d)}" for d in c["directions"])
    text = (
        f"🏥 <b>{esc(c['name'])}</b>\n\n"
        f"📍 {esc(c['city'])}, {esc(c['address'])}\n"
        f"📞 {esc(c['phone'])}\n\n"
        f"🕐 <b>Години роботи</b>\n{esc(c['hours_text'])}\n\n"
        f"🦷 <b>Напрями лікування</b>\n{directions}"
    )
    kb = InlineKeyboardBuilder()
    kb.row(InlineKeyboardButton(text="📍 Маршрут", url=c["route_url"]),
           InlineKeyboardButton(text="🌐 Сайт", url=get_settings().site_url))
    kb.row(InlineKeyboardButton(text=texts.BTN_DOCTORS, callback_data=DoctorCb(a="list").pack()),
           InlineKeyboardButton(text="📸 Instagram", url=c["instagram"]))
    kb.row(InlineKeyboardButton(text=texts.BTN_SUPPORT, callback_data=MenuCb(a="support").pack()))
    kb.row(InlineKeyboardButton(text=texts.BTN_BACK_MENU, callback_data=MenuCb(a="home").pack()))
    await show(cb, text, kb.as_markup())


@router.callback_query(MenuCb.filter(F.a == "doctors"))
@router.callback_query(DoctorCb.filter(F.a == "list"))
async def doctors_list(cb: CallbackQuery) -> None:
    await cb.answer()
    kb = InlineKeyboardBuilder()
    for d in catalog.doctors():
        icon = "💉" if d.group == "anesthesiologist" else "🦷"
        kb.row(InlineKeyboardButton(text=f"{icon} {d.name}", callback_data=DoctorCb(a="card", i=d.idx).pack()))
    kb.row(InlineKeyboardButton(text=texts.BTN_BACK_MENU, callback_data=MenuCb(a="home").pack()))
    await show(cb, texts.DOCTORS_TITLE + "\n\n🦷 — лікарі, 💉 — анестезіологи", kb.as_markup())


@router.callback_query(DoctorCb.filter(F.a == "card"))
async def doctor_card(cb: CallbackQuery, callback_data: DoctorCb) -> None:
    await cb.answer()
    docs = catalog.doctors()
    if not 0 <= callback_data.i < len(docs):
        return
    d = docs[callback_data.i]
    kb = InlineKeyboardBuilder()
    kb.row(InlineKeyboardButton(text=texts.DOCTOR_BOOK, callback_data=DoctorCb(a="book", i=d.idx).pack()))
    kb.row(InlineKeyboardButton(text="↩️ До списку лікарів", callback_data=DoctorCb(a="list").pack()))
    kb.row(InlineKeyboardButton(text=texts.BTN_BACK_MENU, callback_data=MenuCb(a="home").pack()))
    await show(cb, f"<b>{esc(d.name)}</b>\n{esc(d.specialty)}", kb.as_markup())


@router.callback_query(DoctorCb.filter(F.a == "book"))
async def doctor_book(cb: CallbackQuery, callback_data: DoctorCb, session: AsyncSession, tg_user: TgUser) -> None:
    """«Записатися до лікаря» — звернення до підтримки (запис організовує рецепція)."""
    docs = catalog.doctors()
    if not 0 <= callback_data.i < len(docs):
        await cb.answer()
        return
    d = docs[callback_data.i]
    text = f"🗓 Хочу записатися до лікаря: {d.name} ({d.specialty})"
    intake = await support.patient_message(session, cb.bot, tg_user, text, topic_hint=f"Запис до лікаря: {d.name}")
    await cb.answer("Запит передано рецепції" if intake.message_id else "Запит уже передано 🩷")
    reply = texts.DOCTOR_BOOK_SENT + (f"\n\n{intake.offhours_text}" if intake.offhours_text else "")
    await show(cb, reply, keyboards.back_to_menu())


@router.callback_query(MenuCb.filter(F.a == "videos"))
async def videos(cb: CallbackQuery) -> None:
    await cb.answer()
    await show(cb, texts.VIDEOS_SOON, keyboards.back_to_menu())

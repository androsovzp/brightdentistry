"""«Про клініку», «Наші лікарі», «Корисні відео» — доступні без прив'язки картки."""
from __future__ import annotations

from aiogram import F, Router
from aiogram.types import CallbackQuery, InlineKeyboardButton
from aiogram.utils.keyboard import InlineKeyboardBuilder

from app.config import get_settings
from app.services import catalog
from app.services.support import esc
from app.tg import keyboards, texts
from app.tg.callbacks import BookCb, DoctorCb, MenuCb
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
    kb.row(InlineKeyboardButton(text=texts.BTN_BOOK, callback_data=MenuCb(a="book").pack()))
    kb.row(InlineKeyboardButton(text="📍 Маршрут", url=c["route_url"]),
           InlineKeyboardButton(text="🌐 Сайт", url=get_settings().site_url))
    kb.row(InlineKeyboardButton(text=texts.BTN_DOCTORS, callback_data=DoctorCb(a="list").pack()),
           InlineKeyboardButton(text="📸 Instagram", url=c["instagram"]))
    kb.row(InlineKeyboardButton(text=texts.BTN_PRICES, url=get_settings().price_url),
           InlineKeyboardButton(text=texts.BTN_CARE, callback_data=MenuCb(a="care").pack()))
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
    docs = catalog.doctors()
    if not 0 <= callback_data.i < len(docs):  # кнопка зі старого повідомлення, каталог уже змінився
        await doctors_list(cb)
        return
    await cb.answer()
    d = docs[callback_data.i]
    kb = InlineKeyboardBuilder()
    if d.group != "anesthesiologist":
        kb.row(InlineKeyboardButton(text=texts.DOCTOR_BOOK, callback_data=BookCb(a="doc", i=d.idx).pack()))
    kb.row(InlineKeyboardButton(text="↩️ До списку лікарів", callback_data=DoctorCb(a="list").pack()))
    kb.row(InlineKeyboardButton(text=texts.BTN_BACK_MENU, callback_data=MenuCb(a="home").pack()))
    await show(cb, f"<b>{esc(d.name)}</b>\n{esc(d.specialty)}", kb.as_markup())




@router.callback_query(MenuCb.filter(F.a == "videos"))
async def videos(cb: CallbackQuery) -> None:
    await cb.answer()
    await show(cb, texts.VIDEOS_SOON, keyboards.back_to_menu())

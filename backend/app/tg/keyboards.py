from __future__ import annotations

from aiogram.types import (
    InlineKeyboardButton,
    InlineKeyboardMarkup,
    KeyboardButton,
    ReplyKeyboardMarkup,
    WebAppInfo,
)
from aiogram.utils.keyboard import InlineKeyboardBuilder

from app.config import get_settings
from app.tg import texts
from app.tg.callbacks import AdmCb, MenuCb


def reply_main() -> ReplyKeyboardMarkup:
    """Нижня постійна кнопка «🏠 Головне меню»."""
    return ReplyKeyboardMarkup(keyboard=[[KeyboardButton(text=texts.MENU_BUTTON)]], resize_keyboard=True, is_persistent=True)


def reply_share_phone() -> ReplyKeyboardMarkup:
    return ReplyKeyboardMarkup(
        keyboard=[[KeyboardButton(text=texts.BTN_SHARE_PHONE, request_contact=True)], [KeyboardButton(text=texts.MENU_BUTTON)]],
        resize_keyboard=True, one_time_keyboard=True,
    )


def main_menu(*, is_staff: bool, linked: bool, cabinet: bool = False) -> InlineKeyboardMarkup:
    s = get_settings()
    kb = InlineKeyboardBuilder()
    # ТЗ: перша велика кнопка на всю ширину — запис, одразу під нею — «Мої візити»
    kb.row(InlineKeyboardButton(text=texts.BTN_BOOK, callback_data=MenuCb(a="book").pack()))
    kb.row(InlineKeyboardButton(text=texts.BTN_VISITS, callback_data=MenuCb(a="visits").pack()))
    if cabinet and s.cabinet_base.startswith("https://"):  # відкривається просто в Telegram, вхід — за підписаними даними кнопки
        kb.row(InlineKeyboardButton(text=texts.BTN_CABINET, web_app=WebAppInfo(url=s.cabinet_base)))
    kb.row(InlineKeyboardButton(text=texts.BTN_CARE, callback_data=MenuCb(a="care").pack()))
    # «Мій профіль» прибрали з меню (рішення 11.12): підключення картки й налаштування — з «Мої візити»
    kb.row(
        InlineKeyboardButton(text=texts.BTN_DOCTORS, callback_data=MenuCb(a="doctors").pack()),
        InlineKeyboardButton(text=texts.BTN_PRICES, url=s.price_url),
    )
    kb.row(
        InlineKeyboardButton(text=texts.BTN_ABOUT, callback_data=MenuCb(a="about").pack()),
        InlineKeyboardButton(text=texts.BTN_SHOP, url=s.shop_url),
    )
    if s.videos_enabled:
        kb.row(InlineKeyboardButton(text=texts.BTN_VIDEOS, callback_data=MenuCb(a="videos").pack()))
    if is_staff:
        kb.row(InlineKeyboardButton(text=texts.BTN_ADMIN, callback_data=AdmCb(s="home").pack()))
    return kb.as_markup()


def care_menu() -> InlineKeyboardMarkup:
    kb = InlineKeyboardBuilder()
    kb.row(InlineKeyboardButton(text=texts.BTN_SUPPORT, callback_data=MenuCb(a="support").pack()))
    kb.row(InlineKeyboardButton(text=texts.BTN_FEEDBACK, callback_data=MenuCb(a="feedback").pack()))
    kb.row(InlineKeyboardButton(text=texts.BTN_BACK_MENU, callback_data=MenuCb(a="home").pack()))
    return kb.as_markup()


def back_to(callback_data: str) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text=texts.BTN_BACK, callback_data=callback_data)],
        [InlineKeyboardButton(text=texts.BTN_BACK_MENU, callback_data=MenuCb(a="home").pack())],
    ])


def back_to_menu() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(text=texts.BTN_BACK_MENU, callback_data=MenuCb(a="home").pack())]])


def single(text: str, callback_data: str) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(text=text, callback_data=callback_data)]])

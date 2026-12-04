from __future__ import annotations

from typing import Any

from aiogram.filters import Filter
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup

from app.tg import texts
from app.tg.callbacks import AdmCb, MenuCb


class IsStaff(Filter):
    async def __call__(self, event: Any, staff: Any = None) -> bool:
        return staff is not None


def nav(*rows: list[InlineKeyboardButton], back: str | None = "home") -> InlineKeyboardMarkup:
    kb = [list(r) for r in rows]
    tail = []
    if back:
        tail.append(InlineKeyboardButton(text="⚙️ Адмінка" if back == "home" else texts.BTN_BACK, callback_data=AdmCb(s=back).pack()))
    tail.append(InlineKeyboardButton(text="🏠 Меню", callback_data=MenuCb(a="home").pack()))
    kb.append(tail)
    return InlineKeyboardMarkup(inline_keyboard=kb)


def btn(text: str, cb: Any) -> InlineKeyboardButton:
    return InlineKeyboardButton(text=text, callback_data=cb.pack() if hasattr(cb, "pack") else cb)


def pager(make_cb, page: int, total: int, per_page: int) -> list[InlineKeyboardButton]:
    pages = max(1, -(-total // per_page))
    row = []
    if page > 0:
        row.append(btn("◀️", make_cb(page - 1)))
    if pages > 1:
        row.append(btn(f"{page + 1}/{pages}", make_cb(page)))
    if page + 1 < pages:
        row.append(btn("▶️", make_cb(page + 1)))
    return row

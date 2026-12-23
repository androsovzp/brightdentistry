"""📅 Мої візити: дата, час, лікар; статус запису й статус запиту — окремо.

Текст візиту (`cc_visits.title`) пацієнтові не показуємо: адміністратори пишуть там службові примітки.
"""
from __future__ import annotations

from aiogram import F, Router
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, InlineKeyboardButton
from aiogram.utils.keyboard import InlineKeyboardBuilder
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import fmt_date, fmt_dt_short, fmt_time
from app.db.models import SyncRun
from app.services import visits
from app.services.cliniccards.schemas import STATUS_LABELS
from app.services.support import esc
from app.services.users import confirmed_links
from app.tg import texts
from app.tg.callbacks import MenuCb
from app.tg.ui import restore_reply_kb, show

router = Router(name="visits")


@router.callback_query(MenuCb.filter(F.a == "visits"))
async def my_visits(cb: CallbackQuery, session: AsyncSession, state: FSMContext) -> None:
    await cb.answer()
    await restore_reply_kb(cb.bot, cb.from_user.id, state)  # «Назад» із підключення картки
    links = await confirmed_links(session, cb.from_user.id)
    kb = InlineKeyboardBuilder()
    if not links:
        kb.row(InlineKeyboardButton(text=texts.BTN_CONNECT, callback_data=MenuCb(a="profile").pack()))
        kb.row(InlineKeyboardButton(text=texts.BTN_BACK_MENU, callback_data=MenuCb(a="home").pack()))
        await show(cb, texts.VISITS_NOT_LINKED, kb.as_markup())
        return
    names = {link.patient_id: (p.short_name if p else None) for link, p in links}
    items = await visits.upcoming_for_patients(session, list(names))
    if not items:
        kb.row(InlineKeyboardButton(text=texts.BTN_BOOK, callback_data=MenuCb(a="book").pack()))
    kb.row(InlineKeyboardButton(text=texts.BTN_CARE, callback_data=MenuCb(a="care").pack()))
    kb.row(InlineKeyboardButton(text=texts.BTN_PROFILE, callback_data=MenuCb(a="profile").pack()))
    kb.row(InlineKeyboardButton(text=texts.BTN_BACK_MENU, callback_data=MenuCb(a="home").pack()))
    if not items:
        await show(cb, texts.VISITS_EMPTY, kb.as_markup())
        return
    blocks = []
    for v in items:
        who = f"👤 {esc(names.get(v.patient_id))}\n" if len(names) > 1 and names.get(v.patient_id) else ""
        block = (f"{who}📅 <b>{fmt_date(v.start_at)}</b>, {fmt_time(v.start_at)}\n"
                 f"👩‍⚕️ {esc(v.doctor_name) or '—'}\n"
                 f"Статус запису: {STATUS_LABELS.get(v.status, v.status)}")
        req = await visits.patient_request_state(session, v.visit_id)
        if req:
            block += f"\n{req}"
        blocks.append(block)
    last_ok = await session.scalar(select(func.max(SyncRun.finished_at)).where(SyncRun.ok.is_(True), SyncRun.kind != "check"))
    footer = f"\n\n<i>Дані станом на {fmt_dt_short(last_ok)}</i>" if last_ok else ""
    await show(cb, "📅 <b>Мої візити</b>\n\n" + "\n\n".join(blocks) + footer, kb.as_markup())



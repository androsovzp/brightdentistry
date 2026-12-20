from __future__ import annotations

from aiogram import F, Router
from aiogram.filters import Command
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, Message
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.models import LinkRequest, Staff
from app.services import reminders, support
from app.services.cliniccards import get_cc
from app.services.staff import duty_staff
from app.services.support import esc
from app.tg.callbacks import AdmCb, CallCb, LinkReqCb, RepCb, SyncCb, TxCb, VisitAdmCb
from app.tg.routers.admin.common import btn, nav
from app.tg.ui import restore_reply_kb, show

router = Router(name="admin_home")


async def render_home(event: Message | CallbackQuery, session: AsyncSession, staff: Staff) -> None:
    counts = await support.queue_counts(session, staff)
    calls = await reminders.count_open_calls(session)
    links = await session.scalar(select(func.count()).select_from(LinkRequest).where(LinkRequest.status == "open")) or 0
    duty = await duty_staff(session)
    mode = "🟢 підключено" if get_cc().mode == "live" else "🟡 демо"
    text = (
        f"⚙️ <b>Адмінка Bright</b>\n"
        f"Ви: {esc(staff.signature)}{' (головний адміністратор)' if staff.is_head else ''}\n"
        f"Черговий: {esc(duty.signature) if duty else 'не призначено (сповіщення всім)'}\n"
        f"ClinicCards: {mode}\n\n"
        f"💬 Нові: {counts['new']} · без відповідального: {counts['unassigned']} · мої: {counts['mine']}\n"
        f"📞 Черга дзвінків: {calls}\n🔗 Запити на прив'язку: {links}"
    )
    rows = [
        [btn(f"💬 Повідомлення ({counts['new']})", AdmCb(s="msgs"))],
        [btn("👥 Пацієнти", AdmCb(s="patients")), btn("🔔 Нагадування", VisitAdmCb(a="day", d=1))],
        [btn(f"📞 Черга дзвінків ({calls})", CallCb(a="list")), btn(f"🔗 Прив'язки ({links})", LinkReqCb(a="list"))],
        [btn("⭐ Відгуки й анкети", RepCb(a="home")), btn("🔄 Синхронізація", SyncCb(a="home"))],
        [btn("📈 Джерела трафіку", AdmCb(s="traffic"))],
    ]
    if get_settings().panel_base:
        rows.insert(0, [btn("🖥 Панель на комп'ютері", AdmCb(s="panel"))])
    if staff.is_head:
        rows.append([btn("📊 Статистика підтримки", AdmCb(s="stats"))])
        rows.append([btn("⚙️ Налаштування", AdmCb(s="settings")), btn("📝 Тексти бота", TxCb(a="home"))])
    elif staff.can_edit_texts:
        rows.append([btn("📝 Тексти бота", TxCb(a="home"))])
    await show(event, text, nav(*rows, back=None))


@router.message(Command("admin"))
async def admin_cmd(message: Message, session: AsyncSession, state: FSMContext, staff: Staff) -> None:
    await state.set_state(None)
    await restore_reply_kb(message.bot, message.chat.id, state)
    await render_home(message, session, staff)


@router.callback_query(AdmCb.filter(F.s == "home"))
async def admin_home(cb: CallbackQuery, session: AsyncSession, state: FSMContext, staff: Staff) -> None:
    await cb.answer()
    await state.set_state(None)
    await restore_reply_kb(cb.bot, cb.from_user.id, state)
    await render_home(cb, session, staff)



"""Адмінка → «📈 Джерела трафіку»: звіт, мічені посилання, нове посилання, ручне уточнення джерела з діалогу."""
from __future__ import annotations

from aiogram import F, Router
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, Message
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Staff, SupportDialog, TgUser, TrafficSource
from app.services import traffic
from app.services.support import esc
from app.tg.callbacks import AdmCb, DlgCb, TrCb
from app.tg.routers.admin.common import btn, nav
from app.tg.states import AdminSt
from app.tg.ui import show

router = Router(name="admin_traffic")
PERIODS = (7, 30, 90, 0)


@router.callback_query(AdmCb.filter(F.s == "traffic"))
@router.callback_query(TrCb.filter(F.a == "home"))
async def home(cb: CallbackQuery, session: AsyncSession, staff: Staff, state: FSMContext,
               callback_data: TrCb | AdmCb | None = None) -> None:
    await cb.answer()
    await state.set_state(None)
    days = callback_data.p if isinstance(callback_data, TrCb) else 30
    rep = await traffic.report(session, days)
    periods = [btn(("✔️ " if p == days else "") + (f"{p} дн." if p else "Усі"), TrCb(a="home", p=p)) for p in PERIODS]
    rows = [periods, [btn("🔗 Мічені посилання", TrCb(a="links", p=days))]]
    if staff.is_head:
        rows.append([btn("➕ Нове посилання", TrCb(a="new", p=days))])
    await show(cb, traffic.render_report(rep, days), nav(*rows))


@router.callback_query(TrCb.filter(F.a == "links"))
async def links(cb: CallbackQuery, callback_data: TrCb, session: AsyncSession) -> None:
    await cb.answer()
    me = await cb.bot.me()
    sources = list(await session.scalars(select(TrafficSource).where(TrafficSource.active.is_(True))
                                         .order_by(TrafficSource.category, TrafficSource.id)))
    lines = ["🔗 <b>Мічені посилання на бота</b>",
             "Кожне посилання записує, звідки людина відкрила бота. Торкніться посилання, щоб скопіювати.", ""]
    for cat, title in traffic.CATEGORIES.items():
        items = [s for s in sources if s.category == cat]
        if not items:
            continue
        lines.append(f"<b>{title}</b>")
        lines += [f"• {esc(s.label)}\n<code>{traffic.link(me.username, s.code)}</code>" for s in items]
        lines.append("")
    lines.append("«Лише спосіб входу» (напр., QR у клініці) не змінює вже відоме джерело залучення.")
    await show(cb, "\n".join(lines), nav([btn("↩️ До звіту", TrCb(a="home", p=callback_data.p))], back=None))


@router.callback_query(TrCb.filter(F.a == "new"))
async def new_pick_category(cb: CallbackQuery, callback_data: TrCb, staff: Staff) -> None:
    if not staff.is_head:
        await cb.answer("Доступно головному адміністратору", show_alert=True)
        return
    await cb.answer()
    rows = [[btn(title, TrCb(a="cat", c=cat, p=callback_data.p))] for cat, title in traffic.CATEGORIES.items()]
    rows.append([btn("↩️ До звіту", TrCb(a="home", p=callback_data.p))])
    await show(cb, "➕ <b>Нове мічене посилання</b>\n\nОберіть категорію джерела:", nav(*rows, back=None))


@router.callback_query(TrCb.filter(F.a == "cat"))
async def new_ask_label(cb: CallbackQuery, callback_data: TrCb, staff: Staff, state: FSMContext) -> None:
    if not staff.is_head or callback_data.c not in traffic.CATEGORIES:
        await cb.answer()
        return
    await cb.answer()
    await state.set_state(AdminSt.source_label)
    await state.update_data(category=callback_data.c)
    hint = ("Для реклами вкажіть платформу й кампанію, напр.: <i>Meta — Відбілювання, грудень</i>"
            if callback_data.c == "paid" else "Напр.: <i>Instagram — сторіс</i> або <i>Партнер: фітнес-клуб X</i>")
    await show(cb, f"{traffic.CATEGORIES[callback_data.c]}\n\nНапишіть назву джерела (до 96 символів).\n{hint}",
               nav([btn("✖️ Скасувати", TrCb(a="home", p=callback_data.p))], back=None))


@router.message(AdminSt.source_label, F.text)
async def new_save(message: Message, session: AsyncSession, staff: Staff, state: FSMContext) -> None:
    data = await state.get_data()
    category = data.get("category", "")
    label = message.text.strip()
    if not staff.is_head or category not in traffic.CATEGORIES or not label:
        await state.set_state(None)
        return
    src = await traffic.create_source(session, category, label, staff.tg_user_id)
    await state.set_state(None)
    me = await message.bot.me()
    await message.answer(
        f"✅ Посилання створено\n\n{traffic.CATEGORIES[category]} · {esc(src.label)}\n"
        f"<code>{traffic.link(me.username, src.code)}</code>",
        reply_markup=nav([btn("🔗 Усі посилання", TrCb(a="links"))], [btn("📈 Звіт", TrCb(a="home"))], back=None))


# ---------------------------------------------------------------- ручне уточнення з діалогу
@router.callback_query(TrCb.filter(F.a == "pick"))
async def pick(cb: CallbackQuery, callback_data: TrCb, session: AsyncSession) -> None:
    await cb.answer()
    dialog = await session.get(SupportDialog, callback_data.d)
    if dialog is None:
        return
    user = await session.get(TgUser, dialog.tg_user_id)
    current = await traffic.source_label(session, user)
    sources = list(await session.scalars(select(TrafficSource).where(
        TrafficSource.active.is_(True), TrafficSource.category.in_(traffic.ATTRIBUTING))))
    order = {c: n for n, c in enumerate(("recommendation", "doctor", "partner", "paid", "organic"))}
    sources.sort(key=lambda s: (order.get(s.category, 9), s.id))
    rows = [[btn(f"{traffic.CATEGORIES[s.category].split(' ', 1)[0]} {s.label}", TrCb(a="set", d=dialog.id, i=s.id))]
            for s in sources]
    rows.append([btn("↩️ До діалогу", DlgCb(a="open", d=dialog.id))])
    await show(cb, f"🧭 <b>Звідки прийшов пацієнт?</b>\n\nЗараз: {esc(current)}\n\n"
                   "Оберіть, якщо це з'ясувалося під час спілкування. Ручний вибір має пріоритет над міткою посилання.",
               nav(*rows, back=None))


@router.callback_query(TrCb.filter(F.a == "set"))
async def set_source(cb: CallbackQuery, callback_data: TrCb, session: AsyncSession, staff: Staff) -> None:
    dialog = await session.get(SupportDialog, callback_data.d)
    src = await session.get(TrafficSource, callback_data.i)
    user = await session.get(TgUser, dialog.tg_user_id) if dialog else None
    if dialog is None or src is None or user is None or src.category not in traffic.ATTRIBUTING:
        await cb.answer()
        return
    await traffic.set_manual(session, user, src, staff.tg_user_id)
    await cb.answer("Джерело збережено")
    from app.tg.routers.admin.messages import render_dialog

    await render_dialog(cb, session, dialog, staff, note=f"🧭 Джерело: {esc(await traffic.source_label(session, user))}")

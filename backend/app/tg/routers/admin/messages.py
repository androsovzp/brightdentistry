"""«Адмінка → Повідомлення»: черги, діалог, відповідь, передача, закриття, статистика."""
from __future__ import annotations

import statistics

from aiogram import F, Router
from aiogram.exceptions import TelegramAPIError
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, Message
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import fmt_dt_short
from app.db.models import PatientLink, Staff, SupportDialog, SupportMessage, TgUser
from app.services import support, traffic
from app.services.notify import describe_error
from app.services.staff import active_staff, duty_staff
from app.services.support import QUEUES, esc
from app.services.users import patient_label_for_user
from app.tg.callbacks import AdmCb, DlgCb, PatCb, QueueCb, TrCb
from app.tg.routers.admin.common import btn, nav, pager
from app.tg.states import AdminSt
from app.tg.ui import show

router = Router(name="admin_messages")

STATUS = {"new": "🆕 Нове", "in_work": "🛠 У роботі", "closed": "✅ Закрите"}


@router.callback_query(AdmCb.filter(F.s == "msgs"))
async def overview(cb: CallbackQuery, session: AsyncSession, staff: Staff, state: FSMContext) -> None:
    await cb.answer()
    await state.set_state(None)
    counts = await support.queue_counts(session, staff)
    duty = await duty_staff(session)
    rows = [[btn(f"{label} ({counts[q]})", QueueCb(q=q))] for q, label in QUEUES.items()]
    rows.append([btn("✍️ Написати першим", PatCb(a="search"))])
    text = (f"💬 <b>Повідомлення</b>\nЧерговий: {esc(duty.signature) if duty else 'не призначено'}\n\n"
            "Діалоги з позначкою ⏳ очікують відповіді.")
    await show(cb, text, nav(*rows))


@router.callback_query(QueueCb.filter())
async def queue(cb: CallbackQuery, callback_data: QueueCb, session: AsyncSession, staff: Staff) -> None:
    await cb.answer()
    q = callback_data.q if callback_data.q in QUEUES else "new"
    st = callback_data.st if staff.is_head else 0
    items, total = await support.list_queue(session, q, staff, callback_data.p, st)
    staff_by_id = {s.id: s for s in await active_staff(session)}
    rows = []
    for dialog, user in items:
        name = user.display_name if user else f"ID {dialog.tg_user_id}"
        mark = "⏳ " if dialog.awaiting_reply else ""
        rows.append([btn(f"{mark}{name} — {support.preview(dialog.topic, 32)}", DlgCb(a="open", d=dialog.id))])
    page_row = pager(lambda p: QueueCb(q=q, p=p, st=st), callback_data.p, total, support.PAGE)
    if page_row:
        rows.append(page_row)
    if staff.is_head and q != "mine":
        filt = [btn(("✔️ " if st == 0 else "") + "Усі", QueueCb(q=q))]
        filt += [btn(("✔️ " if st == s.id else "") + s.signature, QueueCb(q=q, st=s.id)) for s in staff_by_id.values()]
        rows.extend([filt[i:i + 2] for i in range(0, len(filt), 2)])
    who = f" · {esc(staff_by_id[st].signature)}" if st in staff_by_id else ""
    text = f"{QUEUES[q]}{who}: {total}" + ("" if items else "\n\nТут поки порожньо 🌿")
    await show(cb, text, nav(*rows, back="msgs"))


def _history_line(m: SupportMessage, author: Staff | None) -> str:
    when = fmt_dt_short(m.created_at)
    body = esc(support.preview(m.text, 300)) if m.text else ""
    if m.media_type:
        body = f"📎 {m.media_type}" + (f" · {body}" if body else "")
    if m.direction == "in":
        return f"🧑 <b>{when} Пацієнт:</b> {body}"
    who = esc(author.signature) if author else "Система"
    line = f"🩷 <b>{when} {who}:</b> {body}"
    if m.delivery_status == "failed":
        line += f"\n   ⚠️ Не доставлено: {esc(m.delivery_error)}"
    return line


async def render_dialog(event: CallbackQuery | Message, session: AsyncSession, dialog: SupportDialog, staff: Staff,
                        note: str = "") -> None:
    user = await session.get(TgUser, dialog.tg_user_id)
    label = await patient_label_for_user(session, user) if user else f"ID {dialog.tg_user_id}"
    assignee = await session.get(Staff, dialog.assignee_staff_id) if dialog.assignee_staff_id else None
    hist = await support.history(session, dialog.id)
    lines = [_history_line(m, a) for m, a in hist]
    history = "\n".join(lines) or "—"
    if len(history) > 2800:
        history = "…\n" + history[-2800:]
    username = f" (@{esc(user.username)})" if user and user.username else ""
    blocked = "\n⛔️ Пацієнт заблокував бота — повідомлення не доставляться" if user and user.blocked_at else ""
    text = (
        (f"{note}\n\n" if note else "") +
        f"💬 <b>Діалог #{dialog.id}</b>\n👤 {esc(label)}{username}{blocked}\n"
        f"Статус: {STATUS.get(dialog.status, dialog.status)}{' · ⏳ Очікує відповіді' if dialog.awaiting_reply else ''}\n"
        f"Відповідальний: {esc(assignee.signature) if assignee else 'немає'}\n"
        f"Тема: {esc(dialog.topic) or '—'}\n"
        f"Джерело: {esc(await traffic.source_label(session, user))}\n\n<b>Історія</b>\n{history}"
    )
    rows = []
    first = []
    if dialog.assignee_staff_id != staff.id or dialog.status == "closed":
        first.append(btn("✋ Взяти", DlgCb(a="take", d=dialog.id)))
    first.append(btn("✍️ Відповісти", DlgCb(a="reply", d=dialog.id)))
    rows.append(first)
    second = [btn("🔁 Передати", DlgCb(a="ho", d=dialog.id))]
    if dialog.status != "closed":
        second.append(btn("✅ Закрити", DlgCb(a="close", d=dialog.id)))
    rows.append(second)
    if any(m.media_type for m, _ in hist):
        rows.append([btn("📎 Показати вкладення", DlgCb(a="media", d=dialog.id))])
    pid = await session.scalar(select(PatientLink.patient_id).where(
        PatientLink.tg_user_id == dialog.tg_user_id, PatientLink.status == "confirmed").limit(1))
    if pid:
        rows.append([btn("👤 Картка пацієнта", PatCb(a="card", p=pid))])
    rows.append([btn("🧭 Уточнити джерело", TrCb(a="pick", d=dialog.id))])
    await show(event, text, nav(*rows, back="msgs"))


async def _dialog(session: AsyncSession, cb: CallbackQuery, dialog_id: int) -> SupportDialog | None:
    dialog = await session.get(SupportDialog, dialog_id)
    if dialog is None:
        await cb.answer("Діалог не знайдено", show_alert=True)
    return dialog


@router.callback_query(DlgCb.filter(F.a == "open"))
async def open_dialog(cb: CallbackQuery, callback_data: DlgCb, session: AsyncSession, staff: Staff, state: FSMContext) -> None:
    dialog = await _dialog(session, cb, callback_data.d)
    if dialog:
        await cb.answer()
        await state.set_state(None)
        await render_dialog(cb, session, dialog, staff)


@router.callback_query(DlgCb.filter(F.a == "take"))
async def take(cb: CallbackQuery, callback_data: DlgCb, session: AsyncSession, staff: Staff) -> None:
    dialog = await _dialog(session, cb, callback_data.d)
    if dialog:
        changed = await support.take(session, dialog, staff)
        await cb.answer("Діалог у роботі за вами" if changed else "Діалог уже ваш")
        await render_dialog(cb, session, dialog, staff)


@router.callback_query(DlgCb.filter(F.a == "reply"))
async def reply_start(cb: CallbackQuery, callback_data: DlgCb, session: AsyncSession, state: FSMContext) -> None:
    dialog = await _dialog(session, cb, callback_data.d)
    if not dialog:
        return
    await cb.answer()
    await state.set_state(AdminSt.reply_text)
    await state.set_data({"dialog_id": dialog.id})
    await show(cb, "✍️ Напишіть відповідь пацієнту одним повідомленням.\nПеред надсиланням покажу, як її побачить пацієнт.",
               nav([btn("✖️ Скасувати", DlgCb(a="open", d=dialog.id))], back="msgs"))


@router.message(AdminSt.reply_text, F.text, ~F.text.startswith("/"))
async def reply_draft(message: Message, state: FSMContext) -> None:
    data = await state.get_data()
    await state.set_state(AdminSt.reply_confirm)
    await state.update_data(draft=message.text[:3500])
    d = data["dialog_id"]
    await message.answer(
        "👀 <b>Пацієнт побачить:</b>\n\n" + support.format_reply(message.text[:3500]),
        reply_markup=nav([btn("📤 Надіслати", DlgCb(a="send", d=d))],
                         [btn("✏️ Змінити", DlgCb(a="reply", d=d)), btn("✖️ Скасувати", DlgCb(a="open", d=d))], back="msgs"))


@router.callback_query(DlgCb.filter(F.a == "send"))
async def reply_send(cb: CallbackQuery, callback_data: DlgCb, session: AsyncSession, state: FSMContext, staff: Staff) -> None:
    data = await state.get_data()
    draft = data.get("draft")
    if not draft or data.get("dialog_id") != callback_data.d:
        await cb.answer("Цю відповідь уже надіслано або скасовано", show_alert=True)
        return
    dialog = await _dialog(session, cb, callback_data.d)
    if not dialog:
        return
    await state.set_state(None)
    await state.set_data({})
    result = await support.reply(session, cb.bot, dialog, staff, draft)
    if result.ok:
        await cb.answer("Надіслано ✅")
        await render_dialog(cb, session, dialog, staff, note="✅ Відповідь надіслано.")
    else:
        await cb.answer("Не вдалося доставити", show_alert=True)
        await render_dialog(cb, session, dialog, staff, note=f"❌ <b>Не вдалося доставити:</b> {esc(result.error)}")


@router.callback_query(DlgCb.filter(F.a == "ho"))
async def handover_pick(cb: CallbackQuery, callback_data: DlgCb, session: AsyncSession) -> None:
    dialog = await _dialog(session, cb, callback_data.d)
    if not dialog:
        return
    await cb.answer()
    assignee = await session.get(Staff, dialog.assignee_staff_id) if dialog.assignee_staff_id else None
    rows = [[btn(f"👤 {s.signature}" + (" (черговий)" if s.is_duty else ""), DlgCb(a="to", d=dialog.id, x=s.id))]
            for s in await active_staff(session) if s.id != dialog.assignee_staff_id]
    rows.append([btn("↩️ До діалогу", DlgCb(a="open", d=dialog.id))])
    await show(cb, f"Зараз відповідальний: <b>{esc(assignee.signature) if assignee else 'немає'}</b>\n\n"
                   "🔁 Кому передати діалог? Працівник отримає сповіщення.", nav(*rows, back="msgs"))


@router.callback_query(DlgCb.filter(F.a == "to"))
async def handover_to(cb: CallbackQuery, callback_data: DlgCb, session: AsyncSession, staff: Staff) -> None:
    dialog = await _dialog(session, cb, callback_data.d)
    target = await session.get(Staff, callback_data.x)
    if not dialog:
        return
    if target is None or not target.active:
        await cb.answer("Працівника не знайдено", show_alert=True)
        return
    changed = await support.handover(session, cb.bot, dialog, staff, target)
    await cb.answer(f"Передано: {target.signature}" if changed else "Діалог уже в цього працівника")
    await render_dialog(cb, session, dialog, staff)


@router.callback_query(DlgCb.filter(F.a == "close"))
async def close(cb: CallbackQuery, callback_data: DlgCb, session: AsyncSession, staff: Staff) -> None:
    dialog = await _dialog(session, cb, callback_data.d)
    if dialog:
        changed = await support.close(session, dialog, staff)
        await cb.answer("Діалог закрито" if changed else "Діалог уже закритий")
        await render_dialog(cb, session, dialog, staff)


@router.callback_query(DlgCb.filter(F.a == "media"))
async def media(cb: CallbackQuery, callback_data: DlgCb, session: AsyncSession) -> None:
    dialog = await _dialog(session, cb, callback_data.d)
    if not dialog:
        return
    await cb.answer()
    rows = (await session.scalars(select(SupportMessage).where(
        SupportMessage.dialog_id == dialog.id, SupportMessage.direction == "in", SupportMessage.media_type.is_not(None),
        SupportMessage.tg_message_id.is_not(None)).order_by(SupportMessage.id.desc()).limit(5))).all()
    for m in reversed(rows):
        try:
            await cb.bot.copy_message(cb.from_user.id, from_chat_id=dialog.tg_user_id, message_id=m.tg_message_id)
        except TelegramAPIError as exc:
            await cb.bot.send_message(cb.from_user.id, f"Вкладення недоступне: {esc(describe_error(exc))}")
    await cb.bot.send_message(cb.from_user.id, "☝️ Вкладення пацієнта", reply_markup=nav([btn("↩️ До діалогу", DlgCb(a="open", d=dialog.id))], back="msgs"))


def _fmt_secs(values: list[int]) -> str:
    if not values:
        return "—"
    med = statistics.median(values)
    return f"{med / 60:.0f} хв (медіана, {len(values)} відп.)"


@router.callback_query(AdmCb.filter(F.s == "stats"))
async def stats(cb: CallbackQuery, session: AsyncSession, staff: Staff) -> None:
    await cb.answer()
    if not staff.is_head:
        return
    st = await support.stats(session, 7)
    per = "\n".join(f"• {esc(name)}: {_fmt_secs(v)}" for name, v in st["per_staff"].items()) or "—"
    text = (f"📊 <b>Підтримка за 7 днів</b>\n\nЗвернень (відкрито/повернуто): {st['dialogs']}\n"
            f"Час першої відповіді: {_fmt_secs(st['first_response'])}\n{per}\n\n"
            f"Передач діалогів: {st['handovers']}\nПомилок доставки: {st['delivery_failed']}")
    await show(cb, text, nav())

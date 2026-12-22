"""«Адмінка → Повідомлення»: черги, діалог, відповідь, передача, закриття, статистика."""
from __future__ import annotations

import statistics

from aiogram import F, Router
from aiogram.exceptions import TelegramAPIError
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, InlineKeyboardButton, Message
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import fmt_dt_short
from app.db.models import PatientLink, Staff, SupportDialog, SupportMessage, TgUser
from app.services import support, threads, traffic
from app.services.notify import describe_error
from app.services.staff import active_staff, duty_staff
from app.services.support import QUEUES, esc
from app.services.users import patient_label_for_user
from app.tg.callbacks import AdmCb, DlgActCb, DlgCb, PatCb, QueueCb, TrCb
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
    elif m.delivery_status == "deleted":
        line += "\n   ↩️ Відкликано: пацієнт цього не бачить"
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
    last_in = max((m.id for m, _ in hist if m.direction == "in"), default=0) or await support.last_in_id(session, dialog.id)

    leader = support.leader_id(dialog)

    def act(a: str) -> DlgActCb:
        return DlgActCb(a=a, d=dialog.id, s=leader or 0, m=last_in)

    rows = []
    if url := threads.dialog_link(dialog):
        rows.append([InlineKeyboardButton(text="💬 Гілка в групі", url=url)])
    first = []
    if leader != staff.id:
        first.append(btn("✋ Взяти собі" if leader else "✋ Взяти", act("take")))
    if leader in (None, staff.id):  # у розмові колеги відповідає лише він
        first.append(btn("✍️ Відповісти", act("reply")))
    rows.append(first)
    second = [btn("🔁 Передати", act("ho"))]
    if dialog.status != "closed":
        second.append(btn("✅ Закрити", act("close")))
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


async def _leader_name(session: AsyncSession, dialog: SupportDialog) -> str | None:
    leader = await session.get(Staff, support.leader_id(dialog)) if support.leader_id(dialog) else None
    return leader.signature if leader else None


async def _acting(session: AsyncSession, cb: CallbackQuery, act: DlgActCb, staff: Staff) -> SupportDialog | None:
    """Діалог під блокуванням. None — поки екран був відкритий, розмову взяв колега: показуємо, як є тепер."""
    dialog = await support.lock_dialog(session, act.d)
    if dialog is None:
        await cb.answer("Діалог не знайдено", show_alert=True)
        return None
    if not support.led_by_other(dialog, staff.id, act.s or None):
        return dialog
    await cb.answer(f"Розмову вже веде {await _leader_name(session, dialog) or 'колега'}"[:200], show_alert=True)
    await render_dialog(cb, session, dialog, staff)
    return None


async def _led_by_colleague(session: AsyncSession, dialog: SupportDialog, staff: Staff) -> str | None:
    """Ім'я колеги, який веде розмову, або None, якщо відповідати можна."""
    if not support.led_by_other(dialog, staff.id):
        return None
    return await _leader_name(session, dialog) or "колега"


@router.callback_query(DlgCb.filter(F.a.in_({"take", "reply", "ho", "to", "close"})))
async def old_button(cb: CallbackQuery, callback_data: DlgCb, session: AsyncSession, staff: Staff) -> None:
    """Кнопка з повідомлення, надісланого до оновлення бота: не знаємо, що людина бачила, тож спершу показуємо розмову."""
    dialog = await _dialog(session, cb, callback_data.d)
    if dialog:
        await cb.answer("Екран оновлено — натисніть ще раз")
        await render_dialog(cb, session, dialog, staff)


@router.callback_query(DlgActCb.filter(F.a == "take"))
async def take(cb: CallbackQuery, callback_data: DlgActCb, session: AsyncSession, staff: Staff) -> None:
    dialog = await _acting(session, cb, callback_data, staff)
    if dialog:
        changed = await support.take(session, dialog, staff)
        await cb.answer("Діалог у роботі за вами" if changed else "Діалог уже ваш")
        await render_dialog(cb, session, dialog, staff)


async def ask_reply(cb: CallbackQuery, state: FSMContext, cancel, **data) -> None:
    """data: dialog_id, seen, last_in; якщо розмови ще немає — tg_user_id і pid картки, з якої пишемо."""
    await state.set_state(AdminSt.reply_text)
    await state.set_data(data)
    await show(cb, "✍️ Напишіть повідомлення пацієнту одним повідомленням.\nПеред надсиланням покажу, як його побачить пацієнт.",
               nav([btn("✖️ Скасувати", cancel)], back="msgs"))


@router.callback_query(DlgActCb.filter(F.a == "reply"))
async def reply_start(cb: CallbackQuery, callback_data: DlgActCb, session: AsyncSession, staff: Staff, state: FSMContext) -> None:
    dialog = await _acting(session, cb, callback_data, staff)
    if not dialog:
        return
    if who := await _led_by_colleague(session, dialog, staff):
        await cb.answer(f"Розмову веде {who}. Щоб відповісти, спершу натисніть «✋ Взяти собі»"[:200], show_alert=True)
        await render_dialog(cb, session, dialog, staff)
        return
    await cb.answer()
    await ask_reply(cb, state, DlgCb(a="open", d=dialog.id), dialog_id=dialog.id, seen=support.leader_id(dialog) or 0,
                    last_in=callback_data.m)


@router.message(AdminSt.reply_text, F.text, ~F.text.startswith("/"))
async def reply_draft(message: Message, state: FSMContext) -> None:
    data = await state.get_data()
    await state.set_state(AdminSt.reply_confirm)
    await state.update_data(draft=message.text[:3500])
    d = data.get("dialog_id") or 0
    if d:
        edit = DlgActCb(a="reply", d=d, s=data.get("seen", 0), m=data.get("last_in", 0))
        cancel = DlgCb(a="open", d=d)
    else:
        edit = PatCb(a="write", p=data["pid"], x=str(data["tg_user_id"]))
        cancel = PatCb(a="card", p=data["pid"])
    await message.answer(
        "👀 <b>Пацієнт побачить:</b>\n\n" + support.format_reply(message.text[:3500]),
        reply_markup=nav([btn("📤 Надіслати", DlgCb(a="send", d=d))], [btn("✏️ Змінити", edit), btn("✖️ Скасувати", cancel)], back="msgs"))


@router.callback_query(DlgCb.filter(F.a == "send"))
async def reply_send(cb: CallbackQuery, callback_data: DlgCb, session: AsyncSession, state: FSMContext, staff: Staff) -> None:
    data = await state.get_data()
    draft = data.get("draft")
    if not draft or (data.get("dialog_id") or 0) != callback_data.d:
        await cb.answer("Цю відповідь уже надіслано або скасовано", show_alert=True)
        return
    if callback_data.d:
        dialog = await support.lock_dialog(session, callback_data.d)
    else:
        dialog = await support.get_or_create_dialog(session, data["tg_user_id"])
    if dialog is None:
        await cb.answer("Діалог не знайдено", show_alert=True)
        return
    await state.set_state(None)
    await state.set_data({})
    if who := await _led_by_colleague(session, dialog, staff):
        await cb.answer("Не надіслано: розмову вже веде колега", show_alert=True)
        await render_dialog(cb, session, dialog, staff,
                            note=f"❌ <b>Не надіслано:</b> розмову вже веде {esc(who)}. Ваш текст лишився вище в чаті.")
        return
    if not callback_data.d:
        await support.start_outgoing(session, dialog, staff)
    last_in = data.get("last_in")  # немає — чернетку почали до оновлення бота
    if last_in is None:
        last_in = await support.last_in_id(session, dialog.id)
    result = await support.reply(session, cb.bot, dialog, staff, draft, last_in)
    if result.ok:
        await cb.answer("Надіслано ✅")
        more = "\n⏳ Є повідомлення пацієнта, якого ви ще не бачили, — розмова чекає на відповідь." if dialog.awaiting_reply else ""
        await render_dialog(cb, session, dialog, staff, note=f"✅ Відповідь надіслано.{more}")
    else:
        await cb.answer("Не вдалося доставити", show_alert=True)
        await render_dialog(cb, session, dialog, staff, note=f"❌ <b>Не вдалося доставити:</b> {esc(result.error)}")


@router.callback_query(DlgActCb.filter(F.a == "ho"))
async def handover_pick(cb: CallbackQuery, callback_data: DlgActCb, session: AsyncSession, staff: Staff) -> None:
    dialog = await _acting(session, cb, callback_data, staff)
    if not dialog:
        return
    await cb.answer()
    assignee = await session.get(Staff, dialog.assignee_staff_id) if dialog.assignee_staff_id else None
    rows = [[btn(f"👤 {s.signature}" + (" (черговий)" if s.is_duty else ""),
                 DlgActCb(a="to", d=dialog.id, s=support.leader_id(dialog) or 0, x=s.id))]
            for s in await active_staff(session) if s.id != dialog.assignee_staff_id]
    rows.append([btn("↩️ До діалогу", DlgCb(a="open", d=dialog.id))])
    await show(cb, f"Зараз відповідальний: <b>{esc(assignee.signature) if assignee else 'немає'}</b>\n\n"
                   "🔁 Кому передати діалог? Працівник отримає сповіщення.", nav(*rows, back="msgs"))


@router.callback_query(DlgActCb.filter(F.a == "to"))
async def handover_to(cb: CallbackQuery, callback_data: DlgActCb, session: AsyncSession, staff: Staff) -> None:
    dialog = await _acting(session, cb, callback_data, staff)
    if not dialog:
        return
    target = await session.get(Staff, callback_data.x)
    if target is None or not target.active:
        await cb.answer("Працівника не знайдено", show_alert=True)
        return
    changed = await support.handover(session, cb.bot, dialog, staff, target)
    await cb.answer(f"Передано: {target.signature}" if changed else "Діалог уже в цього працівника")
    await render_dialog(cb, session, dialog, staff)


@router.callback_query(DlgActCb.filter(F.a == "close"))
async def close(cb: CallbackQuery, callback_data: DlgActCb, session: AsyncSession, staff: Staff) -> None:
    dialog = await _acting(session, cb, callback_data, staff)
    if not dialog:
        return
    if await support.wrote_after(session, dialog.id, callback_data.m):
        await cb.answer("Не закрито: пацієнт щойно написав", show_alert=True)
        await render_dialog(cb, session, dialog, staff)
        return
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

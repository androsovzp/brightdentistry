"""«Адмінка → Нагадування» (візити за днями, ручне нагадування й анкета) і «Черга дзвінків»."""
from __future__ import annotations

from datetime import timedelta

from aiogram import F, Router
from aiogram.types import CallbackQuery
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import fmt_date, fmt_dt_short, fmt_time, now_utc, today_local
from app.db.models import CallTask, CcPatient, CcVisit, Reminder, Staff, Survey
from app.services import reminders, surveys, sync
from app.services.cliniccards import get_cc
from app.services.cliniccards.schemas import ACTIVE_STATUSES, STATUS_LABELS
from app.services.support import esc
from app.services.users import chats_for_patient
from app.services.visits import on_day
from app.tg import texts
from app.tg.callbacks import CallCb, PatCb, VisitAdmCb
from app.tg.routers.admin.common import btn, nav, pager
from app.tg.ui import show

router = Router(name="admin_schedule")

RESP_ICON = {"confirm": "✅", "reschedule": "🔁", "cancel": "❌", "call_me": "📞"}
STATUS_ICON = {"sent": "⏳", "failed": "⚠️", "stale": "♻️", "no_response": "⌛️", "sending": "…"}
CALL_PAGE = 8


async def _icon(session: AsyncSession, visit: CcVisit) -> str:
    r = await session.scalar(select(Reminder).where(Reminder.visit_id == visit.visit_id).order_by(Reminder.id.desc()).limit(1))
    if r is None:
        return "🔗" if await chats_for_patient(session, visit.patient_id) else "📭"
    return RESP_ICON.get(r.response or "", STATUS_ICON.get(r.status, "•"))


@router.callback_query(VisitAdmCb.filter(F.a.in_({"day", "refresh"})))
async def day(cb: CallbackQuery, callback_data: VisitAdmCb, session: AsyncSession) -> None:
    shift = max(-7, min(14, callback_data.d))
    the_day = today_local() + timedelta(days=shift)
    if callback_data.a == "refresh":
        await session.commit()  # звільняємо блокування перед синхронізацією в окремій сесії
        run = await sync.sync_visits(cb.bot, the_day, the_day, "visits")
        await cb.answer("Оновлено з ClinicCards" if run and run.ok else f"Помилка: {run.error if run else 'зайнято'}",
                        show_alert=not (run and run.ok))
    else:
        await cb.answer()
    items = await on_day(session, the_day)
    rows = []
    for v in items:
        p = await session.get(CcPatient, v.patient_id)
        name = p.short_name if p else v.patient_id
        rows.append([btn(f"{await _icon(session, v)} {fmt_time(v.start_at)} {name} · {v.doctor_name.split(' ')[0]}",
                         VisitAdmCb(a="open", v=v.visit_id, d=shift))])
    rows.append([btn("◀️", VisitAdmCb(a="day", d=shift - 1)), btn("Сьогодні", VisitAdmCb(a="day", d=0)),
                 btn("Завтра", VisitAdmCb(a="day", d=1)), btn("▶️", VisitAdmCb(a="day", d=shift + 1))])
    rows.append([btn("🔄 Оновити з ClinicCards", VisitAdmCb(a="refresh", d=shift))])
    legend = ("🔗 бот підключено · 📭 не підключено · ⏳ надіслано · ✅ підтверджено · 🔁 перенесення · "
              "❌ скасування · 📞 дзвінок · ⌛️ без відповіді · ⚠️ не доставлено · ♻️ запис змінився")
    await show(cb, f"🔔 <b>Візити: {fmt_date(items[0].start_at) if items else the_day.strftime('%d.%m.%Y')}</b> — {len(items)}\n"
                   f"<i>{legend}</i>", nav(*rows))


async def _render_visit(cb: CallbackQuery, session: AsyncSession, v: CcVisit, shift: int, note: str = "") -> None:
    p = await session.get(CcPatient, v.patient_id)
    chats = await chats_for_patient(session, v.patient_id)
    summary = await reminders.reminder_summary(session, v.visit_id)
    survey = await session.scalar(select(Survey).where(Survey.visit_id == v.visit_id))
    phones = ", ".join(f"+{x}" for x in ((p.phone, p.phone2) if p else ()) if x) or "—"
    text = ((f"{note}\n\n" if note else "") +
            f"📅 <b>{fmt_date(v.start_at)}, {fmt_time(v.start_at)}</b>\n👤 {esc(p.full_name if p else v.patient_id)}\n📞 {phones}\n"
            f"👩‍⚕️ {esc(v.doctor_name) or '—'}\n🦷 {esc(v.title)}\nСтатус у ClinicCards: {STATUS_LABELS.get(v.status, v.status)}\n"
            f"Бот: {'підключено (' + str(len(chats)) + ')' if chats else 'не підключено — потрібен дзвінок'}\n"
            f"Нагадування: {summary or '—'}\n"
            f"Анкета: {('заповнено' if survey.completed_at else 'надіслано' if survey.invited_at else 'помилка: ' + esc(survey.invite_error)) if survey else '—'}")
    rows = []
    if v.status in ACTIVE_STATUSES and v.start_at > now_utc() and chats:
        rows.append([btn("📨 Надіслати нагадування", VisitAdmCb(a="rem", v=v.visit_id, d=shift))])
    if v.status == "VISITED" and chats and survey is None:
        rows.append([btn("⭐ Надіслати анкету", VisitAdmCb(a="survey", v=v.visit_id, d=shift))])
    rows.append([btn("👤 Картка пацієнта", PatCb(a="card", p=v.patient_id)), btn("↩️ До дня", VisitAdmCb(a="day", d=shift))])
    await show(cb, text, nav(*rows))


@router.callback_query(VisitAdmCb.filter(F.a == "open"))
async def visit_open(cb: CallbackQuery, callback_data: VisitAdmCb, session: AsyncSession) -> None:
    await cb.answer()
    v = await session.get(CcVisit, callback_data.v)
    if v is None:
        await show(cb, "Візит не знайдено в дзеркалі.", nav())
        return
    await _render_visit(cb, session, v, callback_data.d)


@router.callback_query(VisitAdmCb.filter(F.a == "rem"))
async def reminder_preview(cb: CallbackQuery, callback_data: VisitAdmCb, session: AsyncSession) -> None:
    await cb.answer()
    v = await session.get(CcVisit, callback_data.v)
    if v is None:
        return
    await show(cb, "👀 <b>Пацієнт отримає:</b>\n\n" + reminders.reminder_text(v) +
               "\n[✅ Підтверджую] [🔁 Перенести] [❌ Скасувати] [📞 Зв'яжіться зі мною]\n\n"
               "Перед надсиланням бот ще раз перевірить запис у ClinicCards.",
               nav([btn("📤 Підтвердити надсилання", VisitAdmCb(a="remok", v=v.visit_id, d=callback_data.d))],
                   [btn("✖️ Скасувати", VisitAdmCb(a="open", v=v.visit_id, d=callback_data.d))]))


@router.callback_query(VisitAdmCb.filter(F.a == "remok"))
async def reminder_send(cb: CallbackQuery, callback_data: VisitAdmCb, session: AsyncSession) -> None:
    v = await session.get(CcVisit, callback_data.v)
    if v is None:
        await cb.answer()
        return
    report = await reminders.send_reminder(session, cb.bot, get_cc(), v, kind="manual", sent_by=cb.from_user.id)
    parts = []
    if report.sent:
        parts.append(f"✅ Нагадування надіслано ({report.sent}).")
    if report.skipped:
        parts.append("ℹ️ Нагадування на цей запис уже надсилали — дубль не створено.")
    parts += [f"❌ {esc(e)}" for e in report.errors]
    await cb.answer("Готово" if report.sent else "Не надіслано", show_alert=not report.sent)
    await _render_visit(cb, session, v, callback_data.d, note="\n".join(parts))


@router.callback_query(VisitAdmCb.filter(F.a == "survey"))
async def survey_preview(cb: CallbackQuery, callback_data: VisitAdmCb, session: AsyncSession) -> None:
    await cb.answer()
    v = await session.get(CcVisit, callback_data.v)
    if v is None:
        return
    await show(cb, "👀 <b>Пацієнт отримає:</b>\n\n" + texts.SURVEY_INVITE.format(date=fmt_date(v.start_at)) +
               "\n[⭐ Оцінити прийом]\n\nОдне запрошення на візит — повторно надіслати не вийде.",
               nav([btn("📤 Підтвердити надсилання", VisitAdmCb(a="surveyok", v=v.visit_id, d=callback_data.d))],
                   [btn("✖️ Скасувати", VisitAdmCb(a="open", v=v.visit_id, d=callback_data.d))]))


@router.callback_query(VisitAdmCb.filter(F.a == "surveyok"))
async def survey_send(cb: CallbackQuery, callback_data: VisitAdmCb, session: AsyncSession) -> None:
    v = await session.get(CcVisit, callback_data.v)
    if v is None:
        await cb.answer()
        return
    survey, error = await surveys.invite(session, cb.bot, v)
    await cb.answer("Надіслано" if not error else "Не надіслано", show_alert=bool(error))
    await _render_visit(cb, session, v, callback_data.d, note="✅ Анкету надіслано." if not error else f"❌ {esc(error)}")


# ---------------------------------------------------------------- черга дзвінків
@router.callback_query(CallCb.filter(F.a == "list"))
async def calls(cb: CallbackQuery, callback_data: CallCb, session: AsyncSession) -> None:
    await cb.answer()
    active = callback_data.f != "done"
    statuses = ("open", "in_progress") if active else ("done", "dismissed")
    where = CallTask.status.in_(statuses)
    total = await session.scalar(select(func.count()).select_from(CallTask).where(where)) or 0
    items = (await session.scalars(select(CallTask).where(where).order_by(CallTask.id.desc())
                                   .offset(callback_data.p * CALL_PAGE).limit(CALL_PAGE))).all()
    rows = []
    for t in items:
        p = await session.get(CcPatient, t.patient_id) if t.patient_id else None
        mark = "🛠 " if t.status == "in_progress" else ""
        rows.append([btn(f"{mark}{reminders.REASON_LABELS[t.reason]} · {p.short_name if p else t.patient_id}",
                         CallCb(a="open", t=t.id, f=callback_data.f))])
    page_row = pager(lambda pg: CallCb(a="list", p=pg, f=callback_data.f), callback_data.p, total, CALL_PAGE)
    if page_row:
        rows.append(page_row)
    rows.append([btn("📂 Виконані" if active else "📋 Активні", CallCb(a="list", f="done" if active else "open"))])
    title = "📞 <b>Черга дзвінків</b>" if active else "📂 <b>Виконані дзвінки</b>"
    await show(cb, f"{title}: {total}\n<i>Резерв для тих, хто не підключив бота, не відповів, попросив дзвінок "
                   "або не отримав повідомлення. Зміни розкладу оформлюйте в ClinicCards.</i>", nav(*rows))


def _with_colleague(t: CallTask, staff: Staff) -> bool:
    return t.status == "in_progress" and t.assignee_tg_id not in (None, staff.tg_user_id)


async def _render_task(cb: CallbackQuery, session: AsyncSession, t: CallTask, staff: Staff, note: str = "") -> None:
    p = await session.get(CcPatient, t.patient_id) if t.patient_id else None
    v = await session.get(CcVisit, t.visit_id) if t.visit_id else None
    who = await session.scalar(select(Staff).where(Staff.tg_user_id == t.assignee_tg_id)) if t.assignee_tg_id else None
    phones = ", ".join(f"+{x}" for x in ((p.phone, p.phone2) if p else ()) if x) or "—"
    status = {"open": "Нове", "in_progress": "У роботі", "done": "Виконано", "dismissed": "Відхилено"}[t.status]
    text = ((f"{note}\n\n" if note else "") +
            f"📞 <b>{reminders.REASON_LABELS[t.reason]}</b>\n👤 {esc(p.full_name if p else t.patient_id)}\n📞 {phones}\n" +
            (f"📅 {fmt_date(v.start_at)}, {fmt_time(v.start_at)} — {esc(v.doctor_name)}\n🦷 {esc(v.title)}\n" if v else "") +
            f"Створено: {fmt_dt_short(t.created_at)}\nСтатус: {status}{' · ' + esc(who.signature) if who else ''}" +
            (f"\nРезультат: {esc(t.outcome)}" if t.outcome else ""))
    rows = []
    if _with_colleague(t, staff):
        rows.append([btn("✋ Взяти собі", CallCb(a="grab", t=t.id))])
    elif t.status in ("open", "in_progress"):
        take = [btn("✋ Взяти", CallCb(a="take", t=t.id))] if t.status == "open" else []
        rows.append([*take, btn("✅ Виконано", CallCb(a="done", t=t.id)), btn("✖️ Відхилити", CallCb(a="dismiss", t=t.id))])
    if t.patient_id:
        rows.append([btn("👤 Картка пацієнта", PatCb(a="card", p=t.patient_id))])
    rows.append([btn("↩️ До черги", CallCb(a="list"))])
    await show(cb, text, nav(*rows))


@router.callback_query(CallCb.filter(F.a == "open"))
async def call_open(cb: CallbackQuery, callback_data: CallCb, session: AsyncSession, staff: Staff) -> None:
    await cb.answer()
    t = await session.get(CallTask, callback_data.t)
    if t:
        await _render_task(cb, session, t, staff)


@router.callback_query(CallCb.filter(F.a.in_({"take", "grab", "done", "dismiss"})))
async def call_action(cb: CallbackQuery, callback_data: CallCb, session: AsyncSession, staff: Staff) -> None:
    t = await session.get(CallTask, callback_data.t, with_for_update=True, populate_existing=True)
    if t is None:
        await cb.answer()
        return
    # Екран міг застаріти: пацієнтові двічі не дзвонимо, виконаний дзвінок випадково не відкриваємо
    refusal = None
    if t.status not in ("open", "in_progress"):
        refusal = "Цей дзвінок уже опрацьовано"
    elif _with_colleague(t, staff) and callback_data.a != "grab":
        refusal = "Цей дзвінок уже в роботі в колеги"
    if refusal:
        await cb.answer(refusal, show_alert=True)
        await _render_task(cb, session, t, staff)
        return
    t.status = {"take": "in_progress", "grab": "in_progress", "done": "done", "dismiss": "dismissed"}[callback_data.a]
    t.assignee_tg_id = staff.tg_user_id
    t.updated_at = now_utc()
    if t.status != "in_progress":
        t.outcome = f"{'Виконано' if callback_data.a == 'done' else 'Відхилено'}: {staff.signature}"
    await cb.answer("Збережено")
    await _render_task(cb, session, t, staff)

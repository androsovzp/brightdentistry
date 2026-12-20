"""«Адмінка → Відгуки й анкети» і «Синхронізація»."""
from __future__ import annotations

from aiogram import F, Router
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import fmt_date, fmt_dt_short, fmt_time
from app.db.models import CcPatient, GeneralFeedback, Staff, SyncRun, TgUser
from app.services import runtime, surveys, sync
from app.services.cliniccards import get_cc
from app.services.support import esc, preview
from app.tg.callbacks import RepCb, SyncCb
from app.tg.routers.admin.common import btn, nav, pager
from app.tg.ui import show

router = Router(name="admin_reports")
CYCLE = ["all", "today", "7", "30"]
PAGE = 5


def _fmt(v: float | None, signed: bool = False) -> str:
    if v is None:
        return "—"
    return (f"{v:+.0f}" if signed else f"{v:.0f}%")


@router.callback_query(RepCb.filter(F.a.in_({"home", "vd", "ad", "reset", "doc", "docset"})))
async def report(cb: CallbackQuery, callback_data: RepCb, session: AsyncSession, state: FSMContext) -> None:
    await cb.answer()
    data = await state.get_data()
    f = data.get("rep", {"doc": "", "vd": "all", "ad": "all"})
    names = await surveys.doctor_names(session)
    if callback_data.a == "reset":
        f = {"doc": "", "vd": "all", "ad": "all"}
    elif callback_data.a in ("vd", "ad"):
        f[callback_data.a] = CYCLE[(CYCLE.index(f[callback_data.a]) + 1) % len(CYCLE)]
    elif callback_data.a == "docset":
        idx = int(callback_data.v) if callback_data.v.lstrip("-").isdigit() else -1
        f["doc"] = names[idx] if 0 <= idx < len(names) else ""
    elif callback_data.a == "doc":
        rows = [[btn("Усі лікарі", RepCb(a="docset", v="-1"))]]
        rows += [[btn(n, RepCb(a="docset", v=str(i)))] for i, n in enumerate(names)]
        await show(cb, "👩‍⚕️ Оберіть лікаря:", nav(*rows))
        return
    await state.update_data(rep=f)
    rep = await surveys.build_report(session, f["doc"], f["vd"], f["ad"])
    by_doc = "\n".join(f"• {esc(n)} — {c} анк., CSAT {_fmt(cs)}, NPS {_fmt(np, True)}" for n, c, cs, np in rep.by_doctor) or "—"
    text = (
        "⭐ <b>Відгуки й анкети</b>\n"
        f"Лікар: {esc(f['doc']) or 'усі'} · Прийом: {surveys.PERIODS[f['vd']]} · Відповідь: {surveys.PERIODS[f['ad']]}\n"
        "<i>Дати — за Києвом.</i>\n\n"
        f"Анкет: <b>{rep.count}</b>\n"
        f"CSAT (задоволеність, частка 4–5): <b>{_fmt(rep.csat)}</b>{f' · середня {rep.csat_avg}' if rep.csat_avg else ''}\n"
        f"NPS (готовність рекомендувати): <b>{_fmt(rep.nps, True)}</b>\n\n<b>За лікарями</b>\n{by_doc}"
    )
    rows = [
        [btn(f"👩‍⚕️ Лікар: {f['doc'].split(' ')[0] if f['doc'] else 'усі'}", RepCb(a="doc"))],
        [btn(f"📅 Прийом: {surveys.PERIODS[f['vd']]}", RepCb(a="vd")), btn(f"🕐 Відповідь: {surveys.PERIODS[f['ad']]}", RepCb(a="ad"))],
        [btn(f"📋 Усі анкети ({rep.count})", RepCb(a="comments")), btn("🔄 Скинути фільтри", RepCb(a="reset"))],
        [btn("📝 Загальні відгуки", RepCb(a="general"))],
    ]
    await show(cb, text, nav(*rows))


@router.callback_query(RepCb.filter(F.a == "comments"))
async def comments(cb: CallbackQuery, callback_data: RepCb, session: AsyncSession, state: FSMContext) -> None:
    await cb.answer()
    f = (await state.get_data()).get("rep", {"doc": "", "vd": "all", "ad": "all"})
    rep = await surveys.build_report(session, f["doc"], f["vd"], f["ad"])
    chunk = rep.items[callback_data.p * PAGE:(callback_data.p + 1) * PAGE]
    names = {p.patient_id: p.full_name for p in await session.scalars(
        select(CcPatient).where(CcPatient.patient_id.in_({s.patient_id for s in chunk})))}
    blocks = []
    for s in chunk:
        lines = [f"<b>Візит {fmt_date(s.visit_start_at)}, {fmt_time(s.visit_start_at)} · {esc(s.doctor_name) or '—'}</b>",
                 f"👤 {esc(names.get(s.patient_id, 'картка ' + s.patient_id))}",
                 f"CSAT: <b>{s.csat if s.csat is not None else '—'}</b> · NPS: <b>{s.nps if s.nps is not None else '—'}</b>"]
        if s.csat_comment:
            lines.append(f"Що вплинуло: «{esc(preview(s.csat_comment, 400))}»")
        if s.nps_comment:
            lines.append(f"Чому така оцінка: «{esc(preview(s.nps_comment, 400))}»")
        blocks.append("\n".join(lines))
    rows = []
    page_row = pager(lambda p: RepCb(a="comments", p=p), callback_data.p, len(rep.items), PAGE)
    if page_row:
        rows.append(page_row)
    rows.append([btn("↩️ До звіту", RepCb(a="home"))])
    await show(cb, f"📋 <b>Анкети після прийому</b>: {rep.count}\n\n" + ("\n\n".join(blocks) or "Поки немає."), nav(*rows))


@router.callback_query(RepCb.filter(F.a == "general"))
async def general(cb: CallbackQuery, callback_data: RepCb, session: AsyncSession) -> None:
    await cb.answer()
    total = await session.scalar(select(func.count()).select_from(GeneralFeedback)) or 0
    rows_db = (await session.execute(
        select(GeneralFeedback, TgUser).join(TgUser, TgUser.tg_user_id == GeneralFeedback.tg_user_id, isouter=True)
        .order_by(GeneralFeedback.id.desc()).offset(callback_data.p * PAGE).limit(PAGE))).all()
    blocks = [f"<b>{fmt_dt_short(f.created_at)} · {esc(u.display_name if u else str(f.tg_user_id))}</b>"
              f"{' · картка ' + ', '.join(map(str, f.patient_ids)) if f.patient_ids else ''}\n«{esc(preview(f.text, 600))}»"
              for f, u in rows_db]
    rows = []
    page_row = pager(lambda p: RepCb(a="general", p=p), callback_data.p, total, PAGE)
    if page_row:
        rows.append(page_row)
    rows.append([btn("↩️ До звіту", RepCb(a="home"))])
    await show(cb, f"📝 <b>Загальні відгуки</b>: {total}\n\n" + ("\n\n".join(blocks) or "Поки немає."), nav(*rows))


# ---------------------------------------------------------------- синхронізація
def _run_line(run: SyncRun | None) -> str:
    if run is None:
        return "ще не було"
    return f"{fmt_dt_short(run.finished_at or run.started_at)}, отримано {run.fetched}, зіставлено {run.matched}"


@router.callback_query(SyncCb.filter())
async def sync_screen(cb: CallbackQuery, callback_data: SyncCb, session: AsyncSession, staff: Staff) -> None:
    note = ""
    if callback_data.a == "check":
        run = await sync.check_connection(session)
        note = (f"✅ Зв'язок є: прочитано візитів за сьогодні — {run.fetched}." if run.ok
                else f"❌ Немає зв'язку: {esc(run.error)}")
    elif callback_data.a in ("run", "patients") and staff.is_head:
        await session.commit()  # звільняємо блокування перед синхронізацією в окремій сесії
        run = await (sync.sync_ahead(cb.bot) if callback_data.a == "run" else sync.sync_patients_full())
        note = ("✅ Синхронізацію виконано." if run and run.ok else f"❌ Помилка: {esc(run.error) if run else 'вже виконується'}")
    await cb.answer()
    runs = await sync.last_runs(session)
    err = await sync.last_error(session)
    mode = "🟢 підключено (live)" if get_cc().mode == "live" else "🟡 демо (ClinicCards не підключено)"
    text = (
        (f"{note}\n\n" if note else "") +
        f"🔄 <b>Синхронізація з ClinicCards</b>\nРежим: {mode}\n\n"
        f"<b>Розклад (кожні 5 хв):</b> {_run_line(runs['visits']['last_ok'])}\n"
        f"<b>Рік наперед (кожні 10 хв):</b> {_run_line(runs['ahead']['last_ok'])}\n"
        f"<b>Горизонт −30 днів…+рік (щодня):</b> {_run_line(runs['horizon']['last_ok'])}\n"
        f"<b>Пацієнти (щоночі):</b> {_run_line(runs['patients']['last_ok'])}\n"
        f"<b>Перевірка зв'язку:</b> {_run_line(runs['check']['last'])}"
        f"{' ✅' if runs['check']['last'] and runs['check']['last'].ok else ''}\n\n"
        f"<b>Остання помилка:</b> {(fmt_dt_short(err.finished_at) + ' — ' + esc(preview(err.error or '', 200))) if err else 'немає'}\n\n"
        f"Автонагадування: {'увімк.' if runtime.flag('auto_reminders_enabled') else 'вимк.'} · "
        f"Анкети: {'увімк.' if runtime.flag('surveys_enabled') else 'вимк.'}\n"
        f"Пілот: {'повідомлення з ініціативи бота — лише ' + str(len(runtime.testers())) + ' тестувальникам' if runtime.flag('patient_send_restricted') else 'без обмежень'}\n"
        "<i>«Перевірити зв'язок» лише читає API: нічого не змінює в ClinicCards і не пише пацієнтам.</i>"
    )
    rows = [[btn("🔌 Перевірити зв'язок", SyncCb(a="check"))]]
    if staff.is_head:
        rows.append([btn("🔄 Оновити розклад", SyncCb(a="run")), btn("👥 Оновити пацієнтів", SyncCb(a="patients"))])
    await show(cb, text, nav(*rows))

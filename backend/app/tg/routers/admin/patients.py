"""«Адмінка → Пацієнти» і запити на прив'язку."""
from __future__ import annotations

from aiogram import F, Router
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, Message
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import fmt_dt_dated, fmt_dt_short, now_utc
from app.config import get_settings
from app.db.models import (
    CcPatient,
    LinkRequest,
    PatientLink,
    PatientNote,
    PatientProfileExt,
    PatientTag,
    Staff,
    SupportDialog,
    Tag,
    TgUser,
)
from app.services import app_settings, consents, linking, patients, runtime, support, visits
from app.services.cliniccards.schemas import STATUS_LABELS
from app.services.notify import send_to_patient
from app.services.reminders import reminder_summary
from app.services.staff import get_staff_by_tg
from app.services.support import esc
from app.tg import texts
from app.tg.callbacks import AdmCb, DlgCb, LinkReqCb, PatCb, VisitAdmCb
from app.tg.routers.admin.common import btn, nav, pager
from app.tg.routers.admin.messages import ask_reply, render_dialog
from app.tg.states import AdminSt
from app.tg.ui import show

router = Router(name="admin_patients")

LEGEND = "📱 Telegram доступний · 🔗 Картку прив'язано · ✉️ Можна написати"
CHANNELS = {"telegram": "Telegram", "call": "Дзвінок", "sms": "SMS / Viber"}


# ---------------------------------------------------------------- пошук і список
@router.callback_query(AdmCb.filter(F.s == "patients"))
@router.callback_query(PatCb.filter(F.a == "search"))
async def search_prompt(cb: CallbackQuery, state: FSMContext) -> None:
    await cb.answer()
    await state.set_state(AdminSt.patient_search)
    await state.set_data({})
    await show(cb, "👥 <b>Пацієнти</b>\n\nВведіть прізвище, ім'я, телефон, код картки або @username.\n"
                   "Щоб написати першим, знайдіть людину й відкрийте її картку.",
               nav([btn("📋 Усі пацієнти", PatCb(a="list")), btn("🏷 За тегом", PatCb(a="tagf"))]))


@router.message(AdminSt.patient_search, F.text, ~F.text.startswith("/"))
async def search_query(message: Message, session: AsyncSession, state: FSMContext) -> None:
    await state.update_data(q=message.text.strip()[:64], tag=0)
    await _render_list(message, session, state, 0)


@router.callback_query(PatCb.filter(F.a == "list"))
async def list_page(cb: CallbackQuery, callback_data: PatCb, session: AsyncSession, state: FSMContext) -> None:
    await cb.answer()
    if callback_data.x == "all":
        await state.update_data(q="", tag=0)
    elif callback_data.x.isdigit():
        await state.update_data(q="", tag=int(callback_data.x))
    elif callback_data.pg == 0 and not callback_data.x and (await state.get_state()) != AdminSt.patient_search.state:
        await state.update_data(q="", tag=0)
    await _render_list(cb, session, state, callback_data.pg)


async def _render_list(event: Message | CallbackQuery, session: AsyncSession, state: FSMContext, page: int) -> None:
    data = await state.get_data()
    q, tag = data.get("q", ""), data.get("tag", 0)
    rows_db, total = await patients.search(session, q, page, tag or None)
    rows = []
    for p in rows_db:
        f = await patients.flags(session, p.patient_id)
        code = f" · {p.code}" if p.code else ""
        rows.append([btn(f"{f.icons()} {p.full_name}{code}", PatCb(a="card", p=p.patient_id))])
    tg_only = await patients.search_tg_users(session, q) if q and page == 0 else []
    for u in tg_only:
        rows.append([btn(f"📱▫️✉️ {u.display_name} (без картки)", PatCb(a="card", p=f"t{u.tg_user_id}"))])
    page_row = pager(lambda pg: PatCb(a="list", pg=pg), page, total, patients.PAGE)
    if page_row:
        rows.append(page_row)
    rows.append([btn("🔎 Новий пошук", PatCb(a="search"))])
    tag_name = (await session.get(Tag, tag)).name if tag else ""
    title = f"Пошук: «{esc(q)}»" if q else (f"Тег: {esc(tag_name)}" if tag else "Усі пацієнти")
    text = f"👥 <b>{title}</b> — знайдено {total}{' + ' + str(len(tg_only)) + ' без картки' if tg_only else ''}\n{LEGEND}"
    if not total and not tg_only:
        text += "\n\nНічого не знайдено. Дзеркало пацієнтів оновлюється щоночі — перевірте «🔄 Синхронізація»."
    await show(event, text, nav(*rows))


@router.callback_query(PatCb.filter(F.a == "tagf"))
async def tag_filter(cb: CallbackQuery, session: AsyncSession) -> None:
    await cb.answer()
    tags = (await session.scalars(select(Tag).where(Tag.active.is_(True)).order_by(Tag.name))).all()
    rows = [[btn(f"🏷 {t.name}", PatCb(a="list", x=str(t.id)))] for t in tags]
    await show(cb, "🏷 Оберіть тег:" if tags else "Тегів ще немає. Головний адміністратор може створити їх у картці пацієнта.",
               nav(*rows, back="patients"))


# ---------------------------------------------------------------- картка
async def render_card(event: CallbackQuery | Message, session: AsyncSession, pid: str, note: str = "",
                      staff: Staff | None = None) -> None:
    staff = staff or await get_staff_by_tg(session, event.from_user.id)
    if pid.startswith("t"):
        await _render_tg_card(event, session, int(pid[1:]), note, staff)
        return
    p = await session.get(CcPatient, pid)
    if p is None:
        await show(event, "Картку не знайдено в дзеркалі. Запустіть синхронізацію пацієнтів.", nav(back="patients"))
        return
    f = await patients.flags(session, pid)
    tags = (await session.scalars(select(Tag.name).join(PatientTag, PatientTag.tag_id == Tag.id)
                                  .where(PatientTag.patient_id == pid))).all()
    pref = await session.get(PatientProfileExt, pid)
    notes_n = len((await session.scalars(select(PatientNote.id).where(PatientNote.patient_id == pid,
                                                                       PatientNote.deleted_at.is_(None)))).all())
    service = marketing = False
    for tg_id in f.tg_ids:
        service = service or await consents.has(session, tg_id, "service")
        marketing = marketing or await consents.has(session, tg_id, "marketing")
    yes = lambda v: "так" if v else "ні"  # noqa: E731
    phones = ", ".join(f"+{x}" for x in (p.phone, p.phone2) if x) or "—"
    pref_txt = ", ".join(x for x in (CHANNELS.get(pref.preferred_channel or "", ""), pref.preferred_time or "") if x) if pref else ""
    text = (
        (f"{note}\n\n" if note else "") +
        f"👤 <b>{esc(p.full_name)}</b>\nКартка: {esc(p.code) or '—'} · ID {esc(p.patient_id)}\n📞 {phones}\n"
        f"🎂 {esc(p.birthday) or '—'}{chr(10) + '⚠️ Немає в ClinicCards (архів?)' if p.missing_since else ''}\n\n"
        f"📱 Telegram доступний: {yes(f.tg_available)}\n🔗 Картку прив'язано: {yes(f.linked)}"
        f"{f' ({len(f.tg_ids)} чат.)' if len(f.tg_ids) > 1 else ''}\n✉️ Можна написати: {yes(f.can_write)}\n"
        f"🔔 Сервісні повідомлення: {yes(service)} · Новини та акції: {yes(marketing)}\n"
        f"🏷 Теги: {esc(', '.join(tags)) or '—'}\n☎️ Зручний зв'язок: {esc(pref_txt) or '—'}\n📝 Нотаток: {notes_n}"
    )
    rows = [
        [btn("✍️ Написати", PatCb(a="write", p=pid)), btn("🗂 Історія", PatCb(a="hist", p=pid)),
         btn("📅 Візити", PatCb(a="visits", p=pid))],
        [btn("📝 Нотатки", PatCb(a="notes", p=pid)), btn("🏷 Теги", PatCb(a="tags", p=pid)),
         btn("☎️ Зв'язок", PatCb(a="pref", p=pid))],
        [btn("🔗 Запросити в бот", PatCb(a="invite", p=pid)), btn("🔗 Прив'язати чат", PatCb(a="linkchat", p=pid))],
    ]
    if tester := _tester_button(pid, f.tg_ids, staff):
        rows.append([tester])
    await show(event, text, nav(*rows, back="patients"))


async def _render_tg_card(event, session: AsyncSession, tg_id: int, note: str = "", staff: Staff | None = None) -> None:
    u = await session.get(TgUser, tg_id)
    if u is None:
        await show(event, "Користувача не знайдено.", nav(back="patients"))
        return
    text = ((f"{note}\n\n" if note else "") +
            f"👤 <b>{esc(u.display_name)}</b>{' (@' + esc(u.username) + ')' if u.username else ''}\n"
            f"Telegram ID: <code>{u.tg_user_id}</code>\n📞 {('+' + u.phone_verified) if u.phone_verified else '—'}\n"
            f"Картку ClinicCards не прив'язано.\n✉️ Можна написати: {'ні (заблокував бота)' if u.blocked_at else 'так'}")
    rows = [[btn("✍️ Написати", PatCb(a="write", p=f"t{tg_id}")), btn("🗂 Історія", PatCb(a="hist", p=f"t{tg_id}"))]]
    if tester := _tester_button(f"t{tg_id}", [tg_id], staff):
        rows.append([tester])
    await show(event, text, nav(*rows, back="patients"))


def _tester_button(pid: str, tg_ids: list[int], staff: Staff | None):
    """Головному в тестовому режимі: додати пацієнта (усі його чати) в тестувальники або прибрати."""
    if staff is None or not staff.is_head or not tg_ids or not runtime.flag("patient_send_restricted"):
        return None
    in_test = all(t in runtime.testers() for t in tg_ids)
    return btn("🧪 Прибрати з тесту" if in_test else "🧪 Додати в тест", PatCb(a="tester", p=pid))


@router.callback_query(PatCb.filter(F.a == "tester"))
async def toggle_tester(cb: CallbackQuery, callback_data: PatCb, session: AsyncSession, staff: Staff) -> None:
    if not staff.is_head:
        await cb.answer("Доступно головному адміністратору", show_alert=True)
        return
    pid = callback_data.p
    tg_ids = [int(pid[1:])] if pid.startswith("t") else (await patients.flags(session, pid)).tg_ids
    if not tg_ids:
        await cb.answer("Пацієнт ще не підключив бота", show_alert=True)
        return
    card_id = None if pid.startswith("t") else pid
    if all(t in runtime.testers() for t in tg_ids):
        removable = await app_settings.set_testers(session, staff, tg_ids, False, "bot", patient_id=card_id)
        note = "🧪 Прибрано з тесту" if removable else "Цей тестувальник заданий у Render — прибрати можна лише там"
    else:
        await app_settings.set_testers(session, staff, tg_ids, True, "bot", patient_id=card_id)
        note = "🧪 Додано в тест: тепер бот надсилатиме цьому пацієнту нагадування й анкети"
    await cb.answer()
    await render_card(cb, session, pid, note=note, staff=staff)


@router.callback_query(PatCb.filter(F.a == "card"))
async def card(cb: CallbackQuery, callback_data: PatCb, session: AsyncSession, state: FSMContext) -> None:
    await cb.answer()
    await state.set_state(None)
    await render_card(cb, session, callback_data.p)


async def _chats(session: AsyncSession, pid: str) -> list[int]:
    if pid.startswith("t"):
        return [int(pid[1:])]
    return (await patients.flags(session, pid)).tg_ids


@router.callback_query(PatCb.filter(F.a == "write"))
async def write(cb: CallbackQuery, callback_data: PatCb, session: AsyncSession, state: FSMContext, staff: Staff) -> None:
    chats = await _chats(session, callback_data.p)
    if not chats:
        await cb.answer("Пацієнт ще не запустив бота. Запросіть звичним каналом або надішліть персональне посилання.",
                        show_alert=True)
        return
    if callback_data.x.isdigit():
        target = int(callback_data.x)
    elif len(chats) == 1:
        target = chats[0]
    else:
        await cb.answer()
        rows = []
        for tg in chats:
            u = await session.get(TgUser, tg)
            rows.append([btn(f"✍️ {u.display_name if u else tg}", PatCb(a="write", p=callback_data.p, x=str(tg)))])
        await show(cb, "Картку прив'язано до кількох чатів. Кому написати?", nav(*rows, back="patients"))
        return
    # Розмова переходить до працівника під час надсилання, а не зараз: «Скасувати» нічого не змінює
    dialog = await session.scalar(select(SupportDialog).where(SupportDialog.tg_user_id == target))
    if dialog is None:
        await cb.answer()
        await ask_reply(cb, state, PatCb(a="card", p=callback_data.p), tg_user_id=target, pid=callback_data.p, last_in=0)
        return
    if support.led_by_other(dialog, staff.id):
        await cb.answer("Розмову з цим пацієнтом веде колега. Щоб написати, спершу візьміть її собі", show_alert=True)
        await render_dialog(cb, session, dialog, staff)
        return
    await cb.answer()
    # last_in=0: пишемо з картки, повідомлень пацієнта на екрані не було
    await ask_reply(cb, state, DlgCb(a="open", d=dialog.id), dialog_id=dialog.id, seen=support.leader_id(dialog) or 0, last_in=0)


@router.callback_query(PatCb.filter(F.a == "hist"))
async def hist(cb: CallbackQuery, callback_data: PatCb, session: AsyncSession, staff: Staff) -> None:
    chats = await _chats(session, callback_data.p)
    dialog = await session.scalar(select(SupportDialog).where(SupportDialog.tg_user_id.in_(chats or [-1])).limit(1))
    if dialog is None:
        await cb.answer("Звернень від цього пацієнта ще не було", show_alert=True)
        return
    await cb.answer()
    await render_dialog(cb, session, dialog, staff)


@router.callback_query(PatCb.filter(F.a == "visits"))
async def patient_visits(cb: CallbackQuery, callback_data: PatCb, session: AsyncSession) -> None:
    await cb.answer()
    ahead, past = await visits.for_patient(session, callback_data.p)
    rows = []
    for mark, group in (("🗓", ahead), ("🕘", past)):
        for v in group:
            summary = await reminder_summary(session, v.visit_id)
            label = f"{mark} {fmt_dt_dated(v.start_at)} · {STATUS_LABELS.get(v.status, v.status)}" + (f" · {summary}" if summary else "")
            rows.append([btn(label, VisitAdmCb(a="open", v=v.visit_id))])
    rows.append([btn("↩️ До картки", PatCb(a="card", p=callback_data.p))])
    text = ("📅 <b>Візити пацієнта</b>\n🗓 попереду — від найближчого\n🕘 минулі (60 днів) — від останнього"
            if ahead or past else "Візитів у дзеркалі не знайдено.")
    await show(cb, text, nav(*rows, back="patients"))


# ---------------------------------------------------------------- нотатки
@router.callback_query(PatCb.filter(F.a == "notes"))
async def notes(cb: CallbackQuery, callback_data: PatCb, session: AsyncSession, state: FSMContext) -> None:
    await cb.answer()
    await state.set_state(None)
    pid = callback_data.p
    rows_db = (await session.execute(
        select(PatientNote, Staff).join(Staff, Staff.tg_user_id == PatientNote.author_tg_id, isouter=True)
        .where(PatientNote.patient_id == pid, PatientNote.deleted_at.is_(None)).order_by(PatientNote.id.desc()).limit(10))).all()
    lines = [f"• <b>{fmt_dt_short(n.created_at)} {esc(s.signature) if s else ''}:</b> {esc(n.text)}" for n, s in rows_db]
    rows = [[btn("➕ Додати нотатку", PatCb(a="addnote", p=pid))]]
    rows += [[btn(f"🗑 Видалити від {fmt_dt_short(n.created_at)}", PatCb(a="delnote", p=pid, x=str(n.id)))] for n, _ in rows_db]
    rows.append([btn("↩️ До картки", PatCb(a="card", p=pid))])
    text = ("📝 <b>Нотатки адміністраторів</b>\n<i>Лише комунікація (зручний час, домовленості). Клінічні дані — у ClinicCards.</i>\n\n"
            + ("\n".join(lines) or "Нотаток ще немає."))
    await show(cb, text, nav(*rows, back="patients"))


@router.callback_query(PatCb.filter(F.a == "addnote"))
async def addnote(cb: CallbackQuery, callback_data: PatCb, state: FSMContext) -> None:
    await cb.answer()
    await state.set_state(AdminSt.note_text)
    await state.set_data({"patient_id": callback_data.p})
    await show(cb, "📝 Напишіть нотатку одним повідомленням (без клінічних даних).",
               nav([btn("✖️ Скасувати", PatCb(a="notes", p=callback_data.p))], back="patients"))


@router.message(AdminSt.note_text, F.text, ~F.text.startswith("/"))
async def save_note(message: Message, session: AsyncSession, state: FSMContext) -> None:
    pid = (await state.get_data())["patient_id"]
    session.add(PatientNote(patient_id=pid, author_tg_id=message.from_user.id, text=message.text[:1000]))
    await state.set_state(None)
    await render_card(message, session, pid, note="📝 Нотатку збережено.")


@router.callback_query(PatCb.filter(F.a == "delnote"))
async def delnote(cb: CallbackQuery, callback_data: PatCb, session: AsyncSession, state: FSMContext) -> None:
    note = await session.get(PatientNote, int(callback_data.x or 0))
    if note and note.deleted_at is None and note.patient_id == callback_data.p:
        note.deleted_at, note.deleted_by = now_utc(), cb.from_user.id
    await notes(cb, PatCb(a="notes", p=callback_data.p), session, state)


# ---------------------------------------------------------------- теги
@router.callback_query(PatCb.filter(F.a.in_({"tags", "tag"})))
async def tags(cb: CallbackQuery, callback_data: PatCb, session: AsyncSession, staff: Staff) -> None:
    pid = callback_data.p
    sign, raw = callback_data.x[:1], callback_data.x[1:]
    if callback_data.a == "tag" and sign in ("+", "-") and raw.isdigit():  # дія, а не перемикач: подвійне натискання її не скасує
        existing = await session.get(PatientTag, (pid, int(raw)))
        if sign == "-" and existing:
            await session.delete(existing)
        elif sign == "+" and not existing:
            session.add(PatientTag(patient_id=pid, tag_id=int(raw), assigned_by=cb.from_user.id))
        await session.flush()
    await cb.answer()
    assigned = set((await session.scalars(select(PatientTag.tag_id).where(PatientTag.patient_id == pid))).all())
    all_tags = (await session.scalars(select(Tag).where(Tag.active.is_(True)).order_by(Tag.name))).all()
    rows = [[btn(("✅ " if t.id in assigned else "▫️ ") + t.name, PatCb(a="tag", p=pid, x=f"{'-' if t.id in assigned else '+'}{t.id}"))] for t in all_tags]
    if staff.is_head:
        rows.append([btn("➕ Новий тег", PatCb(a="newtag", p=pid))])
    rows.append([btn("↩️ До картки", PatCb(a="card", p=pid))])
    await show(cb, "🏷 <b>Теги пацієнта</b>\nНатисніть, щоб додати або зняти." if all_tags else
               "🏷 Тегів ще немає." + (" Створіть перший." if staff.is_head else " Їх створює головний адміністратор."),
               nav(*rows, back="patients"))


@router.callback_query(PatCb.filter(F.a == "newtag"))
async def newtag(cb: CallbackQuery, callback_data: PatCb, state: FSMContext, staff: Staff) -> None:
    if not staff.is_head:
        await cb.answer("Теги створює головний адміністратор", show_alert=True)
        return
    await cb.answer()
    await state.set_state(AdminSt.tag_new)
    await state.set_data({"patient_id": callback_data.p})
    await show(cb, "🏷 Назва нового тегу (до 48 символів), наприклад «Дитина», «З анестезією», «VIP»:",
               nav([btn("✖️ Скасувати", PatCb(a="tags", p=callback_data.p))], back="patients"))


@router.message(AdminSt.tag_new, F.text, ~F.text.startswith("/"))
async def save_tag(message: Message, session: AsyncSession, state: FSMContext) -> None:
    pid = (await state.get_data())["patient_id"]
    name = message.text.strip()[:48]
    tag = await session.scalar(select(Tag).where(Tag.name == name))
    if tag is None:
        tag = Tag(name=name, created_by=message.from_user.id)
        session.add(tag)
        await session.flush()
    tag.active = True
    if await session.get(PatientTag, (pid, tag.id)) is None:
        session.add(PatientTag(patient_id=pid, tag_id=tag.id, assigned_by=message.from_user.id))
    await state.set_state(None)
    await render_card(message, session, pid, note=f"🏷 Тег «{esc(name)}» додано.")


# ---------------------------------------------------------------- зручний зв'язок
@router.callback_query(PatCb.filter(F.a.in_({"pref", "prefset"})))
async def pref(cb: CallbackQuery, callback_data: PatCb, session: AsyncSession, state: FSMContext) -> None:
    pid = callback_data.p
    row = await session.get(PatientProfileExt, pid)
    if callback_data.a == "prefset" and callback_data.x in CHANNELS:
        if row is None:
            row = PatientProfileExt(patient_id=pid)
            session.add(row)
        row.preferred_channel, row.updated_by, row.updated_at = callback_data.x, cb.from_user.id, now_utc()
    await cb.answer()
    await state.set_state(None)
    current = CHANNELS.get(row.preferred_channel or "", "—") if row else "—"
    rows = [[btn(("✅ " if row and row.preferred_channel == k else "") + v, PatCb(a="prefset", p=pid, x=k)) for k, v in CHANNELS.items()],
            [btn("🕐 Зручний час", PatCb(a="preftime", p=pid))], [btn("↩️ До картки", PatCb(a="card", p=pid))]]
    await show(cb, f"☎️ <b>Зручний зв'язок</b>\nКанал: {current}\nЧас: {esc(row.preferred_time) if row and row.preferred_time else '—'}",
               nav(*rows, back="patients"))


@router.callback_query(PatCb.filter(F.a == "preftime"))
async def preftime(cb: CallbackQuery, callback_data: PatCb, state: FSMContext) -> None:
    await cb.answer()
    await state.set_state(AdminSt.pref_time)
    await state.set_data({"patient_id": callback_data.p})
    await show(cb, "🕐 Коли зручно зв'язуватися? Наприклад: «будні після 18:00».",
               nav([btn("✖️ Скасувати", PatCb(a="pref", p=callback_data.p))], back="patients"))


@router.message(AdminSt.pref_time, F.text, ~F.text.startswith("/"))
async def save_preftime(message: Message, session: AsyncSession, state: FSMContext) -> None:
    pid = (await state.get_data())["patient_id"]
    row = await session.get(PatientProfileExt, pid)
    if row is None:
        row = PatientProfileExt(patient_id=pid)
        session.add(row)
    row.preferred_time, row.updated_by, row.updated_at = message.text.strip()[:64], message.from_user.id, now_utc()
    await state.set_state(None)
    await render_card(message, session, pid, note="☎️ Збережено.")


# ---------------------------------------------------------------- запрошення і ручна прив'язка
@router.callback_query(PatCb.filter(F.a == "invite"))
async def invite(cb: CallbackQuery, callback_data: PatCb, session: AsyncSession) -> None:
    await cb.answer()
    raw = await linking.create_invite(session, callback_data.p, cb.from_user.id)
    me = await cb.bot.me()
    link = f"https://t.me/{me.username}?start={raw}"
    hours = get_settings().invite_ttl_hours
    await show(cb, f"🔗 <b>Персональне посилання</b>\n\n<code>{link}</code>\n\n"
                   f"Надішліть його пацієнту звичним каналом (SMS, Viber). Воно одноразове й діє {hours} год. "
                   "Пацієнт відкриє бота — і картку буде підключено. Якщо відкриє не та людина, вона може натиснути «Це не я».",
               nav([btn("↩️ До картки", PatCb(a="card", p=callback_data.p))], back="patients"))


@router.callback_query(PatCb.filter(F.a == "linkchat"))
async def linkchat(cb: CallbackQuery, callback_data: PatCb, state: FSMContext) -> None:
    await cb.answer()
    await state.set_state(AdminSt.link_chat)
    await state.set_data({"patient_id": callback_data.p})
    await show(cb, "🔗 Ручна прив'язка (для контрольної картки).\nНадішліть @username, Telegram ID або ім'я людини, "
                   "яка вже запускала бота.",
               nav([btn("✖️ Скасувати", PatCb(a="card", p=callback_data.p))], back="patients"))


@router.message(AdminSt.link_chat, F.text, ~F.text.startswith("/"))
async def linkchat_search(message: Message, session: AsyncSession, state: FSMContext) -> None:
    pid = (await state.get_data())["patient_id"]
    q = message.text.strip().lstrip("@").lower()
    users = (await session.scalars(select(TgUser).where(TgUser.search_text.contains(q)).limit(6))).all()
    rows = []
    for u in users:
        rows.append([btn(f"✅ {u.display_name} — сам(а)", PatCb(a="linkto", p=pid, x=f"{u.tg_user_id}-s")),
                     btn("👨‍👧 опікун", PatCb(a="linkto", p=pid, x=f"{u.tg_user_id}-g"))])
    rows.append([btn("↩️ До картки", PatCb(a="card", p=pid))])
    await message.answer("Оберіть чат:" if users else "Не знайдено. Людина має спершу натиснути Start у боті.",
                         reply_markup=nav(*rows, back="patients"))


@router.callback_query(PatCb.filter(F.a == "linkto"))
async def linkto(cb: CallbackQuery, callback_data: PatCb, session: AsyncSession, state: FSMContext) -> None:
    tg_raw, _, rel = callback_data.x.partition("-")  # «:» у callback_data — роздільник полів
    if not tg_raw.isdigit():
        await cb.answer()
        return
    tg_id = int(tg_raw)
    known = await linking.is_linked(session, callback_data.p, tg_id)
    await linking.confirm_link(session, callback_data.p, tg_id, relation="guardian" if rel == "g" else "self",
                               source="manual", staff_tg_id=cb.from_user.id)
    await state.set_state(None)
    if known:  # подвійне натискання або зміна «сам» ↔ «опікун»: пацієнта вже сповіщено
        await cb.answer("Збережено")
        await render_card(cb, session, callback_data.p, note="🔗 Чат уже прив'язано.")
        return
    p = await session.get(CcPatient, callback_data.p)
    await send_to_patient(cb.bot, session, tg_id, texts.LINK_CONFIRMED.format(name=esc(p.short_name if p else "картка")))
    await cb.answer("Прив'язано ✅")
    await render_card(cb, session, callback_data.p, note="🔗 Чат прив'язано, пацієнт отримав повідомлення.")


# ---------------------------------------------------------------- запити на прив'язку за телефоном
@router.callback_query(LinkReqCb.filter(F.a == "list"))
async def requests_list(cb: CallbackQuery, session: AsyncSession) -> None:
    await cb.answer()
    rows = []
    for req in await linking.list_open_requests(session):
        u = await session.get(TgUser, req.tg_user_id)
        rows.append([btn(f"👤 {u.display_name if u else req.tg_user_id} · +{req.phone} · збігів {len(req.candidates)}",
                         LinkReqCb(a="open", r=req.id))])
    await show(cb, "🔗 <b>Запити на підключення профілю</b>" if rows else "🔗 Відкритих запитів немає 🌿", nav(*rows))


async def render_request(event: CallbackQuery, session: AsyncSession, req: LinkRequest, note: str = "") -> None:
    u = await session.get(TgUser, req.tg_user_id)
    cands = await linking.candidates(session, req)
    linked = {pid for pid, in (await session.execute(select(PatientLink.patient_id).where(
        PatientLink.tg_user_id == req.tg_user_id, PatientLink.status == "confirmed"))).all()}
    lines = []
    rows = []
    for c in cands:
        mark = " ✅ прив'язано" if c.patient_id in linked else ""
        phones = ", ".join(f"+{x}" for x in (c.phone, c.phone2) if x)
        lines.append(f"• <b>{esc(c.full_name)}</b> · {esc(c.code) or '—'} · 🎂 {esc(c.birthday) or '—'} · {phones}{mark}")
        if c.patient_id not in linked:
            rows.append([btn(f"✅ {c.full_name} — сам(а)", LinkReqCb(a="self", r=req.id, p=c.patient_id)),
                         btn("👨‍👧 опікун", LinkReqCb(a="guard", r=req.id, p=c.patient_id))])
    rows.append([btn("✔️ Готово", LinkReqCb(a="done", r=req.id)), btn("❌ Не знайдено", LinkReqCb(a="reject", r=req.id))])
    rows.append([btn("💬 Написати пацієнту", PatCb(a="write", p=f"t{req.tg_user_id}")),
                 btn("🔎 Знайти картку", PatCb(a="search"))])
    text = ((f"{note}\n\n" if note else "") +
            f"🔗 <b>Запит #{req.id}</b>\n👤 {esc(u.display_name if u else str(req.tg_user_id))}"
            f"{' (@' + esc(u.username) + ')' if u and u.username else ''}\n📞 +{esc(req.phone)} (підтверджено Telegram)\n"
            f"Створено: {fmt_dt_short(req.created_at)}\n\n<b>Картки з цим номером</b>\n" + ("\n".join(lines) or "— немає збігів —") +
            "\n\n<i>Спільний номер, кілька збігів чи картка дитини — перевірте особу перед підтвердженням. "
            "Кожну картку опікуна підтверджуйте окремо.</i>")
    await show(event, text, nav(*rows))


@router.callback_query(LinkReqCb.filter(F.a == "open"))
async def request_open(cb: CallbackQuery, callback_data: LinkReqCb, session: AsyncSession) -> None:
    req = await session.get(LinkRequest, callback_data.r)
    await cb.answer()
    if req is None:
        return
    await render_request(cb, session, req)


@router.callback_query(LinkReqCb.filter(F.a.in_({"self", "guard"})))
async def request_confirm(cb: CallbackQuery, callback_data: LinkReqCb, session: AsyncSession) -> None:
    req = await linking.lock_request(session, callback_data.r)
    if req is None or req.status != "open" or callback_data.p not in [str(c) for c in req.candidates]:
        await cb.answer("Запит уже опрацьовано", show_alert=True)
        return
    if await linking.is_linked(session, callback_data.p, req.tg_user_id):
        await cb.answer("Цю картку вже прив'язано")
        await render_request(cb, session, req)
        return
    await linking.confirm_link(session, callback_data.p, req.tg_user_id,
                               relation="guardian" if callback_data.a == "guard" else "self", source="phone",
                               staff_tg_id=cb.from_user.id, request_id=req.id)
    p = await session.get(CcPatient, callback_data.p)
    await send_to_patient(cb.bot, session, req.tg_user_id, texts.LINK_CONFIRMED.format(name=esc(p.short_name if p else "картка")))
    if len(req.candidates) <= 1:
        req.status, req.handled_by, req.handled_at = "done", cb.from_user.id, now_utc()
    await cb.answer("Підтверджено ✅")
    await render_request(cb, session, req, note="✅ Картку підтверджено, пацієнт отримав повідомлення.")


@router.callback_query(LinkReqCb.filter(F.a.in_({"done", "reject"})))
async def request_close(cb: CallbackQuery, callback_data: LinkReqCb, session: AsyncSession) -> None:
    req = await linking.lock_request(session, callback_data.r)
    if req is None or req.status != "open":
        await cb.answer("Запит уже закрито")
        return
    if callback_data.a == "reject" and await linking.linked_by_request(session, req.id):
        await cb.answer("Картку за цим запитом уже підключено. Якщо інших немає, натисніть «✔️ Готово»", show_alert=True)
        await render_request(cb, session, req)
        return
    req.status = "rejected" if callback_data.a == "reject" else "done"
    req.handled_by, req.handled_at = cb.from_user.id, now_utc()
    if callback_data.a == "reject":
        await send_to_patient(cb.bot, session, req.tg_user_id, texts.LINK_REJECTED)
    await cb.answer("Запит закрито")
    await requests_list(cb, session)



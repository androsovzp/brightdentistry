"""🗓 Записатися на прийом: обрати лікаря або консультація («допоможемо обрати лікаря»).

Вільних слотів бот не показує: запит іде у відділ турботи (звичайний діалог в «Адмінка → Повідомлення»),
а пацієнт обирає, як продовжити спілкування — дзвінок чи переписка тут. Цей вибір видно у зверненні.
"""
from __future__ import annotations

from aiogram import F, Router
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup, Message
from aiogram.utils.keyboard import InlineKeyboardBuilder
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import CcPatient, PatientLink, Staff, TgUser
from app.services import catalog, events, support
from app.services.catalog import Doctor
from app.services.cliniccards.schemas import normalize_phone
from app.services.support import esc
from app.tg import keyboards, texts
from app.tg.callbacks import BookCb, DoctorCb, MenuCb
from app.tg.states import BookSt
from app.tg.ui import restore_reply_kb, send_main_menu, show

router = Router(name="booking")


def bookable_doctors() -> list[Doctor]:
    """До анестезіологів окремо не записуються — у списку запису їх немає."""
    return [d for d in catalog.doctors() if d.group != "anesthesiologist"]


def _doctor(i: int) -> Doctor | None:
    return next((d for d in bookable_doctors() if d.idx == i), None)


def _short(name: str) -> str:
    """«Окружко Анна Сергіївна» → «Окружко Анна» (кнопка коротша, ПІБ повністю — у тексті)."""
    return " ".join(name.split()[:2])


@router.callback_query(MenuCb.filter(F.a == "book"))
@router.callback_query(BookCb.filter(F.a == "home"))
async def book_home(cb: CallbackQuery, state: FSMContext) -> None:
    await cb.answer()
    await state.set_state(None)
    kb = InlineKeyboardBuilder()
    kb.row(InlineKeyboardButton(text=texts.BTN_BOOK_DOCTOR, callback_data=BookCb(a="docs").pack()))
    kb.row(InlineKeyboardButton(text=texts.BTN_BOOK_CONSULT, callback_data=BookCb(a="kind", k="c").pack()))
    kb.row(InlineKeyboardButton(text=texts.BTN_BACK_MENU, callback_data=MenuCb(a="home").pack()))
    await show(cb, texts.BOOK_INTRO, kb.as_markup())
    await restore_reply_kb(cb.bot, cb.from_user.id, state)


@router.callback_query(BookCb.filter(F.a == "docs"))
async def book_doctors(cb: CallbackQuery) -> None:
    await cb.answer()
    await _show_doctors(cb)


async def _show_doctors(cb: CallbackQuery) -> None:
    docs = bookable_doctors()
    lines = [f"<b>{esc(d.name)}</b>\n<i>{esc(d.specialty)}</i>" for d in docs]
    kb = InlineKeyboardBuilder()
    for d in docs:
        kb.row(InlineKeyboardButton(text=f"🦷 {_short(d.name)}", callback_data=BookCb(a="doc", i=d.idx).pack()))
    kb.row(InlineKeyboardButton(text=texts.BTN_BACK, callback_data=BookCb(a="home").pack()))
    kb.row(InlineKeyboardButton(text=texts.BTN_BACK_MENU, callback_data=MenuCb(a="home").pack()))
    await show(cb, texts.BOOK_DOCTORS_TITLE + "\n\n" + "\n\n".join(lines), kb.as_markup())


@router.callback_query(BookCb.filter(F.a == "doc"))
@router.callback_query(DoctorCb.filter(F.a == "book"))  # кнопка зі старих повідомлень «Наші лікарі»
async def book_doctor(cb: CallbackQuery, callback_data: BookCb | DoctorCb) -> None:
    await cb.answer()
    d = _doctor(callback_data.i)
    if d is None:
        await _show_doctors(cb)
        return
    kb = InlineKeyboardBuilder()
    kb.row(InlineKeyboardButton(text=texts.BTN_BOOK_TO_DOCTOR, callback_data=BookCb(a="kind", i=d.idx, k="v").pack()))
    kb.row(InlineKeyboardButton(text=texts.BTN_BOOK_DOCTOR_CONSULT, callback_data=BookCb(a="kind", i=d.idx, k="c").pack()))
    kb.row(InlineKeyboardButton(text="↩️ До списку лікарів", callback_data=BookCb(a="docs").pack()))
    kb.row(InlineKeyboardButton(text=texts.BTN_BACK_MENU, callback_data=MenuCb(a="home").pack()))
    await show(cb, f"<b>{esc(d.name)}</b>\n<i>{esc(d.specialty)}</i>", kb.as_markup())


@router.callback_query(BookCb.filter(F.a == "kind"))
async def book_contact_way(cb: CallbackQuery, callback_data: BookCb, state: FSMContext) -> None:
    """«Як вам зручніше продовжити спілкування?» Сюди ж повертає «Назад» із введення номера."""
    await cb.answer()
    await state.set_state(None)
    i, k = callback_data.i, callback_data.k if callback_data.k in ("c", "v") else "c"
    kb = InlineKeyboardBuilder()
    kb.row(InlineKeyboardButton(text=texts.BTN_CONTACT_CALL, callback_data=BookCb(a="how", i=i, k=k, m="call").pack()))
    kb.row(InlineKeyboardButton(text=texts.BTN_CONTACT_CHAT, callback_data=BookCb(a="how", i=i, k=k, m="chat").pack()))
    back = BookCb(a="doc", i=i) if _doctor(i) else BookCb(a="home")
    kb.row(InlineKeyboardButton(text=texts.BTN_BACK, callback_data=back.pack()))
    kb.row(InlineKeyboardButton(text=texts.BTN_BACK_MENU, callback_data=MenuCb(a="home").pack()))
    await show(cb, f"{_request_title(i, k)}\n\n{texts.BOOK_CONTACT_ASK}", kb.as_markup())
    await restore_reply_kb(cb.bot, cb.from_user.id, state)


def _phone_kb(i: int, k: str) -> InlineKeyboardMarkup:
    """Під проханням про номер: передумати й обрати чат або повернутися на крок назад."""
    kb = InlineKeyboardBuilder()
    kb.row(InlineKeyboardButton(text=texts.BTN_CONTACT_CHAT, callback_data=BookCb(a="how", i=i, k=k, m="chat").pack()))
    kb.row(InlineKeyboardButton(text=texts.BTN_BACK, callback_data=BookCb(a="kind", i=i, k=k).pack()))
    kb.row(InlineKeyboardButton(text=texts.BTN_BACK_MENU, callback_data=MenuCb(a="home").pack()))
    return kb.as_markup()


def _request_title(i: int, k: str) -> str:
    d = _doctor(i)
    if d is None:
        return "💬 <b>Консультація</b> — допоможемо обрати лікаря"
    what = "Консультація" if k == "c" else "Запис до лікаря"
    return f"🗓 <b>{what}</b>: {esc(d.name)}"


async def _known_phone(session: AsyncSession, tg_user: TgUser) -> str | None:
    if tg_user.phone_verified:
        return tg_user.phone_verified
    return await session.scalar(
        select(CcPatient.phone).join(PatientLink, PatientLink.patient_id == CcPatient.patient_id)
        .where(PatientLink.tg_user_id == tg_user.tg_user_id, PatientLink.status == "confirmed",
               CcPatient.phone.is_not(None)).limit(1))


@router.callback_query(BookCb.filter(F.a == "how"))
async def book_how(cb: CallbackQuery, callback_data: BookCb, session: AsyncSession, state: FSMContext,
                   tg_user: TgUser) -> None:
    i, k, m = callback_data.i, callback_data.k, callback_data.m
    if m == "call":
        phone = await _known_phone(session, tg_user)
        if phone is None:
            await cb.answer()
            await state.set_state(BookSt.phone)
            await state.update_data(book={"i": i, "k": k}, phone_kb=True)
            await show(cb, texts.BOOK_PHONE_ASK, _phone_kb(i, k))
            await cb.bot.send_message(cb.from_user.id, "👇", reply_markup=keyboards.reply_share_phone())
            return
    else:
        phone = None
    sent = await _submit(session, cb.bot, tg_user, i, k, m, phone)
    await cb.answer(None if sent[0] else "Запит уже передано 🩷")
    await state.set_state(None)
    await show(cb, sent[1], keyboards.back_to_menu())
    await restore_reply_kb(cb.bot, cb.from_user.id, state)


@router.message(BookSt.phone, F.contact)
async def book_phone_contact(message: Message, session: AsyncSession, state: FSMContext, tg_user: TgUser,
                             staff: Staff | None) -> None:
    contact = message.contact
    phone = normalize_phone(contact.phone_number) or contact.phone_number
    if contact.user_id == message.from_user.id:
        tg_user.phone_verified = phone
    await _finish_with_phone(message, session, state, tg_user, staff, phone)


@router.message(BookSt.phone, F.text, ~F.text.startswith("/"), F.text != texts.MENU_BUTTON)
async def book_phone_text(message: Message, session: AsyncSession, state: FSMContext, tg_user: TgUser,
                          staff: Staff | None) -> None:
    phone = normalize_phone(message.text)
    if not phone or not 11 <= len(phone) <= 13:
        data = (await state.get_data()).get("book") or {}
        await message.answer(texts.BOOK_PHONE_BAD, reply_markup=_phone_kb(int(data.get("i", -1)), str(data.get("k", "c"))))
        return
    await _finish_with_phone(message, session, state, tg_user, staff, phone)


async def _finish_with_phone(message: Message, session: AsyncSession, state: FSMContext, tg_user: TgUser,
                             staff: Staff | None, phone: str) -> None:
    data = (await state.get_data()).get("book") or {}
    await state.update_data(phone_kb=False)
    await state.set_state(None)
    _, reply = await _submit(session, message.bot, tg_user, int(data.get("i", -1)), str(data.get("k", "c")), "call", phone)
    await message.answer(reply, reply_markup=keyboards.reply_main())
    await send_main_menu(message, session, state, staff, edit=False)


async def _submit(session: AsyncSession, bot, tg_user: TgUser, i: int, k: str, m: str,
                  phone: str | None) -> tuple[bool, str]:
    """Створює звернення у відділ турботи. Повертає (чи створено нове, текст для пацієнта)."""
    d = _doctor(i)
    if d is None:
        head, topic = "🗓 Запит на консультацію (допомогти обрати лікаря)", "Консультація: обрати лікаря"
    elif k == "c":
        head, topic = f"🗓 Запит на консультацію у лікаря: {d.name} ({d.specialty})", f"Консультація: {d.name}"
    else:
        head, topic = f"🗓 Запис до лікаря: {d.name} ({d.specialty})", f"Запис до лікаря: {d.name}"
    how = f"📞 Зателефонувати: +{phone}" if m == "call" and phone else "💬 Написати в цьому чаті"
    text = f"{head}\nЯк зручніше продовжити спілкування: {how}"
    intake = await support.patient_message(session, bot, tg_user, text, topic_hint=topic)
    events.track(session, "booking.request", tg_user_id=tg_user.tg_user_id, kind="consult" if d is None or k == "c" else "doctor",
                 doctor=d.name if d else None, via=m)
    reply = texts.BOOK_CONSULT_SENT if d is None or k == "c" else texts.BOOK_DOCTOR_SENT
    if intake.offhours_text:
        reply += f"\n\n{intake.offhours_text}"
    return intake.message_id is not None, reply

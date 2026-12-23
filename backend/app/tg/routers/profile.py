"""👤 Підключити мій профіль / Мій профіль (бік пацієнта)."""
from __future__ import annotations

import logging

from aiogram import F, Router
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, InlineKeyboardButton, Message
from aiogram.utils.keyboard import InlineKeyboardBuilder
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import CcPatient, PatientLink, Staff, TgUser
from app.services import consents, linking, runtime
from app.services.cliniccards import ClinicCardsError, get_cc
from app.services.cliniccards.schemas import normalize_phone
from app.services.notify import notify_staff
from app.services.staff import fallback_recipients
from app.services.support import esc
from app.services.users import confirmed_links
from app.tg import keyboards, texts
from app.tg.callbacks import LinkReqCb, MenuCb, ProfileCb
from app.tg.ui import restore_reply_kb, send_main_menu, show

log = logging.getLogger("profile")
router = Router(name="profile")
router.message.filter(F.chat.type == "private")


async def _profile_screen(cb: CallbackQuery, session: AsyncSession, state: FSMContext) -> None:
    user_id = cb.from_user.id
    links = await confirmed_links(session, user_id)
    if links:
        lines = []
        for link, patient in links:
            name = patient.short_name if patient else f"картка {link.patient_id}"
            role = " (дитина / підопічний)" if link.relation == "guardian" else ""
            lines.append(f"• {esc(name)}{role}")
        marketing = await consents.has(session, user_id, "marketing")
        kb = InlineKeyboardBuilder()
        kb.row(InlineKeyboardButton(text=texts.MARKETING_ON if marketing else texts.MARKETING_OFF,
                                    callback_data=ProfileCb(a="mkt", v="0" if marketing else "1").pack()))
        kb.row(InlineKeyboardButton(text="➕ Підключити ще картку", callback_data=ProfileCb(a="add").pack()))
        kb.row(InlineKeyboardButton(text="🔌 Від'єднати картку", callback_data=ProfileCb(a="unlink_ask").pack()))
        kb.row(InlineKeyboardButton(text=texts.BTN_BACK, callback_data=MenuCb(a="visits").pack()))
        kb.row(InlineKeyboardButton(text=texts.BTN_BACK_MENU, callback_data=MenuCb(a="home").pack()))
        text = ("👤 <b>Мій профіль</b>\n\nПідключені картки:\n" + "\n".join(lines) +
                "\n\n<i>Новини та акції — окремо від сервісних повідомлень про візити. Їх можна ввімкнути чи вимкнути будь-коли.</i>")
        await show(cb, text, kb.as_markup())
        await restore_reply_kb(cb.bot, user_id, state)
        return
    if await linking.open_request(session, user_id):
        await show(cb, texts.CONNECT_PENDING, keyboards.back_to(MenuCb(a="visits").pack()))
        return
    await _ask_phone(cb, state, back="visits")


async def ask_phone_message(message: Message, state: FSMContext) -> None:
    """Прийшли з кабінету за посиланням ?start=connect: просимо номер новим повідомленням."""
    await state.update_data(phone_kb=True)
    await message.answer(texts.CONNECT_INTRO, reply_markup=keyboards.reply_share_phone())


async def _ask_phone(cb: CallbackQuery, state: FSMContext, *, back: str) -> None:
    await show(cb, texts.CONNECT_INTRO, keyboards.back_to(MenuCb(a=back).pack()))
    await state.update_data(phone_kb=True)
    await cb.bot.send_message(cb.from_user.id, "Натисніть кнопку нижче 👇", reply_markup=keyboards.reply_share_phone())


@router.callback_query(MenuCb.filter(F.a == "profile"))
async def profile(cb: CallbackQuery, session: AsyncSession, state: FSMContext) -> None:
    await cb.answer()
    await _profile_screen(cb, session, state)


@router.callback_query(ProfileCb.filter(F.a == "add"))
async def add_card(cb: CallbackQuery, state: FSMContext) -> None:
    await cb.answer()
    await _ask_phone(cb, state, back="profile")


@router.message(F.contact)
async def got_contact(message: Message, session: AsyncSession, state: FSMContext, tg_user: TgUser,
                      staff: Staff | None) -> None:
    contact = message.contact
    if contact.user_id != message.from_user.id:
        await message.answer(texts.CONTACT_NOT_OWN, reply_markup=keyboards.reply_share_phone())
        return
    phone = normalize_phone(contact.phone_number) or contact.phone_number
    tg_user.phone_verified = phone
    await state.update_data(phone_kb=False)
    try:
        req = await linking.request_by_phone(session, get_cc(), tg_user.tg_user_id, phone)
    except ClinicCardsError as exc:
        log.warning("Phone lookup in ClinicCards failed: %s", exc)
        req = await linking.request_by_phone(session, _NoCc(), tg_user.tg_user_id, phone)
    cands = await linking.candidates(session, req)
    already = {link.patient_id for link, _ in await confirmed_links(session, tg_user.tg_user_id)}
    if runtime.flag("phone_autoconfirm_single") and len(cands) == 1 and not already:
        await linking.confirm_link(session, cands[0].patient_id, tg_user.tg_user_id, relation="self",
                                          source="phone", staff_tg_id=None, request_id=req.id)
        req.status = "done"
        await message.answer(texts.LINK_CONFIRMED.format(name=esc(cands[0].short_name)), reply_markup=keyboards.reply_main())
    else:
        await message.answer(texts.CONNECT_REQUEST_SENT, reply_markup=keyboards.reply_main())
        kb = InlineKeyboardBuilder()
        kb.button(text="🔎 Розглянути запит", callback_data=LinkReqCb(a="open", r=req.id))
        body = (f"🔗 <b>Запит на підключення профілю</b>\n👤 {esc(tg_user.display_name)}"
                f"{' (@' + esc(tg_user.username) + ')' if tg_user.username else ''}\n📞 +{esc(phone)}\n"
                f"Збігів у ClinicCards: {len(cands)}")
        recipients = [x.tg_user_id for x in await fallback_recipients(session)]
        await notify_staff(message.bot, session, f"link:{req.id}:{len(cands)}", recipients, body, kb.as_markup())
    await send_main_menu(message, session, state, staff, edit=False)


class _NoCc:
    """Якщо ClinicCards недоступний — шукаємо лише в дзеркалі; рецепція розбереться."""

    async def find_patients_by_phone(self, phone: str):
        return []


@router.callback_query(ProfileCb.filter(F.a == "mkt"))
async def set_marketing(cb: CallbackQuery, callback_data: ProfileCb, session: AsyncSession, state: FSMContext) -> None:
    on = callback_data.v == "1"
    if callback_data.v in ("0", "1") and await consents.has(session, cb.from_user.id, "marketing") != on:
        await consents.record(session, cb.from_user.id, "marketing", on, "bot", actor_tg_id=cb.from_user.id)
        await cb.answer("Новини та акції увімкнено 🩷" if on else "Новини та акції вимкнено")
    else:
        await cb.answer()
    await _profile_screen(cb, session, state)


@router.callback_query(ProfileCb.filter(F.a == "unlink_ask"))
async def unlink_ask(cb: CallbackQuery, session: AsyncSession) -> None:
    await cb.answer()
    kb = InlineKeyboardBuilder()
    for link, patient in await confirmed_links(session, cb.from_user.id):
        name = patient.short_name if patient else link.patient_id
        kb.row(InlineKeyboardButton(text=f"🔌 {name}", callback_data=ProfileCb(a="unlink", v=link.patient_id).pack()))
    kb.row(InlineKeyboardButton(text=texts.BTN_BACK, callback_data=MenuCb(a="profile").pack()))
    await show(cb, "Яку картку від'єднати від цього Telegram? Нагадування про її візити більше не надходитимуть.", kb.as_markup())


@router.callback_query(ProfileCb.filter(F.a.in_({"unlink", "notme"})))
async def unlink(cb: CallbackQuery, callback_data: ProfileCb, session: AsyncSession, state: FSMContext,
                 tg_user: TgUser) -> None:
    link = await session.scalar(select(PatientLink).where(
        PatientLink.tg_user_id == cb.from_user.id, PatientLink.patient_id == callback_data.v,
        PatientLink.status == "confirmed"))
    if link is None:
        await cb.answer("Цю картку вже від'єднано")
        return
    await linking.revoke_link(session, link, cb.from_user.id)
    await cb.answer("Картку від'єднано")
    if callback_data.a == "notme":
        patient = await session.get(CcPatient, link.patient_id)
        recipients = [x.tg_user_id for x in await fallback_recipients(session)]
        if link.confirmed_by:
            recipients.append(link.confirmed_by)
        await notify_staff(cb.bot, session, f"notme:{link.id}", recipients,
                           f"⚠️ Пацієнт натиснув «Це не я» після підключення.\n👤 {esc(tg_user.display_name)} → картка "
                           f"{esc(patient.full_name if patient else link.patient_id)}. Прив'язку скасовано.")
        await show(cb, texts.NOT_ME_DONE, keyboards.back_to_menu())
        return
    await _profile_screen(cb, session, state)

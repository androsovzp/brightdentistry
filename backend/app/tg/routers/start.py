"""Start, /menu, «🏠 Головне меню», /myid, deep link із запрошенням, блокування бота."""
from __future__ import annotations

from aiogram import F, Router
from aiogram.filters import KICKED, MEMBER, ChatMemberUpdatedFilter, Command, CommandObject, CommandStart
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, ChatMemberUpdated, InlineKeyboardButton, InlineKeyboardMarkup, Message
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc
from app.db.models import CcPatient, Staff, SupportDialog, TgUser
from app.services import cabinet, events, linking, panel, threads, traffic
from app.services import staff as staff_svc
from app.services.notify import notify_staff
from app.services.staff import active_staff
from app.services.support import esc
from app.tg import keyboards, texts
from app.tg.callbacks import MenuCb, ProfileCb
from app.tg.ui import send_main_menu

router = Router(name="start")
router.message.filter(F.chat.type == "private")
router.my_chat_member.filter(F.chat.type == "private")  # бот є і в групі замовлень


@router.message(CommandStart(deep_link=True))
async def start_deep_link(message: Message, command: CommandObject, session: AsyncSession, state: FSMContext,
                          staff: Staff | None, tg_user: TgUser) -> None:
    payload = command.args or ""
    if payload == panel.START_PAYLOAD:
        from app.tg.routers.admin.panel import send_login

        await send_login(message, session, staff)
        return
    if payload == cabinet.START_PAYLOAD:
        from app.tg.routers.cabinet import send_login as send_cabinet_login

        await state.set_state(None)
        await send_cabinet_login(message, session)
        return
    if payload == cabinet.CONNECT_PAYLOAD:
        from app.tg.routers.profile import ask_phone_message

        await state.set_state(None)
        await ask_phone_message(message, state)
        return
    dialog_id = payload.removeprefix(threads.START_PREFIX)
    if staff and payload != dialog_id and dialog_id.isdecimal() and len(dialog_id) < 10:
        from app.tg.routers.admin.messages import render_dialog

        if dialog := await session.get(SupportDialog, int(dialog_id)):
            await state.set_state(None)
            await render_dialog(message, session, dialog, staff)
            return
    if payload.startswith(staff_svc.STAFF_INVITE_PREFIX):
        member, token = await staff_svc.consume_staff_invite(session, payload, tg_user)
        if member is None:
            await message.answer("Це запрошення вже використане або застаріло. Попросіть головного адміністратора створити нове.")
        elif token is None:
            await message.answer("Ви вже в команді Bright 🩷 Адмінка: /admin")
        else:
            from app.tg.routers.admin.settings import welcome_new_staff

            role = "головний адміністратор" if member.is_head else "адміністратор"
            await message.answer(f"✅ Вітаємо в команді Bright! Ви — {role}.\nВаше ім'я в адмінці: <b>{esc(member.signature)}</b>.\n"
                                 "Адмінка відкривається командою /admin або кнопкою «⚙️ Адмінка» в меню.")
            await welcome_new_staff(message.bot, session, member, token.created_by)
            staff = member
        await send_main_menu(message, session, state, staff, edit=False)
        return
    if payload.startswith(linking.INVITE_PREFIX):
        await traffic.record_entry(session, tg_user, code="invite")  # сам токен у журнал не пишемо
        await message.answer(texts.GREETING, reply_markup=keyboards.reply_main())
        link = await linking.consume_invite(session, payload, message.from_user.id)
        if link is None:
            await message.answer(texts.INVITE_INVALID)
        else:
            patient = await session.get(CcPatient, link.patient_id)
            name = patient.short_name if patient else "ваша картка"
            kb = InlineKeyboardMarkup(inline_keyboard=[[
                InlineKeyboardButton(text=texts.BTN_NOT_ME, callback_data=ProfileCb(a="notme", v=link.patient_id).pack())]])
            await message.answer(texts.LINK_CONFIRMED.format(name=esc(name)), reply_markup=kb)
            heads = [s.tg_user_id for s in await active_staff(session) if s.is_head]
            if link.confirmed_by:
                heads.append(link.confirmed_by)
            await notify_staff(message.bot, session, f"invite_used:{link.id}:{int(link.confirmed_at.timestamp())}", heads,
                               f"🔗 Пацієнт відкрив запрошення й підключив бота: <b>{esc(name)}</b> ({esc(tg_user.display_name)})")
        await send_main_menu(message, session, state, staff, edit=False)
        return
    await traffic.record_entry(session, tg_user, payload)
    await _greet(message, session, state, staff)


@router.message(CommandStart())
async def start(message: Message, session: AsyncSession, state: FSMContext, staff: Staff | None, tg_user: TgUser) -> None:
    await traffic.record_entry(session, tg_user)  # старт без мітки — «Невідомо», не «Прямий перехід»
    await _greet(message, session, state, staff)


async def _greet(message: Message, session: AsyncSession, state: FSMContext, staff: Staff | None) -> None:
    await state.clear()
    await message.answer(texts.GREETING, reply_markup=keyboards.reply_main())
    await send_main_menu(message, session, state, staff, edit=False)


@router.message(Command("menu"))
@router.message(F.text == texts.MENU_BUTTON)
async def menu(message: Message, session: AsyncSession, state: FSMContext, staff: Staff | None) -> None:
    """Повернення в меню закриває поточне введення без надсилання."""
    await send_main_menu(message, session, state, staff, edit=False)


@router.message(Command("myid"))
async def my_id(message: Message) -> None:
    await message.answer(f"Ваш Telegram ID: <code>{message.from_user.id}</code>")


@router.callback_query(MenuCb.filter(F.a == "home"))
async def menu_cb(cb: CallbackQuery, session: AsyncSession, state: FSMContext, staff: Staff | None) -> None:
    await cb.answer()
    await send_main_menu(cb, session, state, staff)


@router.my_chat_member(ChatMemberUpdatedFilter(member_status_changed=KICKED))
async def blocked(event: ChatMemberUpdated, session: AsyncSession) -> None:
    await session.execute(update(TgUser).where(TgUser.tg_user_id == event.from_user.id).values(blocked_at=now_utc()))
    events.track(session, "bot.blocked", tg_user_id=event.from_user.id)


@router.my_chat_member(ChatMemberUpdatedFilter(member_status_changed=MEMBER))
async def unblocked(event: ChatMemberUpdated, session: AsyncSession) -> None:
    await session.execute(update(TgUser).where(TgUser.tg_user_id == event.from_user.id).values(blocked_at=None))
    events.track(session, "bot.unblocked", tg_user_id=event.from_user.id)

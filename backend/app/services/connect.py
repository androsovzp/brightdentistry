"""Підключення картки за номером, який людина передала Telegram: спільне для бота й кабінету."""
from __future__ import annotations

import logging

from aiogram import Bot
from aiogram.utils.keyboard import InlineKeyboardBuilder
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import CcPatient, TgUser
from app.services import linking, runtime
from app.services.cliniccards import ClinicCardsError, ClinicCardsPort
from app.services.notify import notify_staff
from app.services.staff import fallback_recipients
from app.services.support import esc
from app.services.users import confirmed_links
from app.tg.callbacks import LinkReqCb

log = logging.getLogger("profile")


class _NoCc:
    """Якщо ClinicCards недоступний — шукаємо лише в дзеркалі; відділ турботи розбереться."""

    async def find_patients_by_phone(self, phone: str):
        return []


async def by_phone(session: AsyncSession, bot: Bot | None, cc: ClinicCardsPort, user: TgUser, phone: str) -> CcPatient | None:
    """Повертає картку, якщо її підключено одразу; None — запит чекає на адміністратора."""
    try:
        req = await linking.request_by_phone(session, cc, user.tg_user_id, phone)
    except ClinicCardsError as exc:
        log.warning("Phone lookup in ClinicCards failed: %s", exc)
        req = await linking.request_by_phone(session, _NoCc(), user.tg_user_id, phone)
    cands = await linking.candidates(session, req)
    if runtime.flag("phone_autoconfirm_single") and len(cands) == 1 and not await confirmed_links(session, user.tg_user_id):
        await linking.confirm_link(session, cands[0].patient_id, user.tg_user_id, relation="self", source="phone", staff_tg_id=None,
                                   request_id=req.id)
        req.status = "done"
        return cands[0]
    kb = InlineKeyboardBuilder()
    kb.button(text="🔎 Розглянути запит", callback_data=LinkReqCb(a="open", r=req.id))
    body = (f"🔗 <b>Запит на підключення профілю</b>\n👤 {esc(user.display_name)}"
            f"{' (@' + esc(user.username) + ')' if user.username else ''}\n📞 +{esc(phone)}\n"
            f"Збігів у ClinicCards: {len(cands)}")
    recipients = [x.tg_user_id for x in await fallback_recipients(session)]
    await notify_staff(bot, session, f"link:{req.id}:{len(cands)}", recipients, body, kb.as_markup())
    return None

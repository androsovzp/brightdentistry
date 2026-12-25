"""Єдина точка надсилання повідомлень пацієнтам і службових сповіщень працівникам."""
from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any, Literal

from aiogram import Bot
from aiogram.exceptions import TelegramAPIError, TelegramForbiddenError
from aiogram.types import InlineKeyboardMarkup
from sqlalchemy import ColumnElement, true, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc
from app.db.helpers import insert_ignore
from app.db.models import PatientLink, StaffNotification, TgUser
from app.services import consents, runtime

log = logging.getLogger("notify")

Purpose = Literal["reply", "service", "marketing"]


@dataclass
class SendResult:
    ok: bool
    message_id: int | None = None
    error: str | None = None
    message: Any = None  # що повернув Telegram: звідси беремо опис надісланого файлу


def describe_error(exc: Exception) -> str:
    if isinstance(exc, TelegramForbiddenError):
        return "Пацієнт заблокував бота або видалив чат"
    msg = getattr(exc, "message", None) or str(exc)
    return f"Telegram: {msg}"[:250]


def pilot_blocked(tg_user_id: int) -> str | None:
    """Поки бот у тестовому режимі, з власної ініціативи він пише лише акаунтам з allowlist."""
    if runtime.flag("patient_send_restricted") and tg_user_id not in runtime.testers():
        return "Пілот: акаунт не в PATIENT_SEND_ALLOWLIST"
    return None


def pilot_links() -> ColumnElement[bool]:
    """Умова для вибірок розсилки: у тестовому режимі — лише прив'язки акаунтів з allowlist."""
    return PatientLink.tg_user_id.in_(runtime.testers()) if runtime.flag("patient_send_restricted") else true()


async def may_message(session: AsyncSession, tg_user_id: int, purpose: Purpose) -> str | None:
    """None — можна; інакше — причина, чому не можна."""
    if purpose == "reply":
        return None
    if blocked := pilot_blocked(tg_user_id):
        return blocked
    kind = "marketing" if purpose == "marketing" else "service"
    if not await consents.has(session, tg_user_id, kind):
        return "Немає згоди на сервісні повідомлення" if kind == "service" else "Немає згоди на новини та акції"
    user = await session.get(TgUser, tg_user_id)
    if user is None:
        return "Людина ще не запускала бота"
    if user.blocked_at:
        return "Пацієнт заблокував бота"
    return None


async def send_to_patient(bot: Bot, session: AsyncSession, tg_user_id: int, text: str,
                          reply_markup: InlineKeyboardMarkup | None = None, purpose: Purpose = "reply",
                          send: Callable[[], Awaitable[Any]] | None = None) -> SendResult:
    """send — надіслати не text, а щось інше (фото, документ, голосове); помилки обробляються так само."""
    reason = await may_message(session, tg_user_id, purpose)
    if reason:
        return SendResult(False, error=reason)
    try:
        msg = await (send() if send else bot.send_message(tg_user_id, text, reply_markup=reply_markup))
        return SendResult(True, message_id=msg.message_id, message=msg)
    except TelegramAPIError as exc:
        if isinstance(exc, TelegramForbiddenError):
            await session.execute(update(TgUser).where(TgUser.tg_user_id == tg_user_id).values(blocked_at=now_utc()))
        log.warning("Send to patient failed: %s", exc.__class__.__name__)
        return SendResult(False, error=describe_error(exc))


async def notify_staff(bot: Bot | None, session: AsyncSession, idem_key: str, staff_tg_ids: list[int], text: str,
                       reply_markup: InlineKeyboardMarkup | None = None) -> int:
    """Службове сповіщення. Повторний виклик з тим самим idem_key нічого не надсилає. Повертає кількість надісланих."""
    if bot is None:  # BOT_RUN_MODE=off
        return 0
    sent = 0
    for tg_id in dict.fromkeys(staff_tg_ids):
        row_id = await insert_ignore(session, StaffNotification, {"idem_key": idem_key[:96], "staff_tg_id": tg_id},
                                     ["idem_key", "staff_tg_id"])
        if row_id is None:
            continue
        values: dict = {}
        try:
            msg = await bot.send_message(tg_id, text, reply_markup=reply_markup)
            values["tg_message_id"] = msg.message_id
            sent += 1
        except TelegramAPIError as exc:
            values["error"] = describe_error(exc)
            log.warning("Staff notification to %s failed: %s", tg_id, exc.__class__.__name__)
        await session.execute(update(StaffNotification).where(StaffNotification.id == row_id).values(**values))
    return sent

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from typing import Any

from aiogram import BaseMiddleware
from aiogram.types import TelegramObject, Update

from app.db.session import current_session, get_sessionmaker
from app.services import events
from app.services.staff import fill_name, get_staff_by_tg
from app.services.users import upsert_tg_user

log = logging.getLogger("bot")


class DbSessionMiddleware(BaseMiddleware):
    """Одна сесія БД на апдейт: commit після успішної обробки, rollback при помилці."""

    async def __call__(self, handler: Callable[[TelegramObject, dict[str, Any]], Awaitable[Any]],
                       event: TelegramObject, data: dict[str, Any]) -> Any:
        async with get_sessionmaker()() as session:
            data["session"] = session
            token = current_session.set(session)
            try:
                result = await handler(event, data)
                await session.commit()
                return result
            except Exception:
                await session.rollback()
                raise
            finally:
                current_session.reset(token)


class AppContextMiddleware(BaseMiddleware):
    """Записує користувача приватного чату й додає в обробники `tg_user` і `staff` (None для пацієнтів)."""

    async def __call__(self, handler: Callable[[TelegramObject, dict[str, Any]], Awaitable[Any]],
                       event: TelegramObject, data: dict[str, Any]) -> Any:
        user = data.get("event_from_user")
        chat = data.get("event_chat")
        session = data.get("session")
        data["tg_user"] = None
        data["staff"] = None
        if user and session is not None and not user.is_bot and (chat is None or chat.type == "private"):
            if isinstance(event, Update) and event.my_chat_member is not None:
                return await handler(event, data)
            data["tg_user"] = await upsert_tg_user(session, user)
            data["staff"] = await get_staff_by_tg(session, user.id)
            if data["staff"] is not None:
                fill_name(data["staff"], data["tg_user"])
            _track(session, event, data, user.id)
        return await handler(event, data)


def _track(session: Any, event: TelegramObject, data: dict[str, Any], tg_id: int) -> None:
    """Для статистики: яка кнопка чи який тип повідомлення, без змісту (services/events.py)."""
    if not isinstance(event, Update):
        return
    if event.callback_query is not None:
        name, props = "bot.tap", events.tap_props(event.callback_query.data or "")
    elif event.message is not None:
        name, props = "bot.msg", events.message_props(event.message)
    else:
        return
    staff = data.get("staff")
    state = data.get("raw_state")
    events.track(session, name, tg_user_id=tg_id, staff_id=staff.id if staff else None,
                 state=state[:64] if isinstance(state, str) else None, **props)

"""Bot і Dispatcher (singleton), обробка webhook у фоні — патерн із Mental Clinic."""
from __future__ import annotations

import asyncio
import logging
from collections import OrderedDict
from typing import Any
from urllib.parse import urlsplit

from aiogram import Bot, Dispatcher
from aiogram.client.default import DefaultBotProperties
from aiogram.enums import ParseMode
from aiogram.fsm.storage.memory import SimpleEventIsolation
from aiogram.types import Update

from app.config import get_settings
from app.tg.fsm_storage import SqlStorage
from app.tg.middlewares import AppContextMiddleware, DbSessionMiddleware

log = logging.getLogger("bot")

_BOT: Bot | None = None
_DP: Dispatcher | None = None

ALLOWED_UPDATES = ["message", "edited_message", "callback_query", "my_chat_member"]


def get_bot() -> Bot:
    global _BOT
    if _BOT is None:
        token = get_settings().bright_bot_token
        if not token:
            raise RuntimeError("BRIGHT_BOT_TOKEN не задано")
        _BOT = Bot(token=token, default=DefaultBotProperties(parse_mode=ParseMode.HTML))
    return _BOT


def bot_or_none() -> Bot | None:
    """None — Telegram вимкнено (BOT_RUN_MODE=off)."""
    return None if get_settings().bot_run_mode == "off" else get_bot()


def set_bot(bot: Bot | None) -> None:
    """Для тестів."""
    global _BOT
    _BOT = bot


def build_dispatcher() -> Dispatcher:
    from app.tg.routers import admin, booking, cabinet, feedback, info, patient_flows, profile, start, support, threads, visits

    # Апдейти однієї людини обробляються по черзі (подвійне натискання не дає гонки), різних — паралельно
    dp = Dispatcher(storage=SqlStorage(), events_isolation=SimpleEventIsolation())
    dp.update.outer_middleware(DbSessionMiddleware())
    dp.update.outer_middleware(AppContextMiddleware())
    # Порядок важливий: перший роутер із відповідним обробником отримує апдейт
    for r in (threads.router, start.router, cabinet.router, admin.router, info.router, booking.router, profile.router, visits.router, patient_flows.router,
              feedback.router, support.router):
        dp.include_router(r)
    return dp


def get_dispatcher() -> Dispatcher:
    global _DP
    if _DP is None:
        _DP = build_dispatcher()
    return _DP


def reset_dispatcher() -> None:
    """Для тестів: від'єднує модульні роутери, щоб зібрати диспетчер наново."""
    global _DP
    if _DP is not None:
        for r in list(_DP.sub_routers):
            r._parent_router = None
        _DP.sub_routers.clear()
    _DP = None


async def process_update(data: dict) -> None:
    try:
        await get_dispatcher().feed_update(get_bot(), Update.model_validate(data))
    except Exception:
        # Webhook уже відповів 200 (інакше Telegram повторює апдейт) — traceback єдиний слід
        log.exception("Error processing update")


_BACKGROUND: set[asyncio.Task] = set()
_RECENT_IDS: OrderedDict[int, None] = OrderedDict()


def schedule_update(data: Any) -> bool:
    """Обробка у фоні; повтори від Telegram (той самий update_id) відсіюються."""
    if not isinstance(data, dict):
        raise ValueError("Telegram update must be a JSON object")
    update_id = data.get("update_id")
    if update_id is not None:
        if update_id in _RECENT_IDS:
            return False
        _RECENT_IDS[update_id] = None
        while len(_RECENT_IDS) > 2000:
            _RECENT_IDS.popitem(last=False)
    task = asyncio.get_running_loop().create_task(process_update(data))
    _BACKGROUND.add(task)
    task.add_done_callback(_BACKGROUND.discard)
    return True


async def drain(timeout: float = 25.0) -> int:
    pending = list(_BACKGROUND)
    if not pending:
        return 0
    _done, not_done = await asyncio.wait(pending, timeout=timeout)
    return len(not_done)


async def setup_webhook(url: str, secret: str) -> None:
    # drop_pending_updates=False: повідомлення пацієнтів під час деплою не губляться
    await get_bot().set_webhook(url=url, secret_token=secret or None, allowed_updates=ALLOWED_UPDATES,
                                drop_pending_updates=False)
    log.info("Webhook set to %s", url)


async def ensure_no_webhook() -> None:
    """Бот із webhook уже працює на сервері. Polling відключив би його там, тож локальний запуск зупиняємо."""
    info = await get_bot().get_webhook_info()
    if info.url:
        raise RuntimeError(f"Цей бот уже працює через webhook ({urlsplit(info.url).hostname}). Для локального запуску потрібен "
                           "токен окремого тестового бота. Якщо це він і є, спершу викличте deleteWebhook.")


async def close_bot() -> None:
    global _BOT
    if _BOT is not None:
        await _BOT.session.close()
    _BOT = None

"""FastAPI: GET /health, POST /tg/webhook, POST /api/orders, /api/panel/*, /api/cabinet/*. Запуск на Render: uvicorn app.main:app."""
from __future__ import annotations

import asyncio
import contextlib
import hmac
import json
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Header, HTTPException, Request

from app.api import cabinet as cabinet_api
from app.api import (
    cabinet_messages,
    panel_audit,
    panel_calls,
    panel_dialogs,
    panel_orders,
    panel_patients,
    panel_plans,
    panel_settings,
    panel_sources,
    panel_stats,
    panel_surveys,
    panel_texts,
)
from app.api import orders as orders_api
from app.api import panel as panel_api
from app.config import get_settings
from app.db.session import create_all, dispose_engine, session_scope
from app.services import runtime, texts_store, threads
from app.services.cliniccards import close_cc, get_cc
from app.services.staff import seed_staff
from app.services.traffic import seed_sources
from app.tg import dispatcher
from app.tg.profile import setup_bot_profile

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)  # інакше адреси запитів до ClinicCards з телефонами йдуть у журнал
log = logging.getLogger("app")


async def startup() -> None:
    s = get_settings()
    if s.bot_run_mode == "polling":
        await dispatcher.ensure_no_webhook()  # до будь-яких змін у профілі бота
    if s.async_database_url.startswith("sqlite"):
        await create_all()  # локально; на Render схему створює `alembic upgrade head`
    async with session_scope() as session:
        await runtime.load(session)  # налаштування й тексти, змінені в боті
        await texts_store.load(session)
        staff = await seed_staff(session)
        await seed_sources(session)
    if s.bot_run_mode == "off":
        log.warning("BOT_RUN_MODE=off: Telegram і фонові задачі вимкнено, працюють лише API й база")
    else:
        bot = dispatcher.get_bot()
        dispatcher.get_dispatcher()
        await setup_bot_profile(bot, staff)
    log.info("ClinicCards mode: %s", get_cc().mode)


@asynccontextmanager
async def lifespan(app: FastAPI):
    s = get_settings()
    await startup()
    polling_task = None
    if s.bot_run_mode == "webhook":
        if not s.webhook_base:
            raise RuntimeError("PUBLIC_URL / RENDER_EXTERNAL_URL не задано для webhook")
        if not s.webhook_secret:
            raise RuntimeError("WEBHOOK_SECRET обов'язковий у режимі webhook")
        await dispatcher.setup_webhook(f"{s.webhook_base}/tg/webhook", s.telegram_secret)
    elif s.bot_run_mode == "polling":
        bot = dispatcher.get_bot()
        polling_task = asyncio.create_task(
            dispatcher.get_dispatcher().start_polling(bot, allowed_updates=dispatcher.ALLOWED_UPDATES, handle_signals=False))
    scheduler = None
    if s.scheduler_enabled and s.bot_run_mode != "off":  # задачі надсилають повідомлення через бота
        from app.jobs.scheduler import build_scheduler

        scheduler = build_scheduler()
        scheduler.start()
    yield
    if scheduler:
        scheduler.shutdown(wait=False)
    if polling_task:
        await dispatcher.get_dispatcher().stop_polling()
        polling_task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await polling_task
    left = await dispatcher.drain()
    if left:
        log.warning("%d updates did not finish before shutdown", left)
    await threads.drain()
    await dispatcher.close_bot()
    await close_cc()
    await dispose_engine()


app = FastAPI(title="Bright Backend", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(orders_api.router)
app.include_router(panel_api.router)
app.include_router(panel_dialogs.router)
app.include_router(panel_calls.router)
app.include_router(panel_stats.router)
app.include_router(panel_sources.router)
app.include_router(panel_surveys.router)
app.include_router(panel_audit.router)
app.include_router(panel_texts.router)
app.include_router(panel_settings.router)
app.include_router(panel_orders.router)
app.include_router(panel_patients.router)
app.include_router(panel_plans.router)
app.include_router(cabinet_api.router)
app.include_router(cabinet_messages.router)


@app.get("/health")
async def health() -> dict:
    return {"ok": True, "cliniccards": get_cc().mode}


@app.post("/tg/webhook")
async def webhook(request: Request, x_telegram_bot_api_secret_token: str | None = Header(default=None)) -> dict:
    secret = get_settings().telegram_secret
    # Без секрету (локальний polling) endpoint закритий: апдейти приймаються лише від Telegram із правильним заголовком
    if not secret or not hmac.compare_digest(x_telegram_bot_api_secret_token or "", secret):
        raise HTTPException(status_code=403, detail="forbidden")
    try:
        data = json.loads(await request.body())
        dispatcher.schedule_update(data)
    except ValueError:
        raise HTTPException(status_code=400, detail="bad update") from None
    return {"ok": True}

"""Локальний запуск: не чіпає бойового бота й може працювати зовсім без Telegram."""
from __future__ import annotations

import httpx
import pytest

from app.config import Settings, get_settings
from app.main import app, lifespan
from app.tg import dispatcher


async def test_polling_refuses_bot_with_webhook(env):
    env["tg"].webhook_url = "https://bright.example/tg/webhook"
    with pytest.raises(RuntimeError, match="bright.example"):
        async with lifespan(app):
            pass
    # Лише запитали про webhook: ні профіль бота, ні webhook не змінено
    assert [type(r).__name__ for r in env["tg"].requests] == ["GetWebhookInfo"]


async def test_off_mode_works_without_token(env, monkeypatch):
    monkeypatch.setenv("BOT_RUN_MODE", "off")
    monkeypatch.setenv("BRIGHT_BOT_TOKEN", "")
    monkeypatch.setenv("SCHEDULER_ENABLED", "true")
    get_settings.cache_clear()
    dispatcher.set_bot(None)
    async with lifespan(app), httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://bot") as client:
        assert (await client.get("/health")).json() == {"ok": True, "cliniccards": "demo"}
    assert env["tg"].requests == []


def test_blank_ids_mean_not_set(monkeypatch):
    monkeypatch.setenv("BRIGHT_DUTY_ADMIN_ID", "")
    monkeypatch.setenv("ERROR_CHAT_ID", " ")
    s = Settings()
    assert s.bright_duty_admin_id is None and s.error_chat_id is None

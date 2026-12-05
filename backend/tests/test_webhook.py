"""POST /tg/webhook: приймає апдейти лише з правильним секретом; секрет придатний для Telegram."""
from __future__ import annotations

import re

import httpx

from app.config import get_settings
from app.main import app
from app.tg import dispatcher, texts
from tests.conftest import PATIENT, msg_update

RENDER_STYLE_SECRET = "B0jrphAPOY7pg92AN0c9MN4yecczLMdwnx4+kA1K/Uk="  # base64 з + / =, як генерує Render


async def _post(json: dict, header: str | None) -> httpx.Response:
    headers = {"X-Telegram-Bot-Api-Secret-Token": header} if header is not None else {}
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://bot") as client:
        return await client.post("/tg/webhook", json=json, headers=headers)


async def test_webhook_requires_secret(env, monkeypatch):
    monkeypatch.setenv("WEBHOOK_SECRET", RENDER_STYLE_SECRET)
    get_settings.cache_clear()
    secret = get_settings().telegram_secret
    assert re.fullmatch(r"[A-Za-z0-9_-]{1,256}", secret)  # вимога Telegram до secret_token

    upd = msg_update(PATIENT, "/start")
    assert (await _post(upd, None)).status_code == 403
    assert (await _post(upd, RENDER_STYLE_SECRET)).status_code == 403  # сирий секрет не підходить — лише похідний
    ok = await _post(upd, secret)
    assert ok.status_code == 200
    await dispatcher.drain()
    assert any(texts.GREETING.split("\n")[0] in t for t in env["tg"].texts(PATIENT))
    assert (await _post(upd, secret)).status_code == 200  # повтор того самого update_id не обробляється вдруге
    await dispatcher.drain()
    assert sum(texts.GREETING.split("\n")[0] in t for t in env["tg"].texts(PATIENT)) == 1


async def test_webhook_closed_without_secret(env, monkeypatch):
    monkeypatch.delenv("WEBHOOK_SECRET", raising=False)
    get_settings.cache_clear()
    assert (await _post(msg_update(PATIENT, "/start"), "")).status_code == 403

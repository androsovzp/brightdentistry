"""Вхід у вебпанель: код лише працівникам, один раз і ненадовго; сесія вимикається разом із доступом."""
from __future__ import annotations

import re
from datetime import timedelta

import httpx
import pytest
from sqlalchemy import select

from app import dev_login
from app.config import get_settings
from app.db.models import DeepLinkToken, PanelSession, Staff
from app.db.session import session_scope
from app.main import app
from app.tg.callbacks import AdmCb
from tests.conftest import ADMIN, HEAD, PATIENT, cb_update, feed, msg_update

URL = "https://team.example"


@pytest.fixture(autouse=True)
def configured(env, monkeypatch):
    monkeypatch.setenv("PANEL_URL", URL + "/")
    get_settings.cache_clear()


def browser(**kw) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=URL, headers={"X-Panel": "1"}, **kw)


async def code_for(env, uid: int = ADMIN, text: str = "/start panel") -> str:
    env["tg"].clear()
    await feed(env, msg_update(uid, text))
    [message] = env["tg"].sent(uid)
    [code] = re.findall(r"<code>([^<]+)</code>", message.text)
    return code


async def enter(client: httpx.AsyncClient, code: str) -> httpx.Response:
    return await client.post("/api/panel/login", json={"code": code})


async def test_login_with_code_from_bot(env):
    code = await code_for(env)
    [message] = env["tg"].sent(ADMIN)
    assert message.reply_markup.inline_keyboard[0][0].url == f"{URL}/#/login/{code.replace('-', '')}"
    async with browser() as client:
        before = (await client.get("/api/panel/session")).json()
        assert before == {"me": None, "disabled": False, "loginUrl": "https://t.me/bright_test_bot?start=panel"}
        res = await enter(client, f" {code.lower()} ")  # код могли набрати малими літерами
        assert res.status_code == 200 and res.headers["cache-control"] == "no-store"
        cookie = res.headers["set-cookie"].lower()
        assert all(p in cookie for p in ("httponly", "secure", "samesite=strict", "path=/api/panel", "max-age=43200"))
        me = (await client.get("/api/panel/session")).json()["me"]
        assert me["role"] == "admin" and me["canEditTexts"] is False
        raw = client.cookies["bright_panel"]
    async with session_scope() as s:  # у базі — лише хеші
        assert raw not in {r.token_sha256 for r in await s.scalars(select(PanelSession))}
        assert code.replace("-", "") not in {r.token_sha256 for r in await s.scalars(select(DeepLinkToken))}


async def test_code_works_once_and_expires(env, frozen_time):
    async with browser() as client:
        code = await code_for(env)
        assert (await enter(client, code)).status_code == 200
        assert (await enter(client, code)).status_code == 400
        old, new = await code_for(env), await code_for(env, text="/panel")
        assert (await enter(client, old)).status_code == 400  # новий код скасовує попередній
        frozen_time.shift(timedelta(minutes=5, seconds=1))
        assert (await enter(client, new)).status_code == 400
        assert (await enter(client, "ключ")).status_code == 400


async def test_staff_invite_is_not_a_panel_code(env):
    from app.services.staff import create_staff_invite

    async with session_scope() as s:
        raw = await create_staff_invite(s, "head", HEAD)
    async with browser() as client:
        assert (await enter(client, raw)).status_code in (400, 422)


async def test_patient_gets_no_code(env):
    await feed(env, msg_update(PATIENT, "/start panel"))
    [text] = env["tg"].texts(PATIENT)
    assert "не в списку працівників" in text
    async with session_scope() as s:
        assert await s.scalar(select(DeepLinkToken.id)) is None


async def test_session_ends_with_time_logout_or_access(env, frozen_time):
    async with browser() as one, browser() as two:
        await enter(one, await code_for(env))
        await enter(two, await code_for(env))
        stolen = one.cookies["bright_panel"]
        assert (await one.post("/api/panel/logout")).status_code == 200
        res = await one.get("/api/panel/session", headers={"Cookie": f"bright_panel={stolen}"})
        assert res.json()["me"] is None  # вихід діє на сервері, а не лише стирає cookie
        assert (await two.get("/api/panel/session")).json()["me"]  # інший пристрій не зачепило

        async with session_scope() as s:
            row = await s.scalar(select(Staff).where(Staff.tg_user_id == ADMIN))
            row.active = False
        assert (await two.get("/api/panel/session")).json() | {"loginUrl": ""} == {"me": None, "disabled": True, "loginUrl": ""}
        async with session_scope() as s:
            row = await s.scalar(select(Staff).where(Staff.tg_user_id == ADMIN))
            row.active = True
        frozen_time.shift(timedelta(hours=12, seconds=1))
        token = two.cookies.get("bright_panel") or ""
        assert (await two.get("/api/panel/session", headers={"Cookie": f"bright_panel={token}"})).json()["me"] is None


async def test_disabled_staff_cannot_use_code(env):
    code = await code_for(env)
    async with session_scope() as s:
        (await s.scalar(select(Staff).where(Staff.tg_user_id == ADMIN))).active = False
    async with browser() as client:
        assert (await enter(client, code)).status_code == 400


async def test_foreign_site_cannot_post(env):
    code = await code_for(env)
    async with browser() as client:
        del client.headers["X-Panel"]
        assert (await enter(client, code)).status_code == 403
        assert (await client.post("/api/panel/logout")).status_code == 403


async def test_button_and_api_hidden_without_panel_url(env, monkeypatch):
    def buttons() -> list[str]:
        return [b.text for r in env["tg"].requests if getattr(r, "reply_markup", None) and hasattr(r.reply_markup, "inline_keyboard")
                for row in r.reply_markup.inline_keyboard for b in row]

    await feed(env, msg_update(ADMIN, "/admin"))
    assert any("Панель" in b for b in buttons())
    await feed(env, cb_update(ADMIN, AdmCb(s="panel").pack()))
    assert any("Вхід у панель" in t for t in env["tg"].texts(ADMIN))

    monkeypatch.setenv("PANEL_URL", "")
    get_settings.cache_clear()
    env["tg"].clear()
    await feed(env, msg_update(ADMIN, "/admin"))
    assert not any("Панель" in b for b in buttons())
    async with browser() as client:
        assert (await client.get("/api/panel/session")).status_code == 404


async def test_dev_login_only_without_bot(env, monkeypatch):
    with pytest.raises(SystemExit):
        await dev_login.main()
    monkeypatch.setenv("BOT_RUN_MODE", "off")
    get_settings.cache_clear()
    link = await dev_login.main()
    async with browser() as client:
        assert (await client.get("/api/panel/session")).json()["loginUrl"] is None
        assert (await enter(client, link.rsplit("/", 1)[1])).status_code == 200

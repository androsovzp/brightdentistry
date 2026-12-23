"""Вхід у кабінет: лише через Telegram, один раз і ненадовго; поки кабінет закритий — тільки для своїх."""
from __future__ import annotations

from datetime import timedelta

import pytest
from sqlalchemy import select

from app import dev_login
from app.config import get_settings
from app.db.models import CabinetSession, DeepLinkToken
from app.db.session import session_scope
from app.services import cabinet, runtime
from app.tg.callbacks import MenuCb
from tests.cabinet_helpers import URL, browser, init_data, overview, signed
from tests.conftest import ADMIN, HEAD, OUTSIDER, PATIENT, PATIENT2, cb_update, feed, link_demo_patient, msg_update


@pytest.fixture(autouse=True)
def configured(env, monkeypatch):
    monkeypatch.setenv("CABINET_URL", URL + "/")
    get_settings.cache_clear()


async def link_from_bot(env, uid: int = PATIENT, text: str = "/start cabinet") -> str:
    env["tg"].clear()
    await feed(env, msg_update(uid, text))
    [message] = env["tg"].sent(uid)
    url = message.reply_markup.inline_keyboard[0][0].url
    assert url.startswith(f"{URL}/#/login/")
    return url.rsplit("/", 1)[1]


async def menu_buttons(env, uid: int) -> list:
    env["tg"].clear()
    await feed(env, msg_update(uid, "/menu"))
    return [b for row in env["tg"].sent(uid)[-1].reply_markup.inline_keyboard for b in row]


async def test_link_from_bot_works_once(env, frozen_time):
    code = await link_from_bot(env)
    async with browser() as client:
        assert (await client.get("/api/cabinet/session")).json() == {"signed": False, "bot": "https://t.me/bright_test_bot"}
        assert (await client.get("/api/cabinet/overview")).status_code == 401
        res = await client.post("/api/cabinet/login", json={"code": code})
        cookie = res.headers["set-cookie"].lower()
        assert res.status_code == 200 and res.headers["cache-control"] == "no-store"
        assert all(p in cookie for p in ("httponly", "secure", "samesite=strict", "path=/api/cabinet", "max-age=2592000"))
        assert (await client.get("/api/cabinet/session")).json()["signed"] is True
        raw = client.cookies["bright_cabinet"]
    async with browser() as other:
        assert (await other.post("/api/cabinet/login", json={"code": code})).status_code == 400
        old, new = await link_from_bot(env), await link_from_bot(env, text="/cabinet")
        assert (await other.post("/api/cabinet/login", json={"code": old})).status_code == 400  # новий код скасовує попередній
        frozen_time.shift(timedelta(minutes=5, seconds=1))
        assert (await other.post("/api/cabinet/login", json={"code": new})).status_code == 400
    async with session_scope() as s:  # у базі — лише хеші
        assert raw not in {r.token_sha256 for r in await s.scalars(select(CabinetSession))}
        assert code not in {r.token_sha256 for r in await s.scalars(select(DeepLinkToken))}


async def test_button_inside_telegram(env):
    async with browser() as client:
        for bad in (init_data(PATIENT, token="42:OTHER"), init_data(PATIENT, age=301), init_data(PATIENT) + "0", "user=1", "x"):
            assert (await client.post("/api/cabinet/login", json={"init_data": bad})).status_code == 400
        await feed(env, msg_update(PATIENT, "/menu"))
        data = init_data(PATIENT)
        assert (await client.post("/api/cabinet/login", json={"init_data": data})).status_code == 200
        assert (await client.post("/api/cabinet/login", json={"init_data": data})).status_code == 400  # перехоплені дані вдруге не діють
        assert (await client.get("/api/cabinet/overview")).status_code == 200


async def test_closed_until_opened_for_everyone(env):
    """OUTSIDER не працівник і не тестувальник."""
    assert [b.web_app.url for b in await menu_buttons(env, PATIENT) if b.web_app] == [URL]
    assert [b.web_app.url for b in await menu_buttons(env, HEAD) if b.web_app] == [URL]
    assert not [b for b in await menu_buttons(env, OUTSIDER) if b.web_app]
    env["tg"].clear()
    await feed(env, msg_update(OUTSIDER, "/cabinet"))
    assert "Кабінет ще готується" in env["tg"].texts(OUTSIDER)[0]
    async with browser() as client:
        res = await client.post("/api/cabinet/login", json={"init_data": init_data(OUTSIDER)})
        assert (res.status_code, res.json()["detail"]) == (403, "closed")
        async with session_scope() as s:
            await runtime.set_flag(s, "cabinet_public", True, HEAD)
        assert [b for b in await menu_buttons(env, OUTSIDER) if b.web_app]
        assert (await client.post("/api/cabinet/login", json={"init_data": init_data(OUTSIDER) })).status_code in (200, 400)
        async with session_scope() as s:  # кабінет знову закрили — чинний сеанс теж не працює
            await runtime.set_flag(s, "cabinet_public", False, HEAD)
        assert (await client.get("/api/cabinet/overview")).status_code == 401


async def test_off_without_address(env, monkeypatch):
    client = await signed()
    monkeypatch.setenv("CABINET_URL", "")
    get_settings.cache_clear()
    async with client:
        assert (await client.get("/api/cabinet/session")).status_code == 404
        assert (await client.get("/api/cabinet/overview")).status_code == 404
    assert not [b for b in await menu_buttons(env, PATIENT) if b.web_app]


async def test_actions_need_header(env):
    async with await signed() as client:
        for path in ("logout", "consents", "messages", "booking", "asks", "link", "uploads", "visits/demo-v1/confirm", "sessions/1/end"):
            assert (await client.post(f"/api/cabinet/{path}", json={}, headers={"X-Cabinet": ""})).status_code == 403, path


async def test_sessions_list_end_and_sliding(env, frozen_time):
    phone, computer, foreign = await signed(), await signed(), await signed(PATIENT2)
    async with phone, computer, foreign:
        rows = (await phone.get("/api/cabinet/profile")).json()["sessions"]
        assert len(rows) == 2 and sum(r["current"] for r in rows) == 1
        other = next(r["id"] for r in rows if not r["current"])
        assert (await foreign.post(f"/api/cabinet/sessions/{other}/end")).status_code == 404  # чужий сеанс
        assert (await phone.post(f"/api/cabinet/sessions/{other}/end")).status_code == 200
        assert (await computer.get("/api/cabinet/overview")).status_code == 401
        for _ in range(3):  # поки кабінетом користуються, строк відсувається
            frozen_time.shift(timedelta(days=20))
            assert (await phone.get("/api/cabinet/session")).json()["signed"] is True  # сторінка питає це щоразу, коли її відкривають
            assert (await phone.get("/api/cabinet/overview")).status_code == 200
        frozen_time.shift(timedelta(days=30, minutes=1))
        assert (await phone.get("/api/cabinet/overview")).status_code == 401


async def test_logout_and_second_person_in_same_browser(env):
    async with await signed() as client:
        async with session_scope() as s:
            code = await cabinet.create_code(s, PATIENT)
        await client.post("/api/cabinet/login", json={"code": code})
        async with session_scope() as s:
            assert len(list(await s.scalars(select(CabinetSession)))) == 1  # попередній вхід цього браузера завершено
        await client.post("/api/cabinet/logout")
        assert (await client.get("/api/cabinet/overview")).status_code == 401


async def test_connect_link_asks_for_phone(env):
    await feed(env, msg_update(PATIENT, "/start connect"))
    [message] = env["tg"].sent(PATIENT)
    assert "Підключення профілю" in message.text and message.reply_markup.keyboard[0][0].request_contact


async def test_link_request_needs_confirmed_phone(env):
    async with await signed() as client:
        res = await client.post("/api/cabinet/link")
        assert (res.status_code, res.json()["detail"]) == (409, "phone")
        assert (await overview(client))["linkPending"] is False
        await feed(env, msg_update(PATIENT, contact={"phone_number": "+380501112233", "first_name": "Т", "user_id": PATIENT}))
        data = await overview(client)
        assert data["cards"] == [] and data["linkPending"] is True and data["phoneKnown"] is True
        assert (await client.post("/api/cabinet/link")).status_code == 200


async def test_menu_still_works(env):
    await link_demo_patient()
    await feed(env, cb_update(PATIENT, MenuCb(a="visits").pack()))
    assert "Мої візити" in env["tg"].texts(PATIENT)[-1]
    assert ADMIN != HEAD


async def test_local_login_without_telegram(env, monkeypatch):
    with pytest.raises(SystemExit):  # бот увімкнено, отже це може бути сервер
        await dev_login.main("cabinet")
    monkeypatch.setenv("BOT_RUN_MODE", "off")
    monkeypatch.setenv("CABINET_PUBLIC", "true")
    get_settings.cache_clear()
    for _ in range(2):  # повторний запуск не множить вигадані картки
        code = (await dev_login.main("cabinet")).rsplit("/", 1)[1]
    async with browser() as client:
        assert (await client.post("/api/cabinet/login", json={"code": code})).status_code == 200
        data = await overview(client)
        assert len(data["cards"]) == 2 and data["visits"]

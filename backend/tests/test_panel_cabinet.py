# ruff: noqa: F811 — фікстури admin і head спільні з test_panel_dialogs
"""Блок «Кабінет пацієнта» в картці вебпанелі: хто бачить картку, коли заходив, закрити й відкрити доступ."""
from __future__ import annotations

import pytest
from sqlalchemy import select

from app.config import get_settings
from app.db.models import Event, PatientLink
from app.db.session import session_scope
from app.services import linking
from tests.cabinet_helpers import URL, add_card, overview, signed
from tests.conftest import HEAD, OUTSIDER, PATIENT, PATIENT2
from tests.test_panel_dialogs import admin, head  # noqa: F401


@pytest.fixture(autouse=True)
def configured(env, monkeypatch):
    monkeypatch.setenv("CABINET_URL", URL)
    get_settings.cache_clear()


async def chats(client, pid: str) -> list[dict]:
    res = await client.get(f"patients/{pid}")
    assert res.status_code == 200, res.text
    return [c["cabinet"] for c in res.json()["chats"]]


async def switch(client, pid: str, chat: int, is_open: bool) -> int:
    return (await client.post(f"patients/{pid}/cabinet", json={"chat": chat, "open": is_open})).status_code


async def actions() -> list[str]:
    async with session_scope() as s:
        return [e.props["action"] for e in await s.scalars(select(Event).where(Event.name == "panel.patient").order_by(Event.id))
                if e.props["action"] != "open"]


async def test_last_visit_and_devices(env, admin):
    await add_card("kid-1", PATIENT, birthday="2017-05-01", relation="guardian")
    [row] = await chats(admin, "kid-1")
    assert (row["reason"], row["allowed"], row["seenAt"], row["devices"]) == (None, True, None, 0)
    client = await signed()
    async with client:
        [row] = await chats(admin, "kid-1")
        assert row["seenAt"] and row["devices"] == 1
        await client.post("/api/cabinet/logout")
    [after] = await chats(admin, "kid-1")
    assert after["seenAt"] and after["devices"] == 0  # вийшла, але коли заходила — відомо
    assert PATIENT not in after.values()  # Telegram ID панелі не віддаємо


async def test_close_acts_at_once_and_only_on_this_card_and_person(env, admin):
    await add_card("kid-1", PATIENT, birthday="2017-05-01", relation="guardian")
    await add_card("mom-1", PATIENT, first="Марія")
    async with session_scope() as s:
        await linking.confirm_link(s, "kid-1", PATIENT2, relation="guardian", source="manual", staff_tg_id=HEAD)
    mom, dad = await chats(admin, "kid-1")
    async with await signed() as client, await signed(PATIENT2) as other:
        kid = next(c for c in (await overview(client))["cards"] if c["first"] == "Софія")
        assert await switch(admin, "kid-1", mom["chat"], False) == 200
        data = await overview(client)
        closed = next(c for c in data["cards"] if c["id"] == kid["id"])
        assert (closed["closed"], closed["reason"]) == (True, "clinic") and "phone" not in closed
        assert "v-kid-1" not in {v["id"] for v in data["visits"]} and "v-mom-1" in {v["id"] for v in data["visits"]}
        assert (await client.get(f"/api/cabinet/cards/{kid['id']}/past")).status_code == 404
        assert (await client.get("/api/cabinet/visits/v-kid-1/calendar.ics")).status_code == 404
        assert "v-kid-1" in {v["id"] for v in (await overview(other))["visits"]}  # другий опікун бачить як раніше

        row, untouched = await chats(admin, "kid-1")
        assert row["reason"] == "clinic" and row["closedAt"] and row["closedBy"] and untouched["reason"] is None
        assert await switch(admin, "kid-1", mom["chat"], False) == 200  # друге натискання
        assert await switch(admin, "kid-1", mom["chat"], True) == 200
        assert "v-kid-1" in {v["id"] for v in (await overview(client))["visits"]}
    [row, _] = await chats(admin, "kid-1")
    assert (row["reason"], row["closedAt"], row["closedBy"]) == (None, None, None)
    assert await actions() == ["cabinet_close", "cabinet_open"]


async def test_reconnecting_does_not_open_again(env, admin):
    """Людина від'єднала картку в боті й підключила знову: рішення команди лишається."""
    await add_card("mom-1", PATIENT, first="Марія")
    [row] = await chats(admin, "mom-1")
    await switch(admin, "mom-1", row["chat"], False)
    async with session_scope() as s:
        link = await s.scalar(select(PatientLink).where(PatientLink.patient_id == "mom-1"))
        await linking.revoke_link(s, link, PATIENT)
        await linking.confirm_link(s, "mom-1", PATIENT, relation="self", source="phone", staff_tg_id=None)
    [row] = await chats(admin, "mom-1")
    assert row["reason"] == "clinic"


async def test_foreign_and_unknown_chat(env, admin):
    await add_card("kid-1", PATIENT, relation="guardian", birthday="2017-05-01")
    await add_card("other-1", PATIENT2, first="Чужа")
    [foreign] = await chats(admin, "other-1")
    assert await switch(admin, "kid-1", foreign["chat"], False) == 404
    assert await switch(admin, "nobody", foreign["chat"], False) == 404
    [row] = await chats(admin, "other-1")
    assert row["reason"] is None
    res = await admin.post("patients/other-1/cabinet", json={"chat": row["chat"], "open": False}, headers={"X-Panel": ""})
    assert res.status_code == 403
    assert await actions() == []


async def test_adult_child_and_who_may_enter(env, admin):
    await add_card("kid-2", PATIENT, first="Марко", birthday="2008-01-07", relation="guardian")
    await add_card("out-1", OUTSIDER, first="Ніна")
    [adult] = await chats(admin, "kid-2")
    assert (adult["reason"], adult["closedAt"]) == ("adult", None)
    [outsider] = await chats(admin, "out-1")  # не працівник і не тестувальник
    assert outsider["allowed"] is False


async def test_no_cabinet_no_block(env, admin, monkeypatch):
    await add_card("mom-1", PATIENT, first="Марія")
    monkeypatch.setenv("CABINET_URL", "")
    get_settings.cache_clear()
    assert await chats(admin, "mom-1") == [None]

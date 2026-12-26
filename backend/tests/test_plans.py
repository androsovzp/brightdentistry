# ruff: noqa: F811 — фікстури admin і head спільні з test_panel_dialogs
"""План лікування: чернетка й погодження в панелі, опубліковані версії й доступ у кабінеті."""
from __future__ import annotations

import copy

import pytest
from sqlalchemy import select

from app.config import get_settings
from app.db.models import Consent, Event, PatientLink
from app.db.session import session_scope
from app.services import linking
from tests.cabinet_helpers import URL, add_card, overview, signed
from tests.conftest import PATIENT, PATIENT2
from tests.test_panel_dialogs import admin, head  # noqa: F401

BODY = {"title": "Вирівнювання зубів та імплант", "doctor": "Зразкова О. І.", "curator": "Ганна Тестова", "stages": [
    {"name": "Обстеження", "state": "done", "works": [{"name": "Консультація", "price": 50_000}, {"name": "КТ", "price": 100_000}]},
    {"name": "Контрольні огляди", "state": "now", "text": "Огляд щомісяця.",
     "works": [{"name": "Огляд", "qty": 5, "price": 90_000}, {"name": "Гігієна", "price": 100_000, "discount": 10, "tooth": "36"}]},
    {"name": "Імплант", "later": "Визначимо після контрольного КТ"}]}


@pytest.fixture(autouse=True)
async def configured(env, monkeypatch):
    monkeypatch.setenv("CABINET_URL", URL)
    monkeypatch.setenv("PLANS_ENABLED", "true")
    get_settings.cache_clear()
    await add_card("mom-1", PATIENT, first="Марія", birthday="1990-05-01")


async def ok(res) -> dict:
    assert res.status_code == 200, res.text
    return res.json()


async def refused(res) -> tuple[int, str]:
    return res.status_code, res.json()["detail"]


async def new_plan(client, pid: str = "mom-1") -> str:
    return f"patients/{pid}/plans/{(await ok(await client.post(f'patients/{pid}/plans', json=BODY)))['id']}"


async def release(client, path: str, rev: int) -> dict:
    await ok(await client.post(f"{path}/approve", json={"rev": rev, "doctor": "Зразкова О. І."}))
    return await ok(await client.post(f"{path}/publish", json={"rev": rev}))


async def chat_of(client, pid: str = "mom-1") -> dict:
    return (await ok(await client.get(f"patients/{pid}")))["chats"][0]["cabinet"]


async def care(client, is_open: bool = True, pid: str = "mom-1"):
    return await client.post(f"patients/{pid}/care", json={"chat": (await chat_of(client, pid))["chat"], "open": is_open})


async def seen(client) -> tuple[int, list]:
    card = (await overview(client))["cards"][0]["id"]
    res = await client.get(f"/api/cabinet/cards/{card}/plans")
    return res.status_code, res.json().get("plans", [])


async def test_off_by_default(env, admin, monkeypatch):
    monkeypatch.delenv("PLANS_ENABLED")
    get_settings.cache_clear()
    assert (await admin.post("patients/mom-1/plans", json=BODY)).status_code == 404
    assert (await admin.post("patients/mom-1/care", json={"chat": 1, "open": True})).status_code == 404
    card = await ok(await admin.get("patients/mom-1"))
    assert card["plans"] is None and card["chats"][0]["cabinet"]["care"] is None
    async with await signed() as client:
        assert "care" not in (await overview(client))["cards"][0]
        assert (await seen(client))[0] == 404


async def test_sums_are_counted_by_the_server(env, admin):
    created = await ok(await admin.post("patients/mom-1/plans", json=BODY))
    data = await ok(await admin.get(f"patients/mom-1/plans/{created['id']}"))
    assert created == data  # редактор після збереження показує відповідь сервера, не перечитуючи план
    assert data["summary"] == {"total": 150_000 + 450_000 + 90_000, "stages": [150_000, 540_000, None], "without": [3]}
    assert (data["status"], data["rev"], data["version"]) == ("draft", 1, None)


async def test_only_approved_text_can_be_published(env, admin):
    path = await new_plan(admin)
    assert await refused(await admin.post(f"{path}/publish", json={"rev": 1})) == (409, "approve")
    assert (await ok(await admin.post(f"{path}/submit", json={"rev": 1})))["status"] == "waiting"
    assert (await ok(await admin.post(f"{path}/approve", json={"rev": 1, "doctor": "Зразкова О. І."})))["status"] == "approved"
    body = copy.deepcopy(BODY)
    body["stages"][0]["works"][0]["price"] = 60_000
    changed = await ok(await admin.post(path, json={"rev": 1, "body": body}))
    assert (changed["status"], changed["approved"], changed["rev"]) == ("draft", None, 2)  # правка скасовує погодження
    assert await refused(await admin.post(f"{path}/publish", json={"rev": 2})) == (409, "approve")
    assert await refused(await admin.post(path, json={"rev": 1, "body": BODY})) == (409, "edited")
    assert await refused(await admin.post(f"{path}/approve", json={"rev": 1, "doctor": "Зразкова О. І."})) == (409, "edited")


async def test_patient_sees_published_version_only(env, admin):
    path = await new_plan(admin)
    async with await signed() as client:
        assert (await overview(client))["cards"][0]["care"] == "locked"
        assert await seen(client) == (403, [])
        await release(admin, path, 1)
        assert await seen(client) == (403, [])  # опубліковано, але особу не перевірено
        assert (await care(admin)).status_code == 200
        assert (await overview(client))["cards"][0]["care"] == "open"
        status, [plan] = await seen(client)
        assert status == 200 and (plan["version"], plan["total"], plan["without"], plan["approvedBy"]) == (1, 690_000, [3], "Зразкова О. І.")
        assert plan["stages"][1]["works"][1] == {"name": "Гігієна", "tooth": "36", "qty": 1, "price": 100_000, "discount": 10, "total": 90_000}

        body = copy.deepcopy(BODY)
        body["stages"][1]["works"][0]["qty"] = 6
        body["stages"].append({"name": "Зняття брекетів"})
        draft = await ok(await admin.post(path, json={"rev": 1, "body": body}))
        assert draft["status"] == "changed" and [c["kind"] for c in draft["changes"]] == ["sum", "added"]
        assert (await seen(client))[1] == [plan]  # чернетки пацієнт не бачить

        assert (await release(admin, path, 2))["status"] == "published"
        _, [plan] = await seen(client)
        assert plan["version"] == 2 and plan["changes"] == [
            {"kind": "sum", "stage": 2, "name": "Контрольні огляди", "was": 540_000, "now": 630_000},
            {"kind": "added", "stage": 4, "name": "Зняття брекетів"}]

        assert (await ok(await admin.post(f"{path}/hide")))["status"] == "hidden"
        assert await seen(client) == (200, [])
        assert await refused(await admin.post(f"{path}/publish", json={"rev": 2})) == (409, "approve")
        assert (await ok(await admin.post(f"{path}/submit", json={"rev": 2})))["status"] == "waiting"  # прихований можна погодити знову
        assert (await release(admin, path, 2))["version"] == 3
        assert (await care(admin, False)).status_code == 200
        assert await seen(client) == (403, [])


async def test_notice_goes_only_to_readers_and_without_details(env, admin):
    path = await new_plan(admin)
    env["tg"].clear()
    assert (await release(admin, path, 1))["sent"] == 0  # лікування нікому не відкрито
    assert env["tg"].texts(PATIENT) == []
    await care(admin)
    body = copy.deepcopy(BODY) | {"title": "Інша назва"}
    await ok(await admin.post(path, json={"rev": 1, "body": body}))
    assert (await release(admin, path, 2))["sent"] == 1
    [text] = env["tg"].texts(PATIENT)
    assert "план лікування оновлено" in text and "Інша назва" not in text


async def test_access_rules(env, admin):
    await add_card("kid-1", PATIENT, first="Софія", birthday="2017-05-01", relation="guardian")
    await add_card("young-1", PATIENT, first="Марко", birthday="2011-05-01", relation="guardian")
    await add_card("nobirth-1", PATIENT, first="Ніна", relation="guardian")
    assert (await care(admin, pid="kid-1")).status_code == 200
    assert await refused(await care(admin, pid="young-1")) == (409, "teen")
    assert await refused(await care(admin, pid="nobirth-1")) == (409, "teen")  # вік невідомий — теж ні
    chat = (await chat_of(admin, "kid-1"))["chat"]
    assert await refused(await admin.post("patients/mom-1/care", json={"chat": chat, "open": True})) == (404, "chat")
    await admin.post("patients/kid-1/cabinet", json={"chat": chat, "open": False})
    async with session_scope() as s:
        assert [(c.patient_id, c.granted, c.source) for c in await s.scalars(select(Consent).where(Consent.kind == "medical"))] == [
            ("kid-1", True, "reception")]
        link = await s.get(PatientLink, chat)
        link.cabinet_closed_at = None
        await linking.revoke_link(s, link, PATIENT)
        await linking.confirm_link(s, "kid-1", PATIENT, relation="guardian", source="phone", staff_tg_id=None)
    assert (await chat_of(admin, "kid-1"))["care"]["at"] is None  # підключилися знову — особу перевіряють знову


async def test_foreign_plan_and_bad_input(env, admin):
    await add_card("other-1", PATIENT2, first="Чужа", birthday="1980-01-01")
    path = await new_plan(admin)
    plan_id = path.rsplit("/", 1)[1]
    await release(admin, path, 1)
    await care(admin)
    await care(admin, pid="other-1")
    assert await refused(await admin.get(f"patients/other-1/plans/{plan_id}")) == (404, "plan")
    assert await refused(await admin.post("patients/nobody/plans", json=BODY)) == (404, "patient")
    async with await signed() as mine, await signed(PATIENT2) as stranger:
        assert await seen(stranger) == (200, [])
        card = (await overview(mine))["cards"][0]["id"]
        assert (await stranger.get(f"/api/cabinet/cards/{card}/plans")).status_code == 404
    two_now = copy.deepcopy(BODY)
    two_now["stages"][0]["state"] = "now"
    for bad in (two_now, BODY | {"title": " "}, BODY | {"secret": 1}, BODY | {"stages": [{"name": "А", "works": [{"name": "Б", "price": -1}]}]}):
        assert (await admin.post("patients/mom-1/plans", json=bad)).status_code == 422
    empty = f"patients/mom-1/plans/{(await ok(await admin.post('patients/mom-1/plans', json={'title': 'Порожній'})))['id']}"
    assert await refused(await admin.post(f"{empty}/approve", json={"rev": 1, "doctor": "Зразкова О. І."})) == (409, "empty")
    assert (await admin.post(f"{path}/hide", headers={"X-Panel": ""})).status_code == 403


async def test_every_step_is_in_the_journal(env, admin):
    path = await new_plan(admin)
    await admin.get(path)
    await release(admin, path, 1)
    await care(admin)
    await admin.post(f"{path}/hide")
    async with session_scope() as s:
        rows = list(await s.scalars(select(Event).where(Event.name == "panel.patient").order_by(Event.id)))
    assert [r.props["action"] for r in rows if r.props["action"] != "open"] == [
        "plan_save", "plan_open", "plan_approve", "plan_publish", "care_open", "plan_hide"]
    assert "Вирівнювання" not in str([r.props for r in rows])  # назви й сум у журналі немає

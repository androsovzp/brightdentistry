# ruff: noqa: F811 — фікстури admin і head спільні з test_panel_dialogs
"""План із ClinicCards: читаємо, правимо лише нашу копію, у ClinicCards нічого не пишемо."""
from __future__ import annotations

import copy
from datetime import date

import httpx
import pytest
import respx
from sqlalchemy import select

from app.config import get_settings
from app.db.models import Event
from app.db.session import session_scope
from app.services import plan_source
from app.services.cliniccards.client import ClinicCardsClient, ClinicCardsError
from app.services.cliniccards.demo import DEMO_DOCTOR, DEMO_PATIENT_ID
from tests.cabinet_helpers import URL, add_card
from tests.conftest import PATIENT, PATIENT2
from tests.test_panel_dialogs import admin, head  # noqa: F401
from tests.test_plans import ok, refused, release

BASE = "https://cliniccards.test/api"
SOURCE = f"patients/{DEMO_PATIENT_ID}/plan-source"
PLANS = f"patients/{DEMO_PATIENT_ID}/plans"


@pytest.fixture(autouse=True)
async def configured(env, monkeypatch):
    monkeypatch.setenv("CABINET_URL", URL)
    monkeypatch.setenv("PLANS_ENABLED", "true")
    get_settings.cache_clear()
    await add_card(DEMO_PATIENT_ID, PATIENT, first="Марія", birthday="1990-05-01")


def body_of(source: dict) -> dict:
    """Чернетка просто з ClinicCards — як її складає панель."""
    [plan] = source["plans"]
    return {"title": plan["title"], "doctor": plan["doctor"], "stages": [
        {"name": s["name"], "cc": s["id"], "works": [{k: v for k, v in w.items() if k != "ids"} | {"cc": w} for w in s["works"]]}
        for s in plan["stages"]]}


async def test_planned_and_done_are_separate(env, admin):
    data = await ok(await admin.get(SOURCE))
    [plan] = data["plans"]
    assert (plan["title"], plan["doctor"]) == ("План лікування", DEMO_DOCTOR)
    assert [(s["id"], s["name"], [w["name"] for w in s["works"]]) for s in plan["stages"]] == [
        ("91", "Обстеження", ["КТ 2 щелепи"]), ("92", "Огляди", ["Контрольний огляд", "Професійна гігієна"])]
    # два однакові рядки ClinicCards — одна робота × 2
    assert plan["stages"][1]["works"][0] == {
        "ids": ["9003", "9004"], "name": "Контрольний огляд", "tooth": "", "qty": 2, "price": 90_000, "discount": 10}
    assert plan["stages"][1]["works"][1]["tooth"] == "36"
    assert [(d["day"], [w["ids"] for w in d["works"]]) for d in data["done"]] == [("2026-11-25", [["9001"]])]


async def test_our_changes_stay_ours(env, admin):
    body = body_of(await ok(await admin.get(SOURCE)))
    body["stages"][1]["works"][0] |= {"name": "Огляд у лікаря", "price": 80_000}
    body["stages"][1]["works"].append({"name": "Дописали самі", "price": 10_000})
    path = f"{PLANS}/{(await ok(await admin.post(PLANS, json=body)))['id']}"
    saved = (await ok(await admin.get(path)))["body"]["stages"][1]["works"]
    assert (saved[0]["name"], saved[0]["price"], saved[0]["cc"]["name"], saved[0]["cc"]["price"]) == (
        "Огляд у лікаря", 80_000, "Контрольний огляд", 90_000)
    assert saved[2]["cc"] is None
    again = await ok(await admin.get(SOURCE))
    assert again["plans"][0]["stages"][1]["works"][0]["name"] == "Контрольний огляд"  # у ClinicCards усе як було
    assert env["cc"].status_writes == []


async def test_checking_against_the_source_keeps_the_approval(env, admin):
    """Лікар погоджує те, що читає пацієнт. Позначка «звірено» цього тексту не міняє."""
    body = body_of(await ok(await admin.get(SOURCE)))
    path = f"{PLANS}/{(await ok(await admin.post(PLANS, json=body)))['id']}"
    await release(admin, path, 1)
    checked = copy.deepcopy(body) | {"skipped": ["9005"]}
    checked["stages"][1]["works"][0]["cc"]["price"] = 95_000
    data = await ok(await admin.post(path, json={"rev": 1, "body": checked}))
    assert (data["status"], data["rev"], data["changes"], data["body"]["skipped"]) == ("published", 1, [], ["9005"])
    checked["stages"][1]["works"][0]["price"] = 95_000
    data = await ok(await admin.post(path, json={"rev": 1, "body": checked}))
    assert (data["status"], [c["kind"] for c in data["changes"]]) == ("changed", ["sum"])


async def test_patient_sees_no_trace_of_cliniccards(env, admin):
    from app.services import plans
    body = body_of(await ok(await admin.get(SOURCE))) | {"skipped": ["9005"]}
    await release(admin, f"{PLANS}/{(await ok(await admin.post(PLANS, json=body)))['id']}", 1)
    async with session_scope() as s:
        [plan] = await plans.for_patient(s, DEMO_PATIENT_ID)
    assert "cc" not in str(plan) and "skipped" not in plan and "9003" not in str(plan)


def test_stages_with_the_same_name_are_not_mixed_up():
    from app.services.plans import Body, changes
    def visit(price: int, **more) -> dict:
        return {"name": "Орто Check-Up", "works": [{"name": "Огляд", "price": price}]} | more
    old = Body.model_validate({"title": "П", "stages": [visit(100, cc="1"), visit(200, cc="2"), visit(300)]})
    assert changes(old, old) == []
    new = Body.model_validate({"title": "П", "stages": [visit(200, cc="2"), visit(100, cc="1", name="Перший огляд"), visit(300), visit(300)]})
    assert [(c["kind"], c["stage"]) for c in changes(old, new)] == [("text", 2), ("added", 4)]
    assert [c["kind"] for c in changes(new, old)] == ["text", "removed"]


async def test_failures_and_access(env, admin, monkeypatch):
    await add_card("other-1", PATIENT2, first="Інша")
    assert (await ok(await admin.get("patients/other-1/plan-source")))["plans"] == []
    assert await refused(await admin.get("patients/nobody/plan-source")) == (404, "patient")

    async def broken(*_):
        raise ClinicCardsError("не відповів")
    monkeypatch.setattr(env["cc"], "get_invoices", broken)
    assert await refused(await admin.get(SOURCE)) == (424, "cliniccards")
    monkeypatch.delenv("PLANS_ENABLED")
    get_settings.cache_clear()
    assert (await admin.get(SOURCE)).status_code == 404


async def test_journal_has_one_row_per_session(env, admin):
    await admin.get(SOURCE)
    await admin.get(SOURCE)
    async with session_scope() as s:
        rows = [e.props["action"] for e in await s.scalars(select(Event).where(Event.name == "panel.patient"))]
    assert rows == ["plan_source"]


def item(**more) -> dict:
    return {"plan_item_id": "1", "patient_id": "7", "plan_id": "5", "stage_id": "3", "name": "Пломба&#39;", "price": "1500.50", "amount": "1",
            "discount": "0", "zone": "36", "date_created": "2026-11-20 10:00:00"} | more


@respx.mock
async def test_client_only_reads_and_drops_other_patients():
    def answer(data):
        return httpx.Response(200, json={"data": data, "result": "success", "error": None})
    respx.get(f"{BASE}/planItems/NEW").mock(return_value=answer([item(), item(plan_item_id="2", patient_id="8"), {"patient_id": "7"}]))
    respx.get(f"{BASE}/plans").mock(return_value=answer([
        {"plan_id": "5", "plan_name": "План", "doctor_id": "9", "stages_list": {"3": "Терапія"}}, {"plan_id": "6", "stages_list": None}]))
    respx.get(f"{BASE}/invoices").mock(return_value=answer([{"patient_id": 7, "date_created": "2026-11-25", "invoice_items": [
        {"plan_item_id": 4, "plan_item_name": "Гігієна", "price": 490, "quantity": 2, "discount": 30, "discount_type": "percent", "zone": None}]}]))
    client = ClinicCardsClient(BASE, "t", allow_writes=True)
    span = date(2026, 1, 1), date(2026, 12, 31)
    [mine] = await client.get_plan_items("NEW", *span, "7")
    assert (mine.name, mine.price, mine.tooth) == ("Пломба'", 150_050, "36")
    [plan] = await client.get_plans(*span, {"5"})
    assert plan.stages == {"3": "Терапія"}
    [act] = await client.get_invoices("7", *span)
    assert (act.items[0].price, act.items[0].amount, act.items[0].discount) == (24_500, 2, 0)  # 490 — сума рядка вже зі знижкою
    assert {c.request.method for c in respx.calls} == {"GET"}
    await client.aclose()


def test_periods_cover_everything_without_gaps():
    spans = plan_source.periods(date(2026, 12, 26))
    assert spans[0] == (date(2026, 1, 1), date(2026, 12, 31)) and spans[-1] == (date(2020, 1, 1), date(2022, 12, 31))
    assert all((newer[0] - older[1]).days == 1 for newer, older in zip(spans, spans[1:], strict=False))

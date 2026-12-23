"""Візити в кабінеті: лише перегляд, чужого не видно, відповідь із бота видно, службовий текст не показуємо."""
from __future__ import annotations

from datetime import timedelta

import pytest
from sqlalchemy import select

from app.api import cabinet as cabinet_api
from app.api import cabinet_messages
from app.clock import now_utc, today_local
from app.config import get_settings
from app.db.models import CallTask, CcVisit, PastVisit, PatientLink, Reminder
from app.db.session import session_scope
from app.services import cabinet_history, linking, reminders
from app.services.cliniccards.demo import DEMO_TITLE
from app.tg.callbacks import RemCb
from tests.cabinet_helpers import SECRET_TITLE, URL, add_card, overview, signed, stranger, visit
from tests.conftest import PATIENT, PATIENT2, cb_update, feed, link_demo_patient


@pytest.fixture(autouse=True)
async def configured(env, monkeypatch):
    monkeypatch.setenv("CABINET_URL", URL)
    get_settings.cache_clear()
    await link_demo_patient()


async def detach(patient_id: str) -> None:
    async with session_scope() as s:
        await linking.revoke_link(s, await s.scalar(select(PatientLink).where(PatientLink.patient_id == patient_id)), PATIENT)


async def remind(env, visit_id: str = "demo-v1") -> Reminder:
    async with session_scope() as s:
        await reminders.send_reminder(s, env["bot"], env["cc"], await s.get(CcVisit, visit_id), kind="auto")
    async with session_scope() as s:
        return await s.scalar(select(Reminder).where(Reminder.kind == "auto"))


async def test_foreign_ids_are_404(env):
    foreign = await stranger()
    async with await signed() as client, await signed(PATIENT2) as other:
        alien = (await overview(other))["cards"][0]["id"]
        mine = await overview(client)
        assert foreign not in {v["id"] for v in mine["visits"]} and alien not in {c["id"] for c in mine["cards"]}
        for vid in (foreign, "nope"):
            assert (await client.get(f"/api/cabinet/visits/{vid}/calendar.ics")).status_code == 404
        for card in (alien, "nope", "other-1", "demo-1"):  # номер ClinicCards доступу теж не дає
            assert (await client.get(f"/api/cabinet/cards/{card}/past")).status_code == 404


async def test_staff_text_is_never_shown(env):
    await add_card("kid-1", PATIENT, birthday="2017-05-01", relation="guardian")
    async with session_scope() as s:
        s.add(CcVisit(visit_id="old", patient_id="demo-1", doctor_name="Окружко Анна Сергіївна", status="VISITED", title=SECRET_TITLE,
                      start_at=now_utc() - timedelta(days=9), end_at=now_utc() - timedelta(days=9, minutes=-30), fingerprint="o"))
    async with await signed() as client:
        data = await client.get("/api/cabinet/overview")
        card = data.json()["cards"][0]["id"]
        past = await client.get(f"/api/cabinet/cards/{card}/past")
        file = await client.get("/api/cabinet/visits/demo-v1/calendar.ics")
        assert {v["id"] for v in past.json()["visits"]} == {"demo-v2", "old"}
        for body in (data.text, past.text, file.text):
            assert SECRET_TITLE not in body and DEMO_TITLE not in body and "title" not in body
            assert str(PATIENT) not in body and "demo-1" not in body  # ні Telegram ID, ні номера картки в ClinicCards
        assert "Окружко" not in file.text and "SUMMARY:Візит у Bright" in file.text
        assert "DTSTART:20261208T080000Z" in file.text  # 10:00 за Києвом


def test_patient_can_change_nothing():
    """Рішення клініки: кабінет лише для перегляду. Нова дія пацієнта має з'явитися свідомо, а не випадково."""
    actions = {r.path.removeprefix("/api/cabinet") for r in [*cabinet_api.router.routes, *cabinet_messages.router.routes]
               if r.methods - {"GET", "HEAD"}}
    assert actions == {"/login", "/logout", "/sessions/{session_id}/end", "/view", "/messages/seen"}


async def test_answer_in_bot_is_seen_in_cabinet(env):
    reminder = await remind(env)
    async with await signed() as client:
        v = await visit(client)
        assert v["status"] == "planned" and v["specialty"] == "лікар-ортодонт" and "asked" not in v
        await feed(env, cb_update(PATIENT, RemCb(r=reminder.id, a="c").pack()))
        assert (await visit(client))["status"] == "confirmed"


async def test_request_in_bot_is_seen_until_handled(env):
    reminder = await remind(env)
    async with await signed() as client:
        await feed(env, cb_update(PATIENT, RemCb(r=reminder.id, a="r").pack()))
        v = await visit(client)
        assert v["asked"] == "move" and v["status"] == "planned"
        async with session_scope() as s:
            (await s.scalar(select(CallTask))).status = "done"
        assert "asked" not in await visit(client)


async def test_family_cards(env):
    await add_card("kid-1", PATIENT, first="Софія", birthday="2017-05-01", relation="guardian")
    await add_card("kid-2", PATIENT, first="Марко", birthday="2008-12-07", relation="guardian")  # сьогодні 18
    async with await signed() as client:
        data = await overview(client)
        own, *kids = data["cards"]
        by_name = {c["first"]: c for c in kids}
        assert not own["child"] and by_name["Софія"]["age"] == 9
        closed = by_name["Марко"]
        assert closed["closed"] and "phone" not in closed and "birthday" not in closed
        assert {(v["id"], v["card"]) for v in data["visits"]} == {("demo-v1", own["id"]), ("v-kid-1", by_name["Софія"]["id"])}
        assert (await client.get(f"/api/cabinet/cards/{closed['id']}/past")).status_code == 404
        assert (await client.get("/api/cabinet/visits/v-kid-2/calendar.ics")).status_code == 404
        await detach("kid-1")
        assert {v["id"] for v in (await overview(client))["visits"]} == {"demo-v1"}


async def test_history_is_filled_once_and_only_for_linked(env, monkeypatch):
    asked, plain = [], env["cc"].get_visits
    long_ago = (now_utc() - timedelta(days=200)).replace(tzinfo=None)

    async def with_history(a, b):
        asked.append((a, b))
        rows = await plain(today_local(), today_local())
        out = [rows[0].model_copy(update={"visit_id": "h1", "visit_start": long_ago, "visit_end": long_ago + timedelta(hours=1)}),
               rows[0].model_copy(update={"visit_id": "h2", "patient_id": "nobody", "visit_start": long_ago, "visit_end": long_ago})]
        return [v for v in out if a <= v.visit_start.date() <= b]

    monkeypatch.setattr(env["cc"], "get_visits", with_history)
    async with session_scope() as s:
        assert await cabinet_history.fill(s, env["cc"]) == 1
    n = len(asked)
    assert n and all(a <= b for a, b in asked)
    async with session_scope() as s:
        assert await cabinet_history.fill(s, env["cc"]) == 0 and len(asked) == n  # удруге в ClinicCards не звертаємося
        assert [v.visit_id for v in await s.scalars(select(PastVisit))] == ["h1"]
    async with await signed() as client:
        card = (await overview(client))["cards"][0]
        data = (await client.get(f"/api/cabinet/cards/{card['id']}/past")).json()
        assert [v["id"] for v in data["visits"]] == ["demo-v2", "h1"] and data["history"] and not data["more"]
        older = (await client.get(f"/api/cabinet/cards/{card['id']}/past", params={"before": data["visits"][0]["start"]})).json()
        assert [v["id"] for v in older["visits"]] == ["h1"]
    await detach("demo-1")
    async with session_scope() as s:
        await cabinet_history.fill(s, env["cc"])
        assert list(await s.scalars(select(PastVisit))) == []  # картку від'єднали — історію прибрано
        assert (await s.scalar(select(PatientLink))).status == "revoked"

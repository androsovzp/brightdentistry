"""Візити в кабінеті: чужого не видно, відповідь спільна з ботом, прохання йде в чергу дзвінків, службовий текст не показуємо."""
from __future__ import annotations

from datetime import timedelta

import pytest
from sqlalchemy import select

from app.clock import now_utc, today_local
from app.config import get_settings
from app.db.models import CallTask, CcVisit, PastVisit, PatientLink, Reminder, VisitRequest
from app.db.session import session_scope
from app.services import cabinet_history, calls, reminders, stats, visits
from app.services.cliniccards import ClinicCardsError
from app.services.cliniccards.demo import DEMO_TITLE
from app.tg.callbacks import MenuCb, RemCb
from tests.cabinet_helpers import SECRET_TITLE, URL, add_card, overview, rid, signed, stranger, visit
from tests.conftest import ADMIN, PATIENT, PATIENT2, cb_update, feed, link_demo_patient


@pytest.fixture(autouse=True)
async def configured(env, monkeypatch):
    monkeypatch.setenv("CABINET_URL", URL)
    monkeypatch.setenv("CLINICCARDS_WRITE_ENABLED", "true")
    get_settings.cache_clear()
    await link_demo_patient()


async def open_tasks() -> list[CallTask]:
    async with session_scope() as s:
        return list(await s.scalars(select(CallTask).where(CallTask.status.in_(("open", "in_progress")))))


async def confirm(client, v: dict):
    return await client.post(f"/api/cabinet/visits/{v['id']}/confirm", json={"seen": v["seen"]})


async def ask(client, v: dict, action: str = "move", request_id: str | None = None, **kw):
    return await client.post(f"/api/cabinet/visits/{v['id']}/request",
                             json={"seen": v["seen"], "request_id": request_id or rid(), "action": action, **kw})


async def remind(env, visit_id: str = "demo-v1") -> Reminder:
    async with session_scope() as s:
        await reminders.send_reminder(s, env["bot"], env["cc"], await s.get(CcVisit, visit_id), kind="auto")
    async with session_scope() as s:
        return await s.scalar(select(Reminder).where(Reminder.kind == "auto"))


async def test_foreign_ids_are_404(env):
    foreign = await stranger()
    async with await signed() as client, await signed(PATIENT2) as other:
        alien = (await overview(other))["cards"][0]["id"]
        theirs = await visit(other, foreign)
        mine = await overview(client)
        assert foreign not in {v["id"] for v in mine["visits"]} and alien not in {c["id"] for c in mine["cards"]}
        for vid in (foreign, "nope"):
            body = {**theirs, "id": vid}
            assert (await confirm(client, body)).status_code == 404
            assert (await ask(client, body)).status_code == 404
            assert (await client.get(f"/api/cabinet/visits/{vid}/calendar.ics")).status_code == 404
        for card in (alien, "nope", "other-1", "demo-1"):  # номер ClinicCards доступу теж не дає
            assert (await client.get(f"/api/cabinet/cards/{card}/past")).status_code == 404
            assert (await client.post(f"/api/cabinet/cards/{card}/detach")).status_code == 404
            assert (await client.post("/api/cabinet/booking", json={"request_id": rid(), "card": card, "via": "chat"})).status_code == 404
            assert (await client.post("/api/cabinet/asks", json={"request_id": rid(), "kind": "copy", "card": card})).status_code == 404
    assert await open_tasks() == []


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


async def test_confirm_is_shared_with_bot_and_panel(env):
    reminder = await remind(env)
    async with await signed() as client:
        v = await visit(client)
        assert v["status"] == "planned" and v["canConfirm"] and v["specialty"] == "лікар-ортодонт"
        env["tg"].clear()
        assert (await confirm(client, v)).status_code == 200
        v = await visit(client)
        assert v["status"] == "confirmed" and not v["canConfirm"] and v["canAsk"]
        assert (await confirm(client, v)).status_code == 200  # друге натискання нічого не ламає
    assert env["cc"].status_writes == [("demo-v1", "CONFIRMED")]
    edited = [r for r in env["tg"].requests if type(r).__name__ == "EditMessageText"]  # кнопки нагадування замінено відповіддю
    assert [(r.chat_id, r.message_id) for r in edited] == [(PATIENT, reminder.tg_message_id)]
    await feed(env, cb_update(PATIENT, RemCb(r=reminder.id, a="c").pack()))
    await feed(env, cb_update(PATIENT, MenuCb(a="visits").pack()))
    assert "Ви підтвердили візит" in env["tg"].texts(PATIENT)[-1]
    async with session_scope() as s:
        row = next(r for r in await calls.day_rows(s, today_local() + timedelta(days=1)) if r["visit"] == "demo-v1")
        assert row["kind"] == "confirmed"


async def test_answer_in_bot_is_seen_in_cabinet(env):
    reminder = await remind(env)
    async with await signed() as client:
        await feed(env, cb_update(PATIENT, RemCb(r=reminder.id, a="c").pack()))
        v = await visit(client)
        assert v["status"] == "confirmed" and not v["canConfirm"]


async def test_confirm_without_reminder_stops_auto_reminder(env):
    async with await signed() as client:
        assert (await confirm(client, await visit(client))).status_code == 200
    async with session_scope() as s:
        assert [r.kind for r in await s.scalars(select(Reminder))] == ["cabinet"]
        assert await reminders.due_auto(s) == []
        today = stats.Span(today_local(), today_local())
        assert (await stats.report(s, today))["visits"]["reminded"] == 0  # це не надіслане нагадування


async def test_confirm_checks_live_schedule(env):
    async with await signed() as client:
        v = await visit(client)
        env["cc"].overrides["demo-v1"] = {"visit_start": (now_utc() + timedelta(hours=26)).replace(tzinfo=None),
                                          "visit_end": (now_utc() + timedelta(hours=27)).replace(tzinfo=None)}
        res = await confirm(client, v)
        assert (res.status_code, res.json()["detail"]) == (409, "changed")
        fresh = await visit(client)  # екран одразу бачить новий час
        assert fresh["seen"] != v["seen"] and fresh["start"] != v["start"]
        env["cc"].overrides["demo-v1"]["status"] = "CANCELLED"
        assert (await confirm(client, fresh)).status_code == 409
        v = await visit(client)
        assert v["status"] == "cancelled" and not v["canConfirm"] and not v["canAsk"]
        env["cc"].overrides["demo-v1"]["_deleted"] = True
        assert (await confirm(client, v)).status_code == 409
        assert (await overview(client))["visits"] == []
    assert env["cc"].status_writes == []


async def test_cliniccards_is_down(env, monkeypatch):
    async def down(*_):
        raise ClinicCardsError("timeout")

    async with await signed() as client:
        v = await visit(client)
        monkeypatch.setattr(env["cc"], "get_visits", down)
        res = await confirm(client, v)
        assert (res.status_code, res.json()["detail"]) == (503, "offline")
        assert (await ask(client, v)).status_code == 200  # прохання все одно опрацює людина
    assert [t.reason for t in await open_tasks()] == ["reschedule"]


async def test_too_early_to_confirm(env):
    vid = await add_card("far-1", PATIENT, hours=24 * 10)
    env["cc"].get_visits, plain = (lambda a, b: _with(plain, a, b, vid)), env["cc"].get_visits
    async with await signed() as client:
        v = await visit(client, vid)
        assert not v["canConfirm"] and v["canAsk"] and v["confirmFrom"] == v["start"] - 48 * 3600 * 1000


async def _with(plain, a, b, _vid):
    return await plain(a, b)


async def test_request_reaches_call_queue_with_reason(env):
    async with await signed() as client:
        v, key = await visit(client), rid()
        env["tg"].clear()
        wish = {"reason": "work", "days": [3, 2], "part": "evening", "comment": "Після <18:00>"}
        for _ in range(2):  # зв'язок обірвався, і запит повторили
            assert (await ask(client, v, request_id=key, **wish)).status_code == 200
        [note] = env["tg"].texts(ADMIN)
        assert "Причина: Робота або навчання" in note and "Зручно: ср, чт, увечері" in note and "&lt;18:00&gt;" in note
        shown = await visit(client)
        assert shown["asked"] == {"action": "move", **wish, "days": [2, 3]} and shown["status"] == "planned"
        assert not shown["canConfirm"] and shown["canAsk"]
        assert (await confirm(client, shown)).json()["detail"] == "asked"
    assert env["cc"].status_writes == []  # сам візит не змінюється
    async with session_scope() as s:
        [row] = await calls.task_rows(s, "active")
        assert row["reason"] == "reschedule"
        assert row["wish"] == ["Причина: Робота або навчання", "Зручно: ср, чт, увечері", "Коментар: Після <18:00>"]
        assert await reminders.due_auto(s) == []  # «підтвердьте візит» тепер недоречне
        assert await visits.patient_request_state(s, "demo-v1") == "🩷 Ваш запит прийнято. Найближчим часом відділ турботи Bright зв'яжеться з вами."


async def test_request_can_be_changed_until_taken(env):
    async with await signed() as client:
        v = await visit(client)
        await ask(client, v, reason="illness")
        assert (await ask(client, v, "cancel", reason="money")).status_code == 200
        [task] = await open_tasks()
        assert task.reason == "cancel" and (await visit(client))["asked"]["reason"] == "money"
        async with session_scope() as s:
            (await s.get(CallTask, task.id)).status = "in_progress"  # адміністратор уже працює
        shown = await visit(client)
        assert not shown["canAsk"]
        assert (await ask(client, v)).json()["detail"] == "asked"
        async with session_scope() as s:
            (await s.get(CallTask, task.id)).status = "done"  # домовилися лишити як є
        shown = await visit(client)
        assert "asked" not in shown and shown["canConfirm"]
        assert (await confirm(client, shown)).status_code == 200
    async with session_scope() as s:
        data = (await stats.report(s, stats.Span(today_local(), today_local())))["visits"]["wishes"]
        assert data["move"]["n"] == 0 and data["cancel"] == {"n": 1, "reasons": [{"label": "Фінанси", "n": 1}]}
        assert len(list(await s.scalars(select(VisitRequest)))) == 2


async def test_second_parent_cannot_override_request(env):
    await link_demo_patient(PATIENT2)
    async with await signed() as first, await signed(PATIENT2) as second:
        await ask(first, await visit(first))
        v = await visit(second)
        assert v["asked"] == {"action": "move"} and not v["canAsk"] and not v["canConfirm"]
        assert (await ask(second, v, "cancel")).json()["detail"] == "asked"


async def test_bad_request_values(env):
    async with await signed() as client:
        v = await visit(client)
        for bad in ({"reason": "x"}, {"days": [7]}, {"part": "night"}, {"comment": "а" * 501}, {"request_id": "1"}):
            assert (await ask(client, v, **bad)).status_code == 422, bad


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
        assert (await client.post(f"/api/cabinet/cards/{by_name['Софія']['id']}/detach")).status_code == 200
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
        await client.post(f"/api/cabinet/cards/{card['id']}/detach")
    async with session_scope() as s:
        await cabinet_history.fill(s, env["cc"])
        assert list(await s.scalars(select(PastVisit))) == []  # картку від'єднали — історію прибрано
        assert (await s.scalar(select(PatientLink))).status == "revoked"

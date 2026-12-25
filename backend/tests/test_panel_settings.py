# ruff: noqa: F811 — фікстури admin і head спільні з test_panel_dialogs
"""«Налаштування» у вебпанелі: перемикачі, тестувальники й пояснення, чому пацієнтові не прийде нагадування."""
from __future__ import annotations

from datetime import timedelta

import pytest
from sqlalchemy import select

from app.clock import now_utc
from app.config import get_settings
from app.db.models import CcVisit, Event, StaffNotification, TgUser
from app.db.session import session_scope
from app.services import app_settings, consents, events, reminders, runtime
from app.tg.callbacks import AdmCb, PatCb, SetCb
from tests.conftest import ADMIN, HEAD, OUTSIDER, PATIENT, PATIENT2, cb_update, feed, link_demo_patient, msg_update
from tests.test_panel_dialogs import admin, head  # noqa: F401
from tests.test_panel_patients import seed


@pytest.fixture(autouse=True)
def nobody_in_render(monkeypatch):
    """У решті тестів обидва пацієнти — тестувальники з Render; тут список порожній."""
    monkeypatch.setenv("PATIENT_SEND_ALLOWLIST", "")


async def overview(client) -> dict:
    res = await client.get("settings")
    assert res.status_code == 200, res.text
    return res.json()


async def flag(client, key: str, on: bool, **extra) -> tuple[int, dict]:
    res = await client.post(f"settings/flags/{key}", json={"on": on, **extra})
    return res.status_code, res.json()


async def card(client, pid: str) -> dict:
    return (await client.get(f"patients/{pid}")).json()


async def _events(name: str) -> list[Event]:
    async with session_scope() as s:
        return list(await s.scalars(select(Event).where(Event.name == name).order_by(Event.id)))


async def test_only_head_reads_and_changes(env, admin, head):
    assert (await admin.get("settings")).status_code == 403
    assert await flag(admin, "surveys_enabled", True) == (403, {"detail": "head"})
    assert (await admin.post("patients/p1/tester", json={"on": True})).status_code == 403
    assert (await admin.post(f"settings/testers/{app_settings.tester_ref(PATIENT)}/remove")).status_code == 403
    assert (await head.post("settings/flags/surveys_enabled", json={"on": True}, headers={"X-Panel": ""})).status_code == 403
    assert runtime.flag("surveys_enabled") is False
    assert (await overview(head))["testMode"]["on"] is True


async def test_flag_is_stored_logged_and_shared_with_the_bot(env, head):
    assert await flag(head, "surveys_enabled", True) == (200, {"changed": True})
    assert await flag(head, "surveys_enabled", True) == (200, {"changed": False})  # друге натискання нічого не змінює
    assert runtime.flag("surveys_enabled") is True
    [row] = [f for f in (await overview(head))["flags"] if f["key"] == "surveys_enabled"]
    assert (row["on"], row["changedBy"]) == (True, "Менеджер Bright") and row["changedAt"]
    await feed(env, cb_update(HEAD, SetCb(a="flag", x="surveys_enabled", i=2).pack()))  # бот бачить те саме значення
    assert runtime.flag("surveys_enabled") is False
    assert [(e.props["on"], e.props["via"], e.staff_id) for e in await _events("settings.change")] == [
        (True, "panel", head.staff_id), (False, "bot", head.staff_id)]
    assert (await flag(head, "nope", True))[0] == 404


async def test_other_heads_are_notified_but_not_the_actor(env, admin, head):
    from app.db.models import Staff
    async with session_scope() as s:
        (await s.scalar(select(Staff).where(Staff.tg_user_id == ADMIN))).role = "head"
    await flag(head, "surveys_enabled", True)
    async with session_scope() as s:
        sent = list(await s.scalars(select(StaffNotification).where(StaffNotification.idem_key.startswith("settings:"))))
    assert [n.staff_tg_id for n in sent] == [ADMIN]
    assert any("Анкети після прийому" in t for t in env["tg"].texts(ADMIN))


async def test_dangerous_changes_need_confirmation(env, head):
    for key, on in (("patient_send_restricted", False), ("cliniccards_write_enabled", True), ("phone_autoconfirm_single", True)):
        assert await flag(head, key, on) == (409, {"detail": "confirm"})
        assert runtime.flag(key) is not on
    assert (await flag(head, "auto_reminders_enabled", True))[0] == 200  # у тестовому режимі — лише тестувальникам
    await flag(head, "auto_reminders_enabled", False)
    assert (await flag(head, "patient_send_restricted", False, confirm=True))[0] == 200
    # бот відкрито для всіх: тепер і це напише всім пацієнтам
    assert await flag(head, "auto_reminders_enabled", True) == (409, {"detail": "confirm"})
    assert await flag(head, "surveys_enabled", True) == (409, {"detail": "confirm"})
    assert [f["confirm"] for f in (await overview(head))["flags"][:2]] == [True, True]
    assert (await flag(head, "patient_send_restricted", True))[0] == 200  # назад у тест — без питань


async def test_bot_asks_too_when_open_for_all(env):
    await feed(env, cb_update(HEAD, SetCb(a="flagok", x="patient_send_restricted", i=2).pack()))
    await feed(env, cb_update(HEAD, SetCb(a="flag", x="auto_reminders_enabled", i=1).pack()))
    assert runtime.flag("auto_reminders_enabled") is False
    await feed(env, cb_update(HEAD, SetCb(a="flagok", x="auto_reminders_enabled", i=1).pack()))
    assert runtime.flag("auto_reminders_enabled") is True


async def test_every_confirmed_change_has_a_text_in_the_bot(env):
    from app.tg.routers.admin.settings import CONFIRM
    for restricted in (True, False):
        async with session_scope() as s:
            await runtime.set_flag(s, app_settings.TEST_MODE, restricted, HEAD)
        for name in runtime.FLAGS:
            for on in (True, False):
                assert not app_settings.needs_confirm(name, on) or (name, on) in CONFIRM


async def test_cabinet_switch_only_when_cabinet_is_connected(env, head, monkeypatch):
    keys = [f["key"] for f in (await overview(head))["flags"]]
    assert "cabinet_public" not in keys and (await flag(head, "cabinet_public", True, confirm=True))[0] == 404
    monkeypatch.setenv("CABINET_URL", "https://my.example.test")
    get_settings.cache_clear()
    assert "cabinet_public" in [f["key"] for f in (await overview(head))["flags"]]
    await feed(env, cb_update(HEAD, AdmCb(s="settings").pack()))


# ---------------------------------------------------------------- тестувальники
async def test_testers_without_telegram_ids(env, head):
    await seed()
    assert (await head.post("patients/p1/tester", json={"on": True})).status_code == 200
    assert PATIENT in runtime.testers()
    data = await overview(head)
    [t] = [t for t in data["testers"] if t["patients"]]
    assert t["patients"] == [{"id": "p1", "name": "Іваненко Марія"}] and t["source"] == "bot"
    assert str(PATIENT) not in str(data) and str(HEAD) not in str(data)
    assert (await card(head, "p1"))["tester"] == "bot"
    assert (await head.post(f"settings/testers/{t['ref']}/remove")).status_code == 200
    assert PATIENT not in runtime.testers()
    assert (await head.post(f"settings/testers/{t['ref']}/remove")).json() == {"detail": "tester"}
    assert [(e.patient_id, e.tg_user_id, e.props["on"]) for e in await _events("settings.tester")] == [
        ("p1", PATIENT, True), (None, PATIENT, False)]


async def test_tester_from_render_stays(env, head, monkeypatch):
    await seed()
    monkeypatch.setenv("PATIENT_SEND_ALLOWLIST", str(PATIENT))
    get_settings.cache_clear()
    [t] = (await overview(head))["testers"]
    assert t["source"] == "render" and (await card(head, "p1"))["tester"] == "render"
    assert (await head.post(f"settings/testers/{t['ref']}/remove")).json() == {"detail": "render"}
    res = await head.post("patients/p1/tester", json={"on": False})
    assert (res.status_code, res.json()["detail"]) == (409, "render") and PATIENT in runtime.testers()


async def test_tester_needs_a_chat(env, head):
    await seed()
    assert (await head.post("patients/p2/tester", json={"on": True})).json() == {"detail": "not_linked"}
    assert (await head.post(f"patients/t{PATIENT2}/tester", json={"on": True})).status_code == 200  # людина без картки
    assert PATIENT2 in runtime.testers()
    [e] = await _events("settings.tester")
    assert e.patient_id is None


async def test_bot_changes_reach_the_journal(env, head):
    await link_demo_patient(OUTSIDER)
    await feed(env, cb_update(HEAD, PatCb(a="tester", p="demo-1").pack()))
    await feed(env, cb_update(HEAD, SetCb(a="tdel", i=OUTSIDER).pack()))
    await feed(env, cb_update(HEAD, SetCb(a="tadd").pack()))
    await feed(env, msg_update(HEAD, "777777"))  # ще не запускав бота
    await flag(head, "surveys_enabled", True)
    rows = (await head.get("audit", params={"kind": "settings"})).json()["rows"]
    assert [(r["event"], r["on"], r["via"], bool(r["target"])) for r in rows] == [
        ("settings.change", True, "panel", False), ("settings.tester", True, "bot", False),
        ("settings.tester", False, "bot", True), ("settings.tester", True, "bot", True)]
    assert rows[0]["key"] == "surveys_enabled" and rows[-1]["patientId"] == "demo-1"
    assert "777777" not in str(rows) and str(OUTSIDER) not in str({k: v for r in rows for k, v in r.items() if k != "target"})


# ---------------------------------------------------------------- чому не прийде нагадування
async def test_card_says_why_a_reminder_will_not_arrive(env, admin, head):
    await seed()
    assert (await card(admin, "p1"))["reminders"] == ["auto_off", "not_tester"]
    assert (await card(admin, "p2"))["reminders"] == ["auto_off", "not_linked"]
    assert (await card(admin, f"t{PATIENT2}"))["reminders"][:2] == ["auto_off", "not_linked"]
    await flag(head, "auto_reminders_enabled", True)
    await head.post("patients/p1/tester", json={"on": True})
    assert (await card(admin, "p1"))["reminders"] == []
    async with session_scope() as s:
        await consents.record(s, PATIENT, "service", False, "bot", actor_tg_id=PATIENT)
        (await s.get(TgUser, PATIENT)).blocked_at = now_utc()
    assert (await card(admin, "p1"))["reminders"] == ["no_consent", "blocked"]


async def test_one_reachable_chat_is_enough(env, admin, head):
    from app.services import linking
    await seed()
    async with session_scope() as s:
        await linking.confirm_link(s, "p1", PATIENT2, relation="guardian", source="manual", staff_tg_id=None)
        await runtime.set_flag(s, "auto_reminders_enabled", True, HEAD)
        await runtime.add_tester(s, PATIENT2, HEAD)
    data = await card(admin, "p1")
    assert (data["reminders"], data["tester"]) == ([], "some")
    assert (await head.post("patients/p1/tester", json={"on": True})).status_code == 200
    assert (await card(admin, "p1"))["tester"] == "bot" and {PATIENT, PATIENT2} <= runtime.testers()


async def test_overview_counts_who_gets_reminders(env, head):
    await seed()
    async with session_scope() as s:
        s.add(CcVisit(visit_id="v1", patient_id="p1", start_at=now_utc() + timedelta(hours=30), status="PLANNED", end_at=now_utc() + timedelta(hours=31),
                      doctor_name="Прикладний Олексій", fingerprint="f1"))
    data = await overview(head)
    assert (data["linked"], data["due"], data["leadHours"]) == (1, {"testers": 0, "everyone": 1}, 48)
    await head.post("patients/p1/tester", json={"on": True})
    assert (await overview(head))["due"] == {"testers": 1, "everyone": 1}
    async with session_scope() as s:  # сама розсилка рахує так само
        assert [v.visit_id for v in await reminders.due_auto(s)] == ["v1"]


def test_events_refuse_telegram_id_in_props():
    with pytest.raises(ValueError):
        events._clean("settings.tester", {"on": True, "tg": 1})

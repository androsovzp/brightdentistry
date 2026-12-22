# ruff: noqa: F811 — фікстури admin і head спільні з test_panel_dialogs
"""Журнал подій для статистики: що пишемо, чого не пишемо ніколи, і що дрібні події з часом прибираються."""
from __future__ import annotations

from datetime import timedelta

import pytest
from sqlalchemy import select

from app.db.models import CallTask, Event
from app.db.session import session_scope
from app.services import events
from app.tg.callbacks import BookCb, MenuCb, ProfileCb, RemCb
from tests.conftest import ADMIN, PATIENT, cb_update, feed, link_demo_patient, msg_update, user
from tests.test_panel_dialogs import admin, head  # noqa: F401


async def journal(name: str | None = None) -> list[Event]:
    async with session_scope() as s:
        q = select(Event).order_by(Event.id)
        if name:
            q = q.where(Event.name == name)
        return list(await s.scalars(q))


def test_buttons_keep_the_action_but_not_ids():
    assert events.tap_props(BookCb(a="how", i=3, k="v", m="call").pack()) == {
        "btn": "bk", "a": "how", "i": 3, "k": "v", "m": "call"}
    # Номер картки, нагадування чи анкети в журнал не потрапляє
    assert events.tap_props(ProfileCb(a="notme", v="patient-123").pack()) == {"btn": "pf", "a": "notme"}
    assert events.tap_props(RemCb(r=987, a="c").pack()) == {"btn": "rm", "a": "c"}
    assert events.tap_props("pt:card:patient-123::0") == {"btn": "pt", "a": "card"}
    assert events.tap_props("") == {"btn": ""}


def test_messages_keep_only_their_type():
    class Msg:
        def __init__(self, content_type, text=None):
            self.content_type, self.text = content_type, text

    assert events.message_props(Msg("text", "Мій номер 0671234567")) == {"kind": "text"}
    assert events.message_props(Msg("text", "/start s_promo")) == {"kind": "command", "cmd": "start"}
    assert events.message_props(Msg("text", "/menu@BrightBot")) == {"kind": "command", "cmd": "menu"}
    assert events.message_props(Msg("contact")) == {"kind": "contact"}


async def test_only_catalogued_events_and_fields(env, monkeypatch):
    async with session_scope() as s:
        with pytest.raises(ValueError, match="невідома подія"):
            events.track(s, "bot.typo")
        with pytest.raises(ValueError, match="не описане"):
            events.track(s, "call.mark", result="ok", comment="Перезвонити після 18:00")
        with pytest.raises(ValueError, match="лише число"):
            events.track(s, "panel.view", section={"nested": "data"})
    # У роботі помилка опису не зупиняє дію людини: подію просто не записано
    monkeypatch.setattr(events, "STRICT", False)
    async with session_scope() as s:
        events.track(s, "bot.typo")
        events.track(s, "call.mark", result="ok", prev="none", comment="текст")
    assert await journal() == []


async def test_bot_records_taps_and_messages_without_content(env):
    await feed(env, msg_update(PATIENT, "/start"))
    await feed(env, cb_update(PATIENT, MenuCb(a="book").pack()))
    await feed(env, msg_update(PATIENT, "Добрий день, мене звати Олена, мій номер 0671234567"))
    taps, msgs = await journal("bot.tap"), await journal("bot.msg")
    assert [(e.tg_user_id, e.staff_id, e.props) for e in taps] == [(PATIENT, None, {"btn": "m", "a": "book"})]
    assert [m.props for m in msgs] == [{"kind": "command", "cmd": "start"}, {"kind": "text"}]
    async with session_scope() as s:
        stored = " ".join(str(e.props) for e in await s.scalars(select(Event)))
    assert "Олена" not in stored and "067" not in stored
    # Працівника видно окремо: його дії не змішуються з пацієнтськими
    await feed(env, msg_update(ADMIN, "/admin"))
    [staff_msg] = [m for m in await journal("bot.msg") if m.tg_user_id == ADMIN]
    assert staff_msg.staff_id is not None


async def test_booking_request_and_blocking(env):
    await feed(env, msg_update(PATIENT, "/start"))
    await feed(env, cb_update(PATIENT, BookCb(a="how", i=0, k="v", m="chat").pack()))
    [req] = await journal("booking.request")
    assert req.tg_user_id == PATIENT and req.props == {"kind": "doctor", "doctor": "Окружко Анна Сергіївна", "via": "chat"}
    bot_user = {"id": 42, "is_bot": True, "first_name": "Bright"}
    chat = {"id": PATIENT, "type": "private"}
    def member(status: str) -> dict:
        return {"status": status, "user": bot_user, **({"until_date": 0} if status == "kicked" else {})}

    for n, (old, new) in enumerate((("member", "kicked"), ("kicked", "member"))):
        await feed(env, {"update_id": 990_000 + n, "my_chat_member": {
            "chat": chat, "from": user(PATIENT), "date": 1, "old_chat_member": member(old), "new_chat_member": member(new)}})
    assert [e.name for e in await journal() if e.name.startswith("bot.") and "blocked" in e.name] == ["bot.blocked", "bot.unblocked"]


async def test_call_history_keeps_every_attempt(env, admin):
    await link_demo_patient()
    assert (await admin.post("calls/demo-v1/calling")).status_code == 200
    assert (await admin.post("calls/demo-v1/calling")).status_code == 200  # той самий дзвінок, не нова спроба
    await admin.post("calls/demo-v1/mark", json={"result": "miss", "seen": 0})
    await admin.post("calls/demo-v1/mark", json={"result": "ok", "seen": 1, "comment": "Підтвердила, буде вчасно"})
    await admin.post("calls/demo-v1/mark", json={"result": None, "seen": 2})  # «Скасувати»
    assert len(await journal("call.calling")) == 1
    marks = await journal("call.mark")
    assert [(m.props["prev"], m.props["result"]) for m in marks] == [("none", "miss"), ("miss", "ok"), ("ok", "none")]
    assert {(m.staff_id, m.visit_id, m.patient_id) for m in marks} == {(admin.staff_id, "demo-v1", "demo-1")}


async def test_task_actions_say_where_they_happened(env, admin):
    async with session_scope() as s:
        s.add(CallTask(visit_id="demo-v1", patient_id="demo-1", reason="call_me"))
    [task] = (await admin.get("calls/tasks", params={"state": "active"})).json()["tasks"]
    assert (await admin.post(f"calls/tasks/{task['id']}/take")).status_code == 200
    [ev] = await journal("task.action")
    assert ev.props == {"action": "take", "reason": "call_me", "via": "panel"} and ev.staff_id == admin.staff_id


async def test_panel_login_and_views(env, admin):
    assert [e.staff_id for e in await journal("panel.login")] == [admin.staff_id]
    assert (await admin.post("view", json={"section": "calls"})).status_code == 200
    assert (await admin.post("view", json={"section": "../secret"})).status_code == 422
    assert (await admin.post("view", json={"section": "calls"}, headers={"X-Panel": ""})).status_code == 403
    await admin.post("logout")
    assert (await admin.post("view", json={"section": "calls"})).status_code == 401
    assert [e.props for e in await journal("panel.view")] == [{"section": "calls"}]


async def test_small_events_expire_but_call_history_stays(env, frozen_time):
    async with session_scope() as s:
        events.track(s, "bot.tap", tg_user_id=PATIENT, btn="m", a="book")
        events.track(s, "call.mark", staff_id=1, visit_id="v1", result="ok", prev="none")
    frozen_time.shift(timedelta(days=401))
    async with session_scope() as s:
        events.track(s, "bot.tap", tg_user_id=PATIENT, btn="m", a="visits")
        assert await events.prune(s, 400) == 1
        assert await events.prune(s, 0) == 0  # 0 — не чистити
    assert [(e.name, e.props.get("a")) for e in await journal()] == [("call.mark", None), ("bot.tap", "visits")]

"""«Діалоги» у вебпанелі: знімок стану, дії без тихого перехоплення, відповідь рівно один раз."""
from __future__ import annotations

import asyncio
import os
import uuid
from datetime import timedelta

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import func, select

from app.clock import now_utc
from app.config import get_settings
from app.db.models import Staff, SupportDialog, SupportEvent, SupportMessage, TgUser, TrafficSource
from app.db.session import session_scope
from app.main import app
from app.services import panel, panel_state, support
from app.tg.callbacks import DlgCb
from tests.conftest import ADMIN, HEAD, PATIENT, PATIENT2, cb_update, dlg_button, feed, link_demo_patient, msg_update

URL = "https://team.example"


@pytest_asyncio.fixture
async def admin(env, monkeypatch):
    async for client in _client(monkeypatch, ADMIN):
        yield client


@pytest_asyncio.fixture
async def head(env, monkeypatch):
    async for client in _client(monkeypatch, HEAD):
        yield client


async def _client(monkeypatch, uid: int):
    monkeypatch.setenv("PANEL_URL", URL)
    get_settings.cache_clear()
    async with session_scope() as s:
        staff = await s.scalar(select(Staff).where(Staff.tg_user_id == uid))
        code, staff_id = await panel.create_code(s, staff), staff.id
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=f"{URL}/api/panel/", headers={"X-Panel": "1"}) as client:
        assert (await client.post("login", json={"code": code})).status_code == 200
        client.staff_id = staff_id
        yield client


async def state(client) -> dict:
    res = await client.get("state")
    assert res.status_code == 200
    return res.json()


async def only(client) -> dict:
    [dialog] = (await state(client))["dialogs"]
    return dialog


async def act(client, action: str, dialog: dict | int, **body) -> httpx.Response:
    dialog_id = dialog if isinstance(dialog, int) else dialog["id"]
    if action in ("close", "reply"):  # панель завжди каже, що бачила останнім
        body = {"last_in": dialog["lastIn"], **body}
    return await client.post(f"dialogs/{dialog_id}/{action}", json=body)


def reply_body(text: str = "Добрий день", rid: str | None = None) -> dict:
    return {"text": text, "request_id": rid or str(uuid.uuid4())}


async def test_state_shows_dialog_and_patient(env, admin):
    await link_demo_patient()
    await feed(env, msg_update(PATIENT, "Чи можна <перенести> візит?"))
    data = await state(admin)
    assert data["meId"] == admin.staff_id and data["role"] == "admin" and data["testMode"] is True
    assert data["cardsUpdatedAt"] and data["staleCards"] is False  # link_demo_patient щойно синхронізував розклад
    [d] = data["dialogs"]
    assert (d["status"], d["assigneeId"], d["awaitingReply"], d["more"]) == ("new", None, True, False)
    assert [i.get("kind") or i["text"] for i in d["items"]] == ["opened", "Чи можна <перенести> візит?"]
    p = d["patient"]
    assert (p["name"], p["card"], p["phones"], p["linked"], p["blocked"]) == ("Демо Пацієнт", "DEMO1", ["+380 00 000 00 00"], True, False)
    assert p["visit"]["status"] == "Заплановано" and p["visit"]["who"] is None
    assert all("tg" not in key.lower() for key in (*d, *p))  # Telegram ID пацієнта панелі не потрібен


async def test_guardian_writes_for_child(env, admin):
    await link_demo_patient()
    async with session_scope() as s:
        from app.db.models import PatientLink

        link = await s.scalar(select(PatientLink))
        link.relation = "guardian"
        child = link.patient_id
    await feed(env, msg_update(PATIENT, "Доброго дня"))
    p = (await only(admin))["patient"]
    # Ім'я дорослого з Telegram, а картка й візит — дитини, і це підписано
    assert p["name"] == f"Тест{PATIENT}" and p["card"] is None and p["alsoWritesFor"] == "Демо Пацієнт"
    assert p["visit"]["who"] == "Демо Пацієнт"
    assert p["patientId"] == child  # «Картка пацієнта» відкриває картку дитини


async def test_unchanged_state_is_304(env, admin):
    await feed(env, msg_update(PATIENT, "Вітаю"))
    tag = (await admin.get("state")).headers["etag"]
    for mark in (tag, f"W/{tag}"):
        assert (await admin.get("state", headers={"If-None-Match": mark})).status_code == 304
    await feed(env, msg_update(PATIENT, "Ще питання"))
    assert (await admin.get("state", headers={"If-None-Match": tag})).status_code == 200


async def test_reply_takes_dialog_and_is_sent_once(env, admin, frozen_time):
    await feed(env, msg_update(PATIENT, "Вітаю"))
    frozen_time.shift(60)
    d = await only(admin)
    env["tg"].clear()
    body = reply_body("1 < 2")
    assert (await act(admin, "reply", d, **body)).status_code == 200
    assert (await act(admin, "reply", d, **body)).status_code == 200  # зв'язок обірвався, панель повторила
    [text] = env["tg"].texts(PATIENT)
    assert text.startswith("1 &lt; 2")
    d = await only(admin)
    assert (d["assigneeId"], d["status"], d["awaitingReply"]) == (admin.staff_id, "in_work", False)
    assert [i.get("kind") or i["delivery"] for i in d["items"][2:]] == ["taken", "ok"]
    async with session_scope() as s:  # статистика рахує відповідь із панелі так само, як із бота
        assert await s.scalar(select(func.count()).select_from(SupportEvent).where(SupportEvent.kind == "first_response")) == 1


async def test_colleague_dialog_is_protected(env, admin, head):
    await feed(env, msg_update(PATIENT, "Вітаю"))
    d = await only(admin)
    assert (await act(head, "take", d, seen=None)).status_code == 200
    env["tg"].clear()
    # Адміністратор ще бачить розмову нічийною
    for action, body in (("take", {"seen": None}), ("close", {"seen": None}), ("handover", {"seen": None, "to": admin.staff_id}),
                         ("reply", reply_body())):
        res = await act(admin, action, d, **body)
        assert res.status_code == 409, action
    assert env["tg"].texts(PATIENT) == []
    assert (await only(admin))["assigneeId"] == head.staff_id
    assert (await act(admin, "take", d, seen=head.staff_id)).status_code == 200  # свідомо, знаючи, хто веде
    assert (await act(admin, "take", d, seen=None)).status_code == 200  # повтор власного натискання — не помилка
    assert (await act(head, "reply", d, **reply_body())).json()["detail"] == "taken"


async def test_failed_delivery_keeps_patient_waiting(env, admin):
    await feed(env, msg_update(PATIENT, "Вітаю"))
    d = await only(admin)
    env["tg"].forbidden.add(PATIENT)
    await act(admin, "reply", d, **reply_body())
    d = await only(admin)
    assert d["items"][-1]["delivery"] == "failed" and "заблокував" in d["items"][-1]["error"]
    assert d["awaitingReply"] is True and d["patient"]["blocked"] is True


async def test_message_during_sending_still_waits(env, admin):
    await feed(env, msg_update(PATIENT, "Вітаю"))
    async with session_scope() as s:
        dialog = await s.scalar(select(SupportDialog))
        staff = await s.get(Staff, admin.staff_id)
        message_id = await support.queue_reply(s, dialog, staff, "Відповідь", str(uuid.uuid4()))
    seen = (await only(admin))["lastIn"]
    assert (await only(admin))["items"][-1]["delivery"] == "sending"
    await feed(env, msg_update(PATIENT, "І ще одне"))
    async with session_scope() as s:
        await support.deliver_reply(s, env["bot"], message_id, seen)
    assert (await only(admin))["awaitingReply"] is True


async def test_interrupted_sending_is_not_repeated_silently(env, admin, frozen_time):
    await feed(env, msg_update(PATIENT, "Вітаю"))
    async with session_scope() as s:
        await support.queue_reply(s, await s.scalar(select(SupportDialog)), await s.get(Staff, admin.staff_id), "Відповідь", str(uuid.uuid4()))
    frozen_time.shift(timedelta(minutes=3))
    last = (await only(admin))["items"][-1]
    assert last["delivery"] == "failed" and "невідомо" in last["error"]


async def test_handover_close_and_reopen(env, admin, head, frozen_time):
    await feed(env, msg_update(PATIENT, "Вітаю"))
    frozen_time.shift(60)
    d = await only(admin)
    env["tg"].clear()
    assert (await act(admin, "handover", d, seen=None, to=head.staff_id)).status_code == 200
    assert any("Вам передали діалог" in t for t in env["tg"].texts(HEAD))
    async with session_scope() as s:
        s.add(Staff(tg_user_id=1003, signature="Колишній", role="admin", active=False))
    former = next(s["id"] for s in (await state(head))["staff"] if not s["active"])
    assert (await act(head, "handover", d, seen=head.staff_id, to=former)).json()["detail"] == "staff"
    assert (await act(head, "close", d, seen=head.staff_id)).status_code == 200
    d = await only(head)
    assert d["status"] == "closed" and d["items"][-1]["kind"] == "closed"
    assert (await act(head, "take", d, seen=head.staff_id)).status_code == 200
    assert (await only(head))["status"] == "in_work"


async def test_source_only_from_manual_list(env, admin):
    await feed(env, msg_update(PATIENT, "Вітаю"))
    data = await state(admin)
    [d] = data["dialogs"]
    assert d["source"] is None
    choice = data["sources"][0]
    assert (await act(admin, "source", d, source=choice["id"])).status_code == 200
    d = await only(admin)
    assert (d["sourceId"], d["source"]) == (choice["id"], choice["label"])
    async with session_scope() as s:
        assert (await s.get(TgUser, PATIENT)).source_actor_tg_id == ADMIN
        entry = await s.scalar(select(TrafficSource.id).where(TrafficSource.category == "entry").limit(1))
    assert (await act(admin, "source", d, source=entry)).status_code == 409


async def test_access_rules(env, admin):
    await feed(env, msg_update(PATIENT, "Вітаю"))
    d = await only(admin)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=f"{URL}/api/panel/", headers={"X-Panel": "1"}) as guest:
        assert (await guest.get("state")).status_code == 401
        assert (await act(guest, "reply", d, **reply_body())).status_code == 401
        assert (await guest.post("refresh-cards")).status_code == 401
    assert (await act(admin, "take", 999, seen=None)).status_code == 404
    for text in ("", "   ", "я" * 3501):
        assert (await act(admin, "reply", d, **reply_body(text))).status_code == 422
    del admin.headers["X-Panel"]
    assert (await act(admin, "take", d, seen=None)).status_code == 403
    admin.headers["X-Panel"] = "1"
    async with session_scope() as s:
        (await s.get(Staff, admin.staff_id)).active = False
    assert (await admin.get("state")).status_code == 401


async def test_long_history_and_closed_are_limited(env, admin, monkeypatch):
    monkeypatch.setattr(panel_state, "ITEMS_LIMIT", 3)
    monkeypatch.setattr(panel_state, "CLOSED_LIMIT", 1)
    for uid in (PATIENT, PATIENT2):
        await feed(env, msg_update(uid, "Вітаю"))
    data = await state(admin)
    assert len(data["dialogs"]) == 2 and data["closedMore"] is False
    async with session_scope() as s:
        for d in await s.scalars(select(SupportDialog)):
            d.status, d.closed_at = "closed", now_utc()
            s.add_all([SupportMessage(dialog_id=d.id, direction="in", text=f"{n}", tg_message_id=9000 + n) for n in range(5)])
    data = await state(admin)
    [d] = data["dialogs"]
    assert data["closedMore"] is True and d["more"] is True
    assert [i["text"] for i in d["items"] if i["dir"] == "in"] == ["2", "3", "4"]


async def test_refresh_cards(env, admin, monkeypatch):
    assert (await admin.post("refresh-cards")).status_code == 200
    assert (await state(admin))["cardsUpdatedAt"]
    monkeypatch.setenv("BOT_RUN_MODE", "off")
    get_settings.cache_clear()
    assert (await admin.post("refresh-cards")).status_code == 409


async def test_local_panel_without_telegram(env, admin, monkeypatch):
    from app import dev_login

    monkeypatch.setenv("BOT_RUN_MODE", "off")
    get_settings.cache_clear()
    await dev_login.main()
    data = await state(admin)
    assert len(data["dialogs"]) == 6
    new = next(d for d in data["dialogs"] if d["status"] == "new")
    await act(admin, "reply", new, **reply_body())
    last = next(d for d in (await state(admin))["dialogs"] if d["id"] == new["id"])["items"][-1]
    assert last["delivery"] == "failed" and "Telegram вимкнено" in last["error"]
    assert env["tg"].requests == []


async def test_message_panel_has_not_shown_is_not_lost(env, admin):
    await feed(env, msg_update(PATIENT, "Вітаю"))
    d = await only(admin)
    await feed(env, msg_update(PATIENT, "І ще: болить зуб"))  # панель ще не оновилася
    res = await act(admin, "close", d, seen=None)
    assert (res.status_code, res.json()["detail"]) == (409, "message")
    assert (await act(admin, "reply", d, **reply_body())).status_code == 200  # відповідь іде, але друге питання ще чекає
    d = await only(admin)
    assert d["awaitingReply"] is True and d["status"] == "in_work"
    assert (await act(admin, "close", d, seen=admin.staff_id)).status_code == 200


async def test_closed_dialog_is_free_until_colleague_reopens_it(env, admin, head):
    await feed(env, msg_update(PATIENT, "Вітаю"))
    d = await only(head)
    await act(head, "take", d, seen=None)
    await act(head, "close", d, seen=head.staff_id)
    await act(head, "take", d, seen=None)  # відкрили знову, а в адміністратора на екрані вона ще закрита
    assert (await act(admin, "take", d, seen=None)).status_code == 409
    assert (await act(admin, "reply", d, **reply_body())).json()["detail"] == "taken"
    await act(head, "close", d, seen=head.staff_id)
    assert (await act(admin, "reply", d, **reply_body())).status_code == 200
    now = await only(admin)
    assert (now["assigneeId"], now["status"]) == (admin.staff_id, "in_work")


async def test_draft_in_bot_is_not_sent_after_reply_from_panel(env, head):
    await feed(env, msg_update(PATIENT, "Вітаю"))
    d = await only(head)
    await feed(env, cb_update(ADMIN, (await dlg_button(d["id"], "reply")).pack()))
    await feed(env, msg_update(ADMIN, "З бота"))
    env["tg"].clear()
    await act(head, "reply", d, **reply_body("З панелі"))
    await feed(env, cb_update(ADMIN, DlgCb(a="send", d=d["id"]).pack()))
    assert ["З панелі" in m.text for m in env["tg"].sent(PATIENT)] == [True]


@pytest.mark.skipif(not os.environ.get("TEST_DATABASE_URL"), reason="потрібен Postgres (TEST_DATABASE_URL)")
async def test_bot_and_panel_reply_at_the_same_second(env, head):
    await feed(env, msg_update(PATIENT, "Вітаю"))
    d = await only(head)
    await feed(env, cb_update(ADMIN, (await dlg_button(d["id"], "reply")).pack()))
    await feed(env, msg_update(ADMIN, "З бота"))
    env["tg"].clear()
    await asyncio.gather(act(head, "reply", d, **reply_body("З панелі")),
                         feed(env, cb_update(ADMIN, DlgCb(a="send", d=d["id"]).pack())))
    assert len(env["tg"].sent(PATIENT)) == 1

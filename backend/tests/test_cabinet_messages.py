"""Повідомлення, запис і профіль у кабінеті: одна розмова з ботом і панеллю, без дублів і без чужих файлів."""
from __future__ import annotations

import pytest
from sqlalchemy import select

from app.api import panel_dialogs
from app.config import get_settings
from app.db.models import Staff, SupportMessage
from app.db.session import session_scope
from app.services import support
from app.tg.callbacks import ProfileCb
from tests.cabinet_helpers import URL, overview, rid, signed
from tests.conftest import ADMIN, PATIENT, PATIENT2, cb_update, feed, link_demo_patient, msg_update


@pytest.fixture(autouse=True)
async def configured(env, monkeypatch):
    monkeypatch.setenv("CABINET_URL", URL)
    get_settings.cache_clear()
    await link_demo_patient()


async def items(client) -> list[dict]:
    return (await client.get("/api/cabinet/messages")).json()["items"]


async def staff_reply(env, text: str) -> int:
    async with session_scope() as s:
        staff = await s.scalar(select(Staff).where(Staff.tg_user_id == ADMIN))
        dialog = await support.get_or_create_dialog(s, PATIENT)
        mid = await support.queue_reply(s, dialog, staff, text, rid())
        dialog_id = dialog.id
    await panel_dialogs._deliver(dialog_id, mid, None)
    return mid


async def test_one_conversation(env):
    async with await signed() as client:
        await feed(env, msg_update(PATIENT, "Добрий день"))
        await staff_reply(env, "Вітаємо, <Маріє>")
        rows = await items(client)
        assert [(m["mine"], m["text"]) for m in rows] == [(True, "Добрий день"), (False, "Вітаємо, <Маріє>")]
        assert not {"staffId", "staff", "delivery"} & set(rows[-1])  # імені працівника немає
        data = await overview(client)
        assert data["unread"] == 1 and data["replyAt"] == rows[-1]["at"]
        await client.post("/api/cabinet/messages/seen", json={"id": 10**6})
        assert (await overview(client))["unread"] == 0


async def test_undelivered_reply_is_hidden(env):
    async with await signed() as client:
        await feed(env, msg_update(PATIENT, "Запитання"))
        env["tg"].forbidden.add(PATIENT)
        await staff_reply(env, "Не дійшло")
        assert [m["text"] for m in await items(client)] == ["Запитання"]


async def test_attachments_only_from_own_conversation(env):
    env["tg"].files |= {"F": b"JPEGDATA", "T": b"small"}
    async with session_scope() as s:
        dialog = await support.get_or_create_dialog(s, PATIENT)
        s.add(SupportMessage(dialog_id=dialog.id, direction="in", text="", tg_message_id=5, media_type="photo",
                             media_meta={"file_id": "F", "thumb_id": "T", "mime": "image/jpeg", "size": 8}))
    async with await signed() as client, await signed(PATIENT2) as other:
        [m] = await items(client)
        assert m["mine"] and m["media"]["type"] == "photo"
        res = await client.get(f"/api/cabinet/media/{m['id']}/file")
        assert res.content == b"JPEGDATA" and res.headers["cache-control"] == "no-store"
        await feed(env, msg_update(PATIENT2, "Моє"))
        for part in ("file", "thumb"):
            assert (await other.get(f"/api/cabinet/media/{m['id']}/{part}")).status_code == 404


async def test_older_messages(env):
    async with session_scope() as s:
        dialog = await support.get_or_create_dialog(s, PATIENT)
        s.add_all([SupportMessage(dialog_id=dialog.id, direction="in", text=f"№{i}", tg_message_id=100 + i) for i in range(45)])
    async with await signed() as client:
        page = (await client.get("/api/cabinet/messages")).json()
        assert len(page["items"]) == 40 and page["more"] and page["items"][-1]["text"] == "№44"
        older = (await client.get("/api/cabinet/messages", params={"before": page["items"][0]["id"]})).json()
        assert [m["text"] for m in older["items"]] == [f"№{i}" for i in range(5)] and not older["more"]
        tag = (await client.get("/api/cabinet/messages")).headers["etag"]
        assert (await client.get("/api/cabinet/messages", headers={"If-None-Match": tag})).status_code == 304


async def test_profile_shows_consents(env):
    async with await signed() as client:
        data = (await client.get("/api/cabinet/profile")).json()
        assert data["consents"]["service"]["on"] and not data["consents"]["marketing"]["on"]
        await feed(env, cb_update(PATIENT, ProfileCb(a="mkt", v="1").pack()))
        assert (await client.get("/api/cabinet/profile")).json()["consents"]["marketing"]["on"]

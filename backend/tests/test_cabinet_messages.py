"""Повідомлення, запис і профіль у кабінеті: одна розмова з ботом і панеллю, без дублів і без чужих файлів."""
from __future__ import annotations

import pytest
from sqlalchemy import select

from app.api import panel_dialogs
from app.config import get_settings
from app.db.models import Consent, Event, Staff, SupportMessage
from app.db.session import session_scope
from app.services import support
from tests.cabinet_helpers import URL, overview, rid, signed, stranger
from tests.conftest import ADMIN, PATIENT, PATIENT2, feed, link_demo_patient, msg_update


@pytest.fixture(autouse=True)
async def configured(env, monkeypatch):
    monkeypatch.setenv("CABINET_URL", URL)
    get_settings.cache_clear()
    await link_demo_patient()


async def items(client) -> list[dict]:
    return (await client.get("/api/cabinet/messages")).json()["items"]


async def write(client, text: str, request_id: str | None = None, **kw):
    return await client.post("/api/cabinet/messages", json={"request_id": request_id or rid(), "text": text, **kw})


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
        env["tg"].clear()
        key = rid()
        for _ in range(2):
            assert (await write(client, "Добрий день", key)).status_code == 200
        assert (await write(client, "Добрий день")).status_code == 200  # той самий текст удруге — нове повідомлення
        assert len(env["tg"].sent(ADMIN)) == 2 and env["tg"].sent(PATIENT) == []
        await feed(env, msg_update(PATIENT, "Це вже з Telegram"))
        await staff_reply(env, "Вітаємо, <Маріє>")
        rows = await items(client)
        assert [(m["mine"], m["text"]) for m in rows] == [
            (True, "Добрий день"), (True, "Добрий день"), (True, "Це вже з Telegram"), (False, "Вітаємо, <Маріє>")]
        assert not {"staffId", "staff", "delivery"} & set(rows[-1])  # імені працівника немає
        data = await overview(client)
        assert data["unread"] == 1 and data["replyAt"] == rows[-1]["at"]
        await client.post("/api/cabinet/messages/seen", json={"id": 10**6})
        assert (await overview(client))["unread"] == 0


async def test_undelivered_reply_is_hidden(env):
    async with await signed() as client:
        await write(client, "Запитання")
        env["tg"].forbidden.add(PATIENT)
        await staff_reply(env, "Не дійшло")
        assert [m["text"] for m in await items(client)] == ["Запитання"]


async def test_file_goes_through_telegram(env):
    async with await signed() as client:
        up = (await client.post("/api/cabinet/uploads", content=b"JPEGDATA")).json()["id"]
        env["tg"].clear()
        key = rid()
        body = {"file": {"id": up, "name": "знімок.jpg", "type": "image/jpeg"}}
        for _ in range(2):
            assert (await write(client, "Ось фото", key, **body)).status_code == 200
        [sent] = [r for r in env["tg"].requests if type(r).__name__ == "SendPhoto"]
        assert sent.chat_id == PATIENT and sent.caption == "<i>Ви надіслали з кабінету</i>\nОсь фото"
        [m] = await items(client)
        assert m["mine"] and m["media"]["type"] == "photo" and m["media"]["thumb"]
        res = await client.get(f"/api/cabinet/media/{m['id']}/file")
        assert res.content == b"JPEGDATA" and res.headers["cache-control"] == "no-store"
        async with await signed(PATIENT2) as other:  # чуже вкладення
            assert (await other.get(f"/api/cabinet/media/{m['id']}/file")).status_code == 404
            await write(other, "Моє")
            assert (await other.get(f"/api/cabinet/media/{m['id']}/thumb")).status_code == 404
    async with session_scope() as s:
        row = await s.scalar(select(SupportMessage).where(SupportMessage.media_type == "photo"))
        assert row.tg_message_id and row.media_meta["file_id"]


async def test_foreign_upload_and_blocked_bot(env):
    async with await signed() as client, await signed(PATIENT2) as other:
        body = {"file": {"id": (await other.post("/api/cabinet/uploads", content=b"x")).json()["id"], "name": "a.pdf"}}
        assert (await write(client, "", **body)).json()["detail"] == "upload"
        env["tg"].forbidden.add(PATIENT)
        body = {"file": {"id": (await client.post("/api/cabinet/uploads", content=b"x")).json()["id"], "name": "a.pdf"}}
        assert (await write(client, "", **body)).json()["detail"] == "telegram"
        assert await items(client) == []
        assert (await write(client, "  ")).status_code == 422


async def test_older_messages(env):
    async with await signed() as client:
        for i in range(45):
            await write(client, f"№{i}")
        page = (await client.get("/api/cabinet/messages")).json()
        assert len(page["items"]) == 40 and page["more"] and page["items"][-1]["text"] == "№44"
        older = (await client.get("/api/cabinet/messages", params={"before": page["items"][0]["id"]})).json()
        assert [m["text"] for m in older["items"]] == [f"№{i}" for i in range(5)] and not older["more"]
        tag = (await client.get("/api/cabinet/messages")).headers["etag"]
        assert (await client.get("/api/cabinet/messages", headers={"If-None-Match": tag})).status_code == 304


async def test_booking(env):
    async with await signed() as client:
        card = (await overview(client))["cards"][0]["id"]
        docs = (await client.get("/api/cabinet/doctors")).json()["doctors"]
        body = {"request_id": rid(), "card": card, "doctor": docs[0]["id"], "via": "call", "days": [0], "part": "morning", "comment": "Болить зуб"}
        env["tg"].clear()
        for _ in range(2):
            assert (await client.post("/api/cabinet/booking", json=body)).status_code == 200
        assert len(env["tg"].sent(ADMIN)) == 1
        [m] = await items(client)
        assert m["text"] == ("Запис до лікаря: Окружко Анна Сергіївна (Лікар-ортодонт)\nДля кого: Пацієнт Демо\nЗручно: пн, зранку\n"
                             "Коментар: Болить зуб\nЯк зручніше продовжити спілкування: Зателефонувати: +380000000000")
        assert (await client.post("/api/cabinet/booking", json={**body, "request_id": rid(), "doctor": 999})).status_code == 409
        async with await signed(PATIENT2) as other:  # номера ще не знаємо
            res = await other.post("/api/cabinet/booking", json={"request_id": rid(), "via": "call"})
            assert res.json()["detail"] == "phone"
            assert (await other.post("/api/cabinet/booking", json={"request_id": rid(), "via": "chat"})).status_code == 200
    async with session_scope() as s:
        rows = list(await s.scalars(select(Event).where(Event.name == "booking.request").order_by(Event.id)))
        assert [(e.props["kind"], e.props["place"]) for e in rows] == [("doctor", "cabinet"), ("consult", "cabinet")]


async def test_profile_consents_and_asks(env):
    await stranger()
    async with await signed() as client:
        data = (await client.get("/api/cabinet/profile")).json()
        assert data["consents"]["service"]["on"] and not data["consents"]["marketing"]["on"]
        for _ in range(2):
            await client.post("/api/cabinet/consents", json={"kind": "marketing", "on": True})
        assert (await client.get("/api/cabinet/profile")).json()["consents"]["marketing"]["on"]
        card = (await overview(client))["cards"][0]["id"]
        assert (await client.post("/api/cabinet/asks", json={"request_id": rid(), "kind": "change", "card": card})).status_code == 422
        await client.post("/api/cabinet/asks", json={"request_id": rid(), "kind": "change", "card": card, "text": "новий номер"})
        assert (await items(client))[-1]["text"] == "Прошу оновити дані картки (Пацієнт Демо): новий номер"
    async with session_scope() as s:
        [row] = await s.scalars(select(Consent).where(Consent.kind == "marketing"))
        assert row.source == "cabinet" and row.tg_user_id == PATIENT

# ruff: noqa: F811 — фікстури admin і head спільні з test_panel_dialogs
"""Вкладення у вебпанелі: лише для працівників, без токена й file_id назовні, відповідь файлом рівно один раз."""
from __future__ import annotations

import asyncio
import uuid

import httpx
import pytest
from sqlalchemy import select

from app.db.models import SupportMessage
from app.db.session import session_scope
from app.main import app
from app.services import media, uploads
from tests.conftest import PATIENT, feed, msg_update
from tests.test_panel_dialogs import URL, act, admin, head, only  # noqa: F401

PHOTO = [{"file_id": f"p{w}", "file_unique_id": f"u{w}", "width": w, "height": w * 2, "file_size": w} for w in (90, 320, 1280)]


@pytest.fixture(autouse=True)
def tmp_uploads(tmp_path, monkeypatch):
    monkeypatch.setattr("tempfile.tempdir", str(tmp_path))
    uploads._uploads.clear()
    yield
    assert not list(tmp_path.glob("bright-*")), "тимчасовий файл не прибрано"


def document(file_id: str = "doc", name: str = "знімок.pdf", mime: str = "application/pdf", size: int = 11) -> dict:
    return {"file_id": file_id, "file_unique_id": "u", "file_name": name, "mime_type": mime, "file_size": size}


async def upload(client, content: bytes = b"content") -> str:
    res = await client.post("uploads", content=content)
    assert res.status_code == 200
    return res.json()["id"]


async def send(client, d: dict, key: str, text: str = "", name: str = "файл.pdf", mime: str = "application/pdf", **extra) -> httpx.Response:
    return await act(client, "reply", d, **({"text": text, "request_id": str(uuid.uuid4()), "file": {"id": key, "name": name, "type": mime}} | extra))


async def test_photo_from_patient(env, admin):
    env["tg"].files |= {"p1280": b"big photo", "p320": b"small"}
    await feed(env, msg_update(PATIENT, photo=PHOTO, caption="Ось квитанція"))
    item = (await only(admin))["items"][-1]
    assert item["text"] == "Ось квитанція"
    assert item["media"] == {"type": "photo", "size": 1280, "w": 1280, "h": 2560, "thumb": True, "mime": "image/jpeg"}
    res = await admin.get(f"media/{item['id'][1:]}/file")
    assert (res.status_code, res.content, res.headers["content-type"]) == (200, b"big photo", "image/jpeg")
    assert res.headers["cache-control"] == "no-store" and res.headers["content-disposition"] == "attachment"
    assert (await admin.get(f"media/{item['id'][1:]}/thumb")).content == b"small"


async def test_attachment_needs_sign_in(env, admin):
    env["tg"].files["doc"] = b"secret"
    await feed(env, msg_update(PATIENT, document=document()))
    item = (await only(admin))["items"][-1]
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=f"{URL}/api/panel/", headers={"X-Panel": "1"}) as guest:
        assert (await guest.get(f"media/{item['id'][1:]}/file")).status_code == 401
        assert (await guest.post("uploads", content=b"x")).status_code == 401
    assert (await admin.post("uploads", content=b"x", headers={"X-Panel": ""})).status_code == 403


@pytest.mark.parametrize("mime", ["text/html", "image/svg+xml", "application/pdf"])
async def test_active_content_is_only_downloaded(env, admin, mime):
    env["tg"].files["doc"] = b"<script>"
    await feed(env, msg_update(PATIENT, document=document(mime=mime)))
    item = (await only(admin))["items"][-1]
    assert item["media"] == {"type": "document", "name": "знімок.pdf", "size": 11}
    res = await admin.get(f"media/{item['id'][1:]}/file")
    assert res.headers["content-type"] == "application/octet-stream" and "sandbox" in res.headers["content-security-policy"]


async def test_unavailable_files(env, admin):
    await feed(env, msg_update(PATIENT, document=document("gone")))
    await feed(env, msg_update(PATIENT, document=document("huge", size=media.DOWNLOAD_LIMIT + 1)))
    async with session_scope() as s:  # повідомлення, що прийшло до появи вкладень у панелі
        first = await s.scalar(select(SupportMessage).order_by(SupportMessage.id))
        s.add(SupportMessage(dialog_id=first.dialog_id, direction="in", tg_message_id=1, media_type="voice"))
    gone, huge, old = (await only(admin))["items"][-3:]
    assert "why" not in gone["media"] and huge["media"]["why"] == "big" and old["media"] == {"type": "voice", "why": "old"}
    for item in (gone, old):
        assert (await admin.get(f"media/{item['id'][1:]}/file")).status_code == 404
    assert (await admin.get("media/999/file")).status_code == 404


async def test_token_stays_out_of_logs(env, admin, caplog):
    await feed(env, msg_update(PATIENT, document=document()))
    item = (await only(admin))["items"][-1]

    async def broken(url, **kw):
        raise RuntimeError(f"403 for {url}")
        yield b""

    env["tg"].files["doc"] = b"x"
    env["tg"].stream_content = broken
    assert (await admin.get(f"media/{item['id'][1:]}/file")).status_code == 404
    assert "RuntimeError" in caplog.text and "42:TEST" not in caplog.text


async def test_reply_with_photo_and_file(env, admin):
    await feed(env, msg_update(PATIENT, "Надішліть, будь ласка, план"))
    d = await only(admin)
    env["tg"].clear()
    assert (await send(admin, d, await upload(admin, b"img"), "Ось <план>", "план.jpg", "image/jpeg")).status_code == 200
    assert (await send(admin, d, await upload(admin, b"pdf"), signed=False)).status_code == 200
    photo, doc = [r for r in env["tg"].requests if type(r).__name__.startswith("Send") and r.chat_id == PATIENT]
    assert photo.caption.startswith("Ось &lt;план&gt;\n\n<i>") and doc.caption is None and doc.document.filename == "файл.pdf"
    d = await only(admin)
    a, b = d["items"][-2:]
    assert (a["delivery"], a["media"]["type"], a["media"]["name"], b["media"]["type"]) == ("ok", "photo", "план.jpg", "document")
    assert d["assigneeId"] == admin.staff_id and d["awaitingReply"] is False
    assert (await admin.get(f"media/{a['id'][1:]}/file")).content == b"img"


async def test_file_without_text_is_signed(env, admin):
    await feed(env, msg_update(PATIENT, "Вітаю"))
    await send(admin, await only(admin), await upload(admin))
    [doc] = [r for r in env["tg"].requests if type(r).__name__ == "SendDocument"]
    assert doc.caption.startswith("<i>")


async def test_odd_photo_goes_as_document(env, admin):
    env["tg"].not_a_photo = True
    await feed(env, msg_update(PATIENT, "Вітаю"))
    await send(admin, await only(admin), await upload(admin), "Панорама", "pano.png", "image/png")
    item = (await only(admin))["items"][-1]
    assert (item["delivery"], item["media"]["type"]) == ("ok", "document")


async def test_repeat_after_lost_connection_sends_once(env, admin):
    await feed(env, msg_update(PATIENT, "Вітаю"))
    d = await only(admin)
    rid = str(uuid.uuid4())
    for _ in range(2):  # панель завантажує файл заново, але ключ відповіді той самий
        assert (await send(admin, d, await upload(admin), request_id=rid)).status_code == 200
    assert sum(type(r).__name__ == "SendDocument" for r in env["tg"].requests) == 1


async def test_upload_belongs_to_its_author(env, admin, head):
    await feed(env, msg_update(PATIENT, "Вітаю"))
    d = await only(admin)
    key = await upload(admin)
    res = await send(head, d, key)
    assert (res.status_code, res.json()["detail"]) == (409, "upload")
    assert (await send(admin, d, key)).status_code == 200


async def test_failed_delivery_and_limits(env, admin, monkeypatch):
    await feed(env, msg_update(PATIENT, "Вітаю"))
    d = await only(admin)
    env["tg"].forbidden.add(PATIENT)
    await send(admin, d, await upload(admin))
    item = (await only(admin))["items"][-1]
    assert item["delivery"] == "failed" and item["media"]["name"] == "файл.pdf"
    monkeypatch.setattr(uploads, "LIMIT", 5)
    assert (await admin.post("uploads", content=b"123456")).status_code == 413
    assert (await act(admin, "reply", d, text="", request_id=str(uuid.uuid4()))).status_code == 422
    assert (await send(admin, d, "x", "а" * (media.CAPTION_LIMIT + 1))).status_code == 422


async def test_forgotten_upload_expires(env, admin, monkeypatch):
    key = await upload(admin)
    monkeypatch.setattr(uploads, "TTL", -1)
    assert uploads.take(key, admin.staff_id) is None and not uploads._uploads


async def test_replies_of_one_dialog_keep_order(env, admin, monkeypatch):
    await feed(env, msg_update(PATIENT, "Вітаю"))
    d = await only(admin)
    key, real = await upload(admin), media.send

    async def slow(*args):
        await asyncio.sleep(0.2)
        return await real(*args)

    monkeypatch.setattr(media, "send", slow)
    env["tg"].clear()
    first = asyncio.create_task(send(admin, d, key))
    await asyncio.sleep(0.1)
    await asyncio.gather(first, act(admin, "reply", d, text="Дивіться файл", request_id=str(uuid.uuid4())))
    assert [type(r).__name__ for r in env["tg"].requests if getattr(r, "chat_id", 0) == PATIENT] == ["SendDocument", "SendMessage"]


def test_clean_name():
    assert media.clean_name('../../etc/"план"\r\n.pdf') == "etc план.pdf"
    assert media.clean_name("exe\u202efdp.план") == "exe fdp.план"
    assert media.clean_name("я" * 300 + ".pdf").endswith(".pdf") and len(media.clean_name("я" * 300 + ".pdf")) <= 120
    assert media.clean_name("  ") is None

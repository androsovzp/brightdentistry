"""API «Діалогів» вебпанелі. Правила — у services/support.py, ті самі, що й у боті.

Панель завжди каже, хто вів розмову на екрані (`seen`, у закритої — null). Якщо її за ці секунди взяв колега — 409, а не тихе перехоплення.
Так само `last_in` — останнє повідомлення пацієнта на екрані: новіше не сховається в «Закриті» й не стане «відповіли».
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from typing import Annotated, Literal
from weakref import WeakValueDictionary

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, StringConstraints, model_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.panel import COOKIE_PATH, current_staff_id, enabled, same_site
from app.db.models import Staff, SupportDialog, SupportMessage, TgUser, TrafficSource
from app.db.session import session_scope
from app.services import media, panel_state, support, sync, traffic, uploads
from app.tg.dispatcher import bot_or_none

log = logging.getLogger("panel")

Me = Annotated[int, Depends(current_staff_id)]
router = APIRouter(prefix=COOKIE_PATH, dependencies=[Depends(enabled)])
post = {"dependencies": [Depends(same_site)]}
OK = {"ok": True}


@router.get("/state")
async def state(me: Me, if_none_match: Annotated[str, Header()] = "") -> Response:
    async with session_scope() as session:
        body = json.dumps(await panel_state.snapshot(session, me), ensure_ascii=False, separators=(",", ":")).encode()
    tag = f'"{hashlib.sha256(body).hexdigest()[:32]}"'
    headers = {"ETag": tag, "Cache-Control": "no-store"}
    if if_none_match.removeprefix("W/") == tag:  # nginx зі стисненням робить мітку «слабкою»
        return Response(status_code=304, headers=headers)
    return Response(body, media_type="application/json", headers=headers)


@dataclass
class Acting:
    session: AsyncSession
    dialog: SupportDialog
    staff: Staff

    def expect(self, seen: int | None) -> None:
        if support.led_by_other(self.dialog, self.staff.id, seen):
            raise HTTPException(status_code=409, detail="changed")


@asynccontextmanager
async def acting(dialog_id: int, me: int) -> AsyncIterator[Acting]:
    async with session_scope() as session:
        # Блокуємо рядок: двоє, що натиснули одночасно, пройдуть по черзі
        dialog = await support.lock_dialog(session, dialog_id)
        if dialog is None:
            raise HTTPException(status_code=404, detail="dialog")
        yield Acting(session, dialog, await session.get(Staff, me))


class SeenIn(BaseModel):
    seen: int | None


class CloseIn(SeenIn):
    last_in: int | None


class HandoverIn(SeenIn):
    to: int


class SourceIn(BaseModel):
    source: int


class FileIn(BaseModel):
    id: Annotated[str, StringConstraints(max_length=64)]  # відповідь POST /uploads
    name: Annotated[str, StringConstraints(max_length=512)] = ""
    type: Annotated[str, StringConstraints(max_length=128, to_lower=True)] = ""


class ReplyIn(BaseModel):
    text: Annotated[str, StringConstraints(strip_whitespace=True, max_length=3500)]
    request_id: Annotated[str, StringConstraints(pattern=r"^[0-9a-f-]{36}$")]
    last_in: int | None
    file: FileIn | None = None
    signed: bool = True  # False — другий і наступні файли тієї самої відповіді: підпис відділу вже є під першим

    @model_validator(mode="after")
    def _content(self) -> ReplyIn:
        if self.file is None and not self.text:
            raise ValueError("empty reply")
        if self.file and len(self.text) > media.CAPTION_LIMIT:
            raise ValueError("caption is too long")
        return self


@router.post("/dialogs/{dialog_id}/take", **post)
async def take(dialog_id: int, body: SeenIn, me: Me) -> dict:
    async with acting(dialog_id, me) as a:
        a.expect(body.seen)
        await support.take(a.session, a.dialog, a.staff)
    return OK


@router.post("/dialogs/{dialog_id}/handover", **post)
async def handover(dialog_id: int, body: HandoverIn, me: Me) -> dict:
    async with acting(dialog_id, me) as a:
        a.expect(body.seen)
        to = await a.session.get(Staff, body.to)
        if to is None or not to.active:
            raise HTTPException(status_code=409, detail="staff")
        await support.handover(a.session, bot_or_none(), a.dialog, a.staff, to)
    return OK


@router.post("/dialogs/{dialog_id}/close", **post)
async def close(dialog_id: int, body: CloseIn, me: Me) -> dict:
    async with acting(dialog_id, me) as a:
        a.expect(body.seen)
        if await support.wrote_after(a.session, dialog_id, body.last_in):
            raise HTTPException(status_code=409, detail="message")
        await support.close(a.session, a.dialog, a.staff)
    return OK


@router.post("/dialogs/{dialog_id}/reply", **post)
async def reply(dialog_id: int, body: ReplyIn, me: Me, background: BackgroundTasks) -> dict:
    """Відповідає одразу після запису в базу; чи доставлено — видно в стані."""
    async with acting(dialog_id, me) as a:
        if support.led_by_other(a.dialog, me):
            raise HTTPException(status_code=409, detail="taken")
        file, meta, kind = None, None, None
        if body.file:
            file = uploads.take(body.file.id, me)
            if file is None:  # сервер перезапустився або файл пролежав надто довго
                raise HTTPException(status_code=409, detail="upload")
            kind = media.send_kind(body.file.type, file.size)
            meta = {"name": media.clean_name(body.file.name) or "file", "size": file.size}
        try:
            message_id = await support.queue_reply(a.session, a.dialog, a.staff, body.text, body.request_id, media_type=kind, media_meta=meta)
        except BaseException:
            if file:
                file.delete()
            raise
    if message_id is not None:
        background.add_task(_deliver, dialog_id, message_id, body.last_in, file, body.signed)
    elif file:
        file.delete()
    return OK


# Відповіді однієї розмови йдуть по черзі: текст, відправлений після великого файлу, не випередить його
_sending: WeakValueDictionary[int, asyncio.Lock] = WeakValueDictionary()


async def _deliver(dialog_id: int, message_id: int, last_in: int | None, file: uploads.Upload | None = None, signed: bool = True) -> None:
    try:
        async with _sending.setdefault(dialog_id, asyncio.Lock()), session_scope() as session:
            bot, send = bot_or_none(), None
            if file and bot:
                msg = await session.get(SupportMessage, message_id)
                chat_id = (await session.get(SupportDialog, dialog_id)).tg_user_id
                caption = support.format_reply(msg.text) if signed else None

                def send():
                    return media.send(bot, chat_id, msg.media_type, file.path, msg.media_meta["name"], caption)
            await support.deliver_reply(session, bot, message_id, last_in, send)
    finally:
        if file:
            file.delete()


@router.post("/uploads", **post)
async def upload(request: Request, me: Me) -> dict:
    """Файл для відповіді — просто тілом запиту: так вхід перевіряється до того, як приймемо перший байт."""
    try:
        return {"id": await uploads.save(me, request.stream())}
    except uploads.TooBig:
        raise HTTPException(status_code=413, detail="big") from None


@router.get("/media/{message_id}/{part}")
async def attachment(message_id: int, part: Literal["file", "thumb"], me: Me) -> Response:
    """Вкладення з Telegram. Нічого не зберігаємо: ні в себе, ні в кеші браузера на спільному комп'ютері."""
    async with session_scope() as session:
        msg = await session.get(SupportMessage, message_id)
        meta = (msg.media_meta if msg else None) or {}
    file_id = meta.get("file_id" if part == "file" else "thumb_id")
    bot = bot_or_none()
    if file_id is None or bot is None:
        raise HTTPException(status_code=404, detail="file")
    try:
        size, body = await media.fetch(bot, file_id)
    except media.Unavailable:
        raise HTTPException(status_code=404, detail="file") from None
    if part == "file":
        log.info("Panel file: staff %d, message %d", me, message_id)
    mime = meta.get("mime") if part == "file" else "image/jpeg"
    headers = {"Cache-Control": "no-store", "Content-Disposition": "attachment", "X-Content-Type-Options": "nosniff",
               "Content-Security-Policy": "default-src 'none'; sandbox", "Cross-Origin-Resource-Policy": "same-origin"}
    if size:
        headers["Content-Length"] = str(size)
    return StreamingResponse(body, media_type=mime if mime in media.SAFE_MIME else "application/octet-stream", headers=headers)


@router.post("/dialogs/{dialog_id}/source", **post)
async def set_source(dialog_id: int, body: SourceIn, me: Me) -> dict:
    async with acting(dialog_id, me) as a:
        source = await a.session.get(TrafficSource, body.source)
        user = await a.session.get(TgUser, a.dialog.tg_user_id)
        if user is None or source is None or not source.active or source.category not in traffic.ATTRIBUTING:
            raise HTTPException(status_code=409, detail="source")
        await traffic.set_manual(a.session, user, source, a.staff.tg_user_id)
    return OK


@router.post("/refresh-cards", **post)
async def refresh_cards(me: Me) -> dict:
    bot = bot_or_none()
    run = await sync.sync_short(bot) if bot else None  # None з ботом — синхронізація вже йде
    if bot is None or (run is not None and not run.ok):
        raise HTTPException(status_code=409, detail="cards")
    return OK

"""Повідомлення кабінету: та сама розмова з відділом турботи, що й у боті."""
from __future__ import annotations

import asyncio
import logging
from typing import Annotated, Literal
from weakref import WeakValueDictionary

from aiogram.exceptions import TelegramAPIError
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response
from pydantic import BaseModel, StringConstraints, model_validator
from sqlalchemy import select

from app.api.cabinet import COOKIE_PATH, OK, Me, Uuid, enabled, post
from app.api.panel import etagged
from app.api.panel_dialogs import FileIn, stream_attachment
from app.db.models import SupportMessage, TgUser
from app.db.session import session_scope
from app.services import cabinet_data, media, support, uploads
from app.tg import texts
from app.tg.dispatcher import bot_or_none

log = logging.getLogger("cabinet")

router = APIRouter(prefix=COOKIE_PATH, dependencies=[Depends(enabled)])
_busy: WeakValueDictionary[int, asyncio.Lock] = WeakValueDictionary()  # повідомлення однієї людини — по черзі


@router.get("/messages")
async def messages(me: Me, before: Annotated[int | None, Query(gt=0)] = None, if_none_match: Annotated[str, Header()] = "") -> Response:
    async with session_scope() as session:
        return etagged(await cabinet_data.messages(session, me, before), if_none_match)


class MessageIn(BaseModel):
    request_id: Uuid
    text: Annotated[str, StringConstraints(strip_whitespace=True, max_length=3500)] = ""
    file: FileIn | None = None

    @model_validator(mode="after")
    def _content(self) -> MessageIn:
        if self.file is None and not self.text:
            raise ValueError("empty message")
        if self.file and len(self.text) > media.CAPTION_LIMIT:
            raise ValueError("caption is too long")
        return self


@router.post("/messages", **post)
async def send(body: MessageIn, me: Me) -> dict:
    async with _busy.setdefault(me, asyncio.Lock()), session_scope() as session:
        if await session.scalar(select(SupportMessage.id).where(SupportMessage.request_id == body.request_id)):
            return OK  # зв'язок обірвався, і кабінет повторив запит
        user, extra = await session.get(TgUser, me), {}
        if body.file:
            extra = await _to_telegram(me, body.text, body.file)
        await support.patient_message(session, bot_or_none(), user, body.text, request_id=body.request_id, **extra)
    return OK


async def _to_telegram(me: int, text: str, file: FileIn) -> dict:
    """Файли живуть у Telegram: бот кладе файл у чат самого пацієнта, звідти його беруть панель, група й кабінет."""
    upload = uploads.take(file.id, -me)
    if upload is None:  # сервер перезапустився або файл пролежав надто довго
        raise HTTPException(status_code=409, detail="upload")
    try:
        bot = bot_or_none()
        if bot is None:
            raise HTTPException(status_code=409, detail="telegram")
        caption = f"<i>{texts.CABINET_FILE}</i>\n{support.esc(text)}".strip()
        sent = await media.send(bot, me, media.send_kind(file.type, upload.size), upload.path, media.clean_name(file.name) or "file", caption)
    except TelegramAPIError as exc:  # найчастіше людина заблокувала бота
        log.warning("Cabinet file was not sent: %s", exc.__class__.__name__)
        raise HTTPException(status_code=409, detail="telegram") from None
    finally:
        upload.delete()
    return {"tg_message_id": sent.message_id, "media_type": media.kind_of(sent), "media_meta": media.describe(sent)}


class SeenIn(BaseModel):
    id: int


@router.post("/messages/seen", **post)
async def seen(body: SeenIn, me: Me) -> dict:
    async with session_scope() as session:
        await cabinet_data.mark_seen(session, me, body.id)
    return OK


_uploading: set[int] = set()


@router.post("/uploads", **post)
async def upload(request: Request, me: Me) -> dict:
    if me in _uploading:  # файли однієї людини — по одному: місце на диску спільне
        raise HTTPException(status_code=409, detail="busy")
    _uploading.add(me)
    try:
        return {"id": await uploads.save(-me, request.stream())}
    except uploads.TooBig:
        raise HTTPException(status_code=413, detail="big") from None
    finally:
        _uploading.discard(me)


@router.get("/media/{message_id}/{part}")
async def attachment(message_id: int, part: Literal["file", "thumb"], me: Me) -> Response:
    async with session_scope() as session:
        dialog = await cabinet_data.dialog_of(session, me)
        msg = await session.scalar(select(SupportMessage).where(
            SupportMessage.id == message_id, *cabinet_data.visible(dialog.id))) if dialog else None
        meta = (msg.media_meta if msg else None) or {}
    return await stream_attachment(meta, part)

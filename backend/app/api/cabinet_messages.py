"""Повідомлення кабінету: та сама розмова з відділом турботи, що й у боті. Лише перегляд: пише пацієнт у Telegram."""
from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, Query, Response
from pydantic import BaseModel
from sqlalchemy import select

from app.api.cabinet import COOKIE_PATH, OK, Me, enabled, post
from app.api.panel import etagged
from app.api.panel_dialogs import stream_attachment
from app.db.models import SupportMessage
from app.db.session import session_scope
from app.services import cabinet_data

router = APIRouter(prefix=COOKIE_PATH, dependencies=[Depends(enabled)])


@router.get("/messages")
async def messages(me: Me, before: Annotated[int | None, Query(gt=0)] = None, if_none_match: Annotated[str, Header()] = "") -> Response:
    async with session_scope() as session:
        return etagged(await cabinet_data.messages(session, me, before), if_none_match)


class SeenIn(BaseModel):
    id: int


@router.post("/messages/seen", **post)
async def seen(body: SeenIn, me: Me) -> dict:
    async with session_scope() as session:
        await cabinet_data.mark_seen(session, me, body.id)
    return OK


@router.get("/media/{message_id}/{part}")
async def attachment(message_id: int, part: Literal["file", "thumb"], me: Me) -> Response:
    async with session_scope() as session:
        dialog = await cabinet_data.dialog_of(session, me)
        msg = await session.scalar(select(SupportMessage).where(
            SupportMessage.id == message_id, *cabinet_data.visible(dialog.id))) if dialog else None
        meta = (msg.media_meta if msg else None) or {}
    return await stream_attachment(meta, part)

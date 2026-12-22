"""API екрана «Джерела» вебпанелі. Бачать усі працівники (як «📈 Джерела трафіку» в боті), змінюють — лише головні."""
from __future__ import annotations

import logging
from typing import Annotated, Literal

from aiogram.exceptions import TelegramAPIError
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response
from pydantic import BaseModel, StringConstraints, model_validator

from app.api.panel import COOKIE_PATH, current_staff_id, enabled, etagged, same_site
from app.api.panel_stats import head_id
from app.config import get_settings
from app.db.models import Staff, TrafficSource
from app.db.session import session_scope
from app.services import sources, traffic
from app.tg.dispatcher import get_bot

log = logging.getLogger("panel")

router = APIRouter(prefix=f"{COOKIE_PATH}/sources", dependencies=[Depends(enabled)])
Head = Annotated[int, Depends(head_id)]
post = {"dependencies": [Depends(same_site)]}
Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=sources.LABEL_MAX)]


async def _bot_username() -> str | None:
    """Без імені бота посилань не буде: Telegram вимкнено або не відповідає."""
    if get_settings().bot_run_mode == "off":
        return None
    try:
        return (await get_bot().me()).username
    except TelegramAPIError:
        log.warning("Telegram is unavailable, the sources screen shows no links")
        return None


@router.get("")
async def list_sources(_: Annotated[int, Depends(current_staff_id)], days: Annotated[int, Query()] = 30,
                       if_none_match: Annotated[str, Header()] = "") -> Response:
    if days not in sources.PERIODS:
        raise HTTPException(status_code=400, detail="period")
    username = await _bot_username()
    async with session_scope() as session:
        data = await sources.listing(session, days, username)
    return etagged(data, if_none_match)


class NewIn(BaseModel):
    category: Literal["organic", "paid", "recommendation", "doctor", "partner", "entry"]
    label: Label


@router.post("", **post)
async def create_source(body: NewIn, me: Head) -> dict:
    async with session_scope() as session:
        if await sources.label_taken(session, body.label):
            raise HTTPException(status_code=409, detail="label")
        staff = await session.get(Staff, me)
        src = await sources.create(session, body.category, body.label, staff.tg_user_id)
        return {"id": src.id}


class ChangeIn(BaseModel):
    label: Label | None = None
    active: bool | None = None

    @model_validator(mode="after")
    def something(self) -> ChangeIn:
        if self.label is None and self.active is None:
            raise ValueError("нічого не змінено")
        return self


@router.post("/{source_id}", **post)
async def change_source(source_id: int, body: ChangeIn, _: Head) -> dict:
    async with session_scope() as session:
        src = await session.get(TrafficSource, source_id)
        # назва, з якою джерело буде активним: нова або та, з якою його повертають з архіву
        label = body.label if body.label is not None else src.label if src is not None and body.active else None
        if label is not None and await sources.label_taken(session, label, except_id=source_id):
            raise HTTPException(status_code=409, detail="label")
        try:
            await sources.update(session, source_id, label=body.label, active=body.active)
        except sources.Refused as e:
            raise HTTPException(status_code=404 if str(e) == "source" else 409, detail=str(e)) from None
    return {"ok": True}


@router.get("/{source_id}/qr.{kind}")
async def qr_code(source_id: int, kind: Literal["svg", "png"], _: Annotated[int, Depends(current_staff_id)],
                  download: Annotated[bool, Query()] = False) -> Response:
    username = await _bot_username()
    async with session_scope() as session:
        src = await session.get(TrafficSource, source_id)
    if src is None or not src.active or src.code in sources.SYSTEM or username is None:
        raise HTTPException(status_code=404, detail="source")
    body = sources.qr(traffic.link(username, src.code), kind)
    headers = {"Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff",
               "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox"}
    if download:
        headers["Content-Disposition"] = f'attachment; filename="qr-{src.code}.{kind}"'
    return Response(body, media_type="image/svg+xml" if kind == "svg" else "image/png", headers=headers)

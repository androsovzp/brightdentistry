"""API «Діалогів» вебпанелі. Правила — у services/support.py, ті самі, що й у боті.

Панель завжди каже, кого бачила відповідальним (`seen`). Якщо за ці секунди щось змінив колега — 409, а не тихе перехоплення.
Так само `last_in` — останнє повідомлення пацієнта на екрані: новіше не сховається в «Закриті» й не стане «відповіли».
"""
from __future__ import annotations

import hashlib
import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Response
from pydantic import BaseModel, StringConstraints
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.panel import COOKIE_PATH, current_staff_id, enabled, same_site
from app.db.models import Staff, SupportDialog, TgUser, TrafficSource
from app.db.session import session_scope
from app.services import panel_state, support, sync, traffic
from app.tg.dispatcher import bot_or_none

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
        if self.dialog.assignee_staff_id != seen:
            raise HTTPException(status_code=409, detail="changed")


@asynccontextmanager
async def acting(dialog_id: int, me: int) -> AsyncIterator[Acting]:
    async with session_scope() as session:
        # Блокуємо рядок: двоє, що натиснули одночасно, пройдуть по черзі
        dialog = await session.get(SupportDialog, dialog_id, with_for_update=True)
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


class ReplyIn(BaseModel):
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=3500)]
    request_id: Annotated[str, StringConstraints(pattern=r"^[0-9a-f-]{36}$")]
    last_in: int | None


@router.post("/dialogs/{dialog_id}/take", **post)
async def take(dialog_id: int, body: SeenIn, me: Me) -> dict:
    async with acting(dialog_id, me) as a:
        if a.dialog.assignee_staff_id != me:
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
        if a.dialog.assignee_staff_id not in (None, me):
            raise HTTPException(status_code=409, detail="taken")
        message_id = await support.queue_reply(a.session, a.dialog, a.staff, body.text, body.request_id)
    if message_id is not None:
        background.add_task(_deliver, message_id, body.last_in)
    return OK


async def _deliver(message_id: int, last_in: int | None) -> None:
    async with session_scope() as session:
        await support.deliver_reply(session, bot_or_none(), message_id, last_in)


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

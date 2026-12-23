"""API екрана «Дзвінки» вебпанелі. Правила — у services/calls.py; завдання черги дзвінків ті самі, що й у боті."""
from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import date, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Path, Response
from pydantic import BaseModel, StringConstraints

from app.api.panel import COOKIE_PATH, current_staff_id, enabled, etagged, same_site
from app.clock import today_local
from app.db.models import Staff
from app.db.session import session_scope
from app.services import calls, cancels, sync
from app.tg.dispatcher import bot_or_none

log = logging.getLogger("panel")

Me = Annotated[int, Depends(current_staff_id)]
VisitId = Annotated[str, Path(max_length=32)]
router = APIRouter(prefix=f"{COOKIE_PATH}/calls", dependencies=[Depends(enabled)])
post = {"dependencies": [Depends(same_site)]}
OK = {"ok": True}
PAST, AHEAD = timedelta(days=31), timedelta(days=92)  # дзеркало ClinicCards тримає рік наперед, але дзвонять на найближчі дні
NOT_FOUND = {"visit", "task"}


def _day(day: date | None) -> date:
    today = today_local()
    day = day or today + timedelta(days=1)
    if not today - PAST <= day <= today + AHEAD:
        raise HTTPException(status_code=400, detail="day")
    return day


@asynccontextmanager
async def acting(me: int) -> AsyncIterator[tuple]:
    """Сесія з працівником. Відмову через свіжу зміну панель показує як «щойно змінив колега»."""
    async with session_scope() as session:
        try:
            yield session, await session.get(Staff, me)
        except calls.Refused as e:
            raise HTTPException(status_code=404 if e.detail in NOT_FOUND else 409, detail=e.detail) from None


@router.get("")
async def day_list(me: Me, day: date | None = None, if_none_match: Annotated[str, Header()] = "") -> Response:
    day = _day(day)
    async with session_scope() as session:
        rows = await calls.day_rows(session, day)
    return etagged({"day": day.isoformat(), "today": today_local().isoformat(), "rows": rows}, if_none_match)


class MarkIn(BaseModel):
    result: Literal["ok", "miss", "move", "cancel"] | None
    seen: int  # версія рядка на екрані
    comment: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] | None = None


@router.post("/{visit_id}/mark", **post)
async def mark(visit_id: VisitId, body: MarkIn, me: Me) -> dict:
    comment = body.comment if "comment" in body.model_fields_set else calls.UNSET
    async with acting(me) as (session, staff):
        row = await calls.mark(session, visit_id, staff, body.result, body.seen, comment)
        version, pending = row.version, row.pending
    if pending:
        calls.settle_soon(bot_or_none())
    return {"version": version}


@router.post("/{visit_id}/calling", **post)
async def calling(visit_id: VisitId, me: Me) -> dict:
    async with acting(me) as (session, staff):
        await calls.calling(session, visit_id, staff)
    return OK


class RefreshIn(BaseModel):
    day: date


@router.post("/refresh", **post)
async def refresh(body: RefreshIn, me: Me) -> dict:
    """Свіжий розклад дня з ClinicCards, не чекаючи планового оновлення."""
    day = _day(body.day)
    bot = bot_or_none()
    run = await sync.sync_visits(bot, day, day, "visits") if bot else None
    if bot is None or (run is not None and not run.ok):
        raise HTTPException(status_code=409, detail="cards")
    return OK


@router.get("/cancelled")
async def cancelled_list(me: Me, days: int = cancels.LEFT_DAYS, if_none_match: Annotated[str, Header()] = "") -> Response:
    if days not in cancels.PERIODS:
        raise HTTPException(status_code=400, detail="period")
    async with session_scope() as session:
        rows, more = await cancels.rows(session, days)
    return etagged({"days": days, "rows": rows, "more": more}, if_none_match)


class ReasonIn(BaseModel):
    reason: Annotated[str, StringConstraints(max_length=16)] | None
    seen: int  # версія рядка на екрані
    comment: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] | None = None


@router.post("/{visit_id}/reason", **post)
async def reason(visit_id: VisitId, body: ReasonIn, me: Me) -> dict:
    comment = body.comment if "comment" in body.model_fields_set else calls.UNSET
    async with acting(me) as (session, staff):
        row = await cancels.set_reason(session, visit_id, staff, body.reason, body.seen, comment)
        return {"version": row.version}


@router.get("/tasks")
async def task_list(me: Me, state: Literal["active", "done"] = "active", if_none_match: Annotated[str, Header()] = "") -> Response:
    async with session_scope() as session:
        rows = await calls.task_rows(session, state)
    return etagged({"state": state, "tasks": rows}, if_none_match)


@router.post("/tasks/{task_id}/{action}", **post)
async def task_action(task_id: int, action: Literal["take", "grab", "done", "dismiss"], me: Me) -> dict:
    async with acting(me) as (session, staff):
        await calls.task_action(session, task_id, staff, action)
    return OK

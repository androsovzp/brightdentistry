"""API екрана «Статистика» вебпанелі: лише для головного адміністратора. Що й як рахуємо — services/stats.py."""
from __future__ import annotations

from datetime import date, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response

from app.api.panel import COOKIE_PATH, current_staff_id, enabled, etagged
from app.clock import today_local
from app.db.models import Staff
from app.db.session import session_scope
from app.services import stats

router = APIRouter(prefix=f"{COOKIE_PATH}/stats", dependencies=[Depends(enabled)])


async def head_id(me: Annotated[int, Depends(current_staff_id)]) -> int:
    async with session_scope() as session:
        staff = await session.get(Staff, me)
        if staff is None or not staff.is_head:
            raise HTTPException(status_code=403, detail="head")
    return me


def _span(first: date | None, last: date | None) -> stats.Span:
    today = today_local()
    last = last or today
    first = first or last - timedelta(days=29)
    if first > last or last > today or (last - first).days + 1 > stats.MAX_DAYS:
        raise HTTPException(status_code=400, detail="period")
    return stats.Span(first, last)


@router.get("")
async def get_stats(_: Annotated[int, Depends(head_id)],
                    first: Annotated[date | None, Query(alias="from")] = None,
                    last: Annotated[date | None, Query(alias="to")] = None,
                    if_none_match: Annotated[str, Header()] = "") -> Response:
    span = _span(first, last)
    async with session_scope() as session:
        data = await stats.report(session, span)
    return etagged(data, if_none_match)

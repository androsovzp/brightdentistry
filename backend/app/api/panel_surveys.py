"""API екрана «Анкети» вебпанелі. Бачать усі працівники, як «⭐ Відгуки й анкети» в боті. Лише читання."""
from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response

from app.api.panel import COOKIE_PATH, current_staff_id, enabled, etagged
from app.db.session import session_scope
from app.services import panel_surveys

router = APIRouter(prefix=f"{COOKIE_PATH}/surveys", dependencies=[Depends(enabled)])
Staff = Annotated[int, Depends(current_staff_id)]
Page = Annotated[int, Query(ge=0, le=1000)]


@router.get("")
async def surveys(_: Staff, days: Annotated[int, Query()] = 30, doctor: Annotated[str, Query(max_length=128)] = "",
                  only: Annotated[Literal["", "low", "comments"], Query()] = "", page: Page = 0,
                  if_none_match: Annotated[str, Header()] = "") -> Response:
    if days not in panel_surveys.PERIODS:
        raise HTTPException(status_code=400, detail="period")
    async with session_scope() as session:
        data = await panel_surveys.report(session, days, doctor.strip(), only, page)
    return etagged(data, if_none_match)


@router.get("/feedback")
async def feedback(_: Staff, page: Page = 0, if_none_match: Annotated[str, Header()] = "") -> Response:
    async with session_scope() as session:
        data = await panel_surveys.feedback(session, page)
    return etagged(data, if_none_match)

"""API «Журналу доступу» вебпанелі. Лише для головних адміністраторів."""
from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response

from app.api.panel import COOKIE_PATH, enabled, etagged, same_site
from app.api.panel_stats import head_id
from app.db.models import PanelSession
from app.db.session import session_scope
from app.services import panel, panel_audit

router = APIRouter(prefix=f"{COOKIE_PATH}/audit", dependencies=[Depends(enabled)])
Head = Annotated[int, Depends(head_id)]


@router.get("")
async def journal(me: Head, days: Annotated[int, Query()] = 7, staff: int | None = None,
                  kind: Annotated[Literal["", "access", "views", "patients", "settings"], Query()] = "",
                  page: Annotated[int, Query(ge=0, le=1000)] = 0, if_none_match: Annotated[str, Header()] = "") -> Response:
    if days not in panel_audit.PERIODS:
        raise HTTPException(status_code=400, detail="period")
    async with session_scope() as session:
        data = await panel_audit.journal(session, me, days, staff, kind, page)
    return etagged(data, if_none_match)


@router.post("/sessions/{session_id}/end", dependencies=[Depends(same_site)])
async def end_session(session_id: int, me: Head) -> dict:
    """Завершити чужий сеанс: людина побачить екран входу протягом хвилини. Свій — кнопкою «Вийти»."""
    async with session_scope() as session:
        own = await session.get(PanelSession, session_id)
        if own is not None and own.staff_id == me:
            raise HTTPException(status_code=409, detail="own")
        if not await panel.end_session(session, session_id, me):
            raise HTTPException(status_code=409, detail="ended")
    return {"ok": True}

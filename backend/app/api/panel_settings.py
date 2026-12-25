"""API розділу «Налаштування» вебпанелі: лише для головного адміністратора. Правила — services/app_settings.py, ті самі, що в боті."""
from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Path, Response
from pydantic import BaseModel

from app.api.panel import COOKIE_PATH, enabled, etagged, same_site
from app.api.panel_stats import head_id
from app.db.models import Staff
from app.db.session import session_scope
from app.services import app_settings
from app.tg.dispatcher import bot_or_none

router = APIRouter(prefix=f"{COOKIE_PATH}/settings", dependencies=[Depends(enabled)])
Head = Annotated[int, Depends(head_id)]


@router.get("")
async def overview(_: Head, if_none_match: Annotated[str, Header()] = "") -> Response:
    async with session_scope() as session:
        return etagged(await app_settings.overview(session), if_none_match)


class FlagIn(BaseModel):
    on: bool
    confirm: bool = False


@router.post("/flags/{key}", dependencies=[Depends(same_site)])
async def set_flag(key: str, body: FlagIn, me: Head) -> dict:
    if key not in (*app_settings.switches(), app_settings.TEST_MODE):
        raise HTTPException(status_code=404, detail="flag")
    # Режим міг змінити колега, поки екран був відкритий: перепитує сервер, а не лише панель
    if app_settings.needs_confirm(key, body.on) and not body.confirm:
        raise HTTPException(status_code=409, detail="confirm")
    async with session_scope() as session:
        changed = await app_settings.set_flag(session, bot_or_none(), await session.get(Staff, me), key, body.on, "panel")
    return {"changed": changed}


@router.post("/testers/{ref}/remove", dependencies=[Depends(same_site)])
async def remove_tester(ref: Annotated[str, Path(pattern=r"^[0-9a-f]{20}$")], me: Head) -> dict:
    try:
        async with session_scope() as session:
            await app_settings.remove_tester(session, await session.get(Staff, me), ref)
    except app_settings.Refused as e:
        raise HTTPException(status_code=404 if str(e) == "tester" else 409, detail=str(e)) from None
    return {"ok": True}

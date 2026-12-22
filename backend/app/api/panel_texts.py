"""API «Текстів бота» у вебпанелі. Головні адміністратори й ті, кому головний увімкнув «Редагує тексти»."""
from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Response
from pydantic import BaseModel, Field

from app.api.panel import COOKIE_PATH, current_staff_id, enabled, etagged, same_site
from app.db.models import Staff
from app.db.session import session_scope
from app.services import panel_texts
from app.tg.dispatcher import bot_or_none
from app.tg.profile import PROFILE_TEXTS, push_description

router = APIRouter(prefix=f"{COOKIE_PATH}/texts", dependencies=[Depends(enabled)])


async def editor_id(me: Annotated[int, Depends(current_staff_id)]) -> int:
    async with session_scope() as session:
        staff = await session.get(Staff, me)
        if staff is None or not (staff.is_head or staff.can_edit_texts):
            raise HTTPException(status_code=403, detail="texts")
    return me


Editor = Annotated[int, Depends(editor_id)]


class SaveIn(BaseModel):
    value: str = Field(max_length=8000)
    base: str = Field(max_length=8000)


class ResetIn(BaseModel):
    base: str = Field(max_length=8000)


@router.get("")
async def texts(me: Editor, if_none_match: Annotated[str, Header()] = "") -> Response:
    async with session_scope() as session:
        data = await panel_texts.listing(session)
    return etagged(data, if_none_match)


async def _apply(key: str, me: int, change) -> dict:
    try:
        async with session_scope() as session:
            item = await change(session, await session.get(Staff, me))
    except KeyError:
        raise HTTPException(status_code=404, detail="text") from None
    except panel_texts.Changed:
        raise HTTPException(status_code=409, detail="edited") from None
    except panel_texts.Invalid as exc:
        raise HTTPException(status_code=422, detail={"code": "invalid", "message": exc.why}) from None
    telegram = None
    if key in PROFILE_TEXTS:  # опис бота — у профілі Telegram; без бота (локально) оновиться під час запуску
        bot = bot_or_none()
        telegram = bool(bot) and await push_description(bot, key)
    return {"text": item, "telegram": telegram}


@router.post("/{key}", dependencies=[Depends(same_site)])
async def save(key: str, body: SaveIn, me: Editor) -> dict:
    return await _apply(key, me, lambda s, staff: panel_texts.save(s, staff, key, body.value, body.base))


@router.post("/{key}/reset", dependencies=[Depends(same_site)])
async def reset(key: str, body: ResetIn, me: Editor) -> dict:
    return await _apply(key, me, lambda s, staff: panel_texts.restore(s, staff, key, body.base))

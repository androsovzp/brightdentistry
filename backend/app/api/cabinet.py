"""API особистого кабінету пацієнта. Працює, лише якщо задано CABINET_URL.

Доступ: кожен запит бере людину із сеансу (cookie), а картки — з її прив'язок. Чужі й невідомі id — завжди 404.
Кабінет лише показує дані: змінити візит, запис чи картку тут не можна. POST є тільки для входу, виходу й позначки «прочитано»,
і вимагає заголовок X-Cabinet. Як повернути дії пацієнта — docs/cabinet-actions.md.
"""
from __future__ import annotations

import logging
from datetime import UTC, datetime
from typing import Annotated, Literal

from aiogram.exceptions import TelegramAPIError
from fastapi import APIRouter, Cookie, Depends, Header, HTTPException, Query, Response
from pydantic import BaseModel, StringConstraints

from app.api.panel import etagged
from app.config import get_settings
from app.db.models import TgUser
from app.db.session import session_scope
from app.services import cabinet, cabinet_data, consents, events, plans
from app.services.panel import device_label
from app.tg.dispatcher import bot_or_none

log = logging.getLogger("cabinet")

COOKIE, COOKIE_PATH = "bright_cabinet", "/api/cabinet"
Token = Annotated[str | None, Cookie(alias=COOKIE)]
IfNoneMatch = Annotated[str, Header()]
OK = {"ok": True}


def enabled(response: Response) -> None:
    if not get_settings().cabinet_base:
        raise HTTPException(status_code=404)
    response.headers["Cache-Control"] = "no-store"


def same_site(x_cabinet: Annotated[str, Header()] = "") -> None:
    """Чужа сторінка не може додати свій заголовок без дозволу CORS, якого ми не даємо. Це друга лінія після SameSite."""
    if not x_cabinet:
        raise HTTPException(status_code=403, detail="forbidden")


router = APIRouter(prefix=COOKIE_PATH, dependencies=[Depends(enabled)])
post = {"dependencies": [Depends(same_site)]}


def set_cookie(response: Response, raw: str) -> None:
    s = get_settings()
    response.set_cookie(COOKIE, raw, max_age=s.cabinet_session_days * 86400, path=COOKIE_PATH, httponly=True, samesite="strict",
                        secure=s.cabinet_base.startswith("https://"))


async def current_user(token: Token = None) -> int:
    async with session_scope() as session:
        row = await cabinet.current(session, token)
        if row is None:
            raise HTTPException(status_code=401, detail="session")
        return row.tg_user_id


Me = Annotated[int, Depends(current_user)]


# ---------------------------------------------------------------- вхід
async def _bot_url() -> str | None:
    bot = bot_or_none()
    if bot is None:
        return None
    try:
        return f"https://t.me/{(await bot.me()).username}"
    except TelegramAPIError:
        log.warning("Telegram is unavailable, the cabinet cannot show the bot link")
        return None


@router.get("/session")
async def get_session(response: Response, token: Token = None) -> dict:
    async with session_scope() as session:
        signed = await cabinet.current(session, token) is not None
    if signed:
        set_cookie(response, token)  # строк cookie відсувається разом зі строком сеансу
    return {"signed": signed, "bot": await _bot_url()}


class LoginIn(BaseModel):
    code: Annotated[str, StringConstraints(max_length=64)] = ""
    init_data: Annotated[str, StringConstraints(max_length=8192)] = ""


@router.post("/login", **post)
async def login(body: LoginIn, response: Response, token: Token = None, user_agent: Annotated[str, Header()] = "") -> dict:
    async with session_scope() as session:
        result = await cabinet.login(session, code=body.code, init_data=body.init_data, device=device_label(user_agent))
        if result is None:
            raise HTTPException(status_code=400, detail="code")
        raw, tg_id = result
        if not await cabinet.allowed(session, tg_id):
            raise HTTPException(status_code=403, detail="closed")
        if await session.get(TgUser, tg_id) is None:  # кнопку кабінету бачить лише той, хто вже запускав бота
            raise HTTPException(status_code=403, detail="closed")
        await cabinet.logout(session, token)  # у цьому браузері міг лишитися вхід іншої людини
    set_cookie(response, raw)
    return OK


@router.post("/logout", **post)
async def logout(response: Response, token: Token = None) -> dict:
    async with session_scope() as session:
        await cabinet.logout(session, token)
    response.delete_cookie(COOKIE, path=COOKIE_PATH)
    return OK


@router.post("/sessions/{session_id}/end", **post)
async def end_session(session_id: int, me: Me) -> dict:
    async with session_scope() as session:
        if not await cabinet.end_session(session, me, session_id):
            raise HTTPException(status_code=404, detail="session")
    return OK


# ---------------------------------------------------------------- головна й візити
@router.get("/overview")
async def overview(me: Me, if_none_match: IfNoneMatch = "") -> Response:
    async with session_scope() as session:
        return etagged(await cabinet_data.overview(session, me), if_none_match)


class ViewIn(BaseModel):
    section: Literal["home", "visits", "care", "messages", "profile"]


@router.post("/view", **post)
async def view(body: ViewIn, me: Me) -> dict:
    async with session_scope() as session:
        events.track(session, "cabinet.view", tg_user_id=me, section=body.section)
    return OK


@router.get("/cards/{card}/past")
async def past(card: str, me: Me, before: Annotated[int | None, Query(ge=0, le=4102444800000)] = None) -> dict:
    async with session_scope() as session:
        found = await cabinet.open_card(session, me, card)
        if found is None:
            raise HTTPException(status_code=404, detail="card")
        return await cabinet_data.past(session, found, datetime.fromtimestamp(before / 1000, UTC) if before else None)


@router.get("/visits/{visit_id}/calendar.ics")
async def calendar(visit_id: str, me: Me) -> Response:
    async with session_scope() as session:
        found = await cabinet_data.own_visit(session, me, visit_id)
        if found is None or found[0].missing_since is not None:
            raise HTTPException(status_code=404, detail="visit")
        body = cabinet_data.ics(found[0], f"{found[1].id}-{found[0].fingerprint}")
    return Response(body, media_type="text/calendar; charset=utf-8", headers={
        "Cache-Control": "no-store", "Content-Disposition": 'attachment; filename="bright.ics"', "X-Content-Type-Options": "nosniff"})


# ---------------------------------------------------------------- лікування
@router.get("/cards/{card}/plans")
async def treatment(card: str, me: Me, if_none_match: IfNoneMatch = "") -> Response:
    if not plans.enabled():
        raise HTTPException(status_code=404)
    async with session_scope() as session:
        found = await cabinet.open_card(session, me, card)
        if found is None:
            raise HTTPException(status_code=404, detail="card")
        if not plans.can_read(found.link, found.patient):
            raise HTTPException(status_code=403, detail="level")
        return etagged({"plans": await plans.for_patient(session, found.patient_id)}, if_none_match)


# ---------------------------------------------------------------- профіль
@router.get("/profile")
async def profile(me: Me, token: Token = None) -> dict:
    async with session_scope() as session:
        mine = await cabinet.current(session, token)
        agreed = {kind: await consents.current(session, me, kind) for kind in ("service", "marketing")}
        return {
            "consents": {kind: {"on": bool(row and row.granted), "at": cabinet_data.ms(row.created_at) if row else None}
                         for kind, row in agreed.items()},
            "sessions": [{"id": s.id, "device": s.device, "seenAt": cabinet_data.ms(s.last_seen_at), "current": bool(mine and s.id == mine.id)}
                         for s in await cabinet.sessions(session, me)]}

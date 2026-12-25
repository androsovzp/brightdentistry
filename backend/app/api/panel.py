"""API вебпанелі команди: вхід, сесія, вихід. Працює, лише якщо задано PANEL_URL."""
from __future__ import annotations

import hashlib
import json
import logging
from typing import Annotated, Any, Literal

from aiogram.exceptions import TelegramAPIError
from fastapi import APIRouter, Cookie, Depends, Header, HTTPException, Response
from pydantic import BaseModel, StringConstraints

from app.config import get_settings
from app.db.models import Staff
from app.db.session import session_scope
from app.services import events, panel
from app.tg.dispatcher import get_bot

log = logging.getLogger("panel")

COOKIE, COOKIE_PATH = "bright_panel", "/api/panel"
Token = Annotated[str | None, Cookie(alias=COOKIE)]


def enabled(response: Response) -> None:
    if not get_settings().panel_base:
        raise HTTPException(status_code=404)
    response.headers["Cache-Control"] = "no-store"


def same_site(x_panel: Annotated[str, Header()] = "") -> None:
    """Чужа сторінка не може додати свій заголовок без дозволу CORS, якого ми не даємо. Це друга лінія після SameSite."""
    if not x_panel:
        raise HTTPException(status_code=403, detail="forbidden")


router = APIRouter(prefix=COOKIE_PATH, dependencies=[Depends(enabled)])


def etagged(data: Any, if_none_match: str) -> Response:
    """JSON з міткою версії: панель опитує сервер щокілька секунд, і незмінна відповідь коштує їй лише 304."""
    body = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
    tag = f'"{hashlib.sha256(body).hexdigest()[:32]}"'
    headers = {"ETag": tag, "Cache-Control": "no-store"}
    if if_none_match.removeprefix("W/") == tag:  # nginx зі стисненням робить мітку «слабкою»
        return Response(status_code=304, headers=headers)
    return Response(body, media_type="application/json", headers=headers)


async def current_staff_id(token: Token = None) -> int:
    """401 — панель сама з'ясує чому (сеанс завершився чи доступ вимкнено) і покаже потрібний екран."""
    async with session_scope() as session:
        staff = await panel.session_staff(session, token)
        if staff is None or not staff.active:
            raise HTTPException(status_code=401, detail="session")
        await panel.touch(session, token)
        return staff.id


class LoginIn(BaseModel):
    code: Annotated[str, StringConstraints(min_length=1, max_length=32)]


def _me(staff: Staff) -> dict:
    return {"id": staff.id, "name": staff.signature, "role": staff.role, "canEditTexts": staff.is_head or staff.can_edit_texts}


async def _login_url() -> str | None:
    """Посилання на бота. None — Telegram вимкнено або не відповідає: лишається вхід за кодом."""
    if get_settings().bot_run_mode == "off":
        return None
    try:
        return f"https://t.me/{(await get_bot().me()).username}?start={panel.START_PAYLOAD}"
    except TelegramAPIError:
        log.warning("Telegram is unavailable, the panel shows code login only")
        return None


@router.get("/session")
async def get_session(token: Token = None) -> dict:
    async with session_scope() as session:
        staff = await panel.session_staff(session, token)
        if staff is not None and staff.active:
            return {"me": _me(staff)}
    return {"me": None, "disabled": staff is not None, "loginUrl": await _login_url()}


@router.post("/login", dependencies=[Depends(same_site)])
async def login(payload: LoginIn, response: Response, token: Token = None,
                user_agent: Annotated[str, Header()] = "") -> dict:
    s = get_settings()
    async with session_scope() as session:
        result = await panel.login(session, payload.code, panel.device_label(user_agent))
        if result is None:
            raise HTTPException(status_code=400, detail="bad code")
        await panel.logout(session, token)  # у цьому браузері міг лишитися вхід іншої людини
        raw, staff = result
        me = _me(staff)
    response.set_cookie(COOKIE, raw, max_age=s.panel_session_hours * 3600, path=COOKIE_PATH, httponly=True, samesite="strict",
                        secure=s.panel_base.startswith("https://"))
    log.info("Panel login: staff %d", me["id"])
    return {"me": me}


# Розділи панелі (panel/src/components/Shell.jsx): що саме відкривають — для статистики використання
Section = Literal["dialogs", "calls", "patients", "surveys", "stats", "sources", "texts", "orders", "audit", "settings"]


class ViewIn(BaseModel):
    section: Section


@router.post("/view", dependencies=[Depends(same_site)])
async def view(payload: ViewIn, staff_id: Annotated[int, Depends(current_staff_id)]) -> dict:
    async with session_scope() as session:
        events.track(session, "panel.view", staff_id=staff_id, section=payload.section)
    return {"ok": True}


@router.post("/logout", dependencies=[Depends(same_site)])
async def logout(response: Response, token: Token = None) -> dict:
    async with session_scope() as session:
        await panel.logout(session, token)
    response.delete_cookie(COOKIE, path=COOKIE_PATH)
    return {"ok": True}

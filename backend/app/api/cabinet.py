"""API особистого кабінету пацієнта. Працює, лише якщо задано CABINET_URL.

Доступ: кожен запит бере людину із сеансу (cookie), а картки — з її прив'язок. Чужі й невідомі id — завжди 404.
Дії (POST) вимагають заголовок X-Cabinet. Застарілий екран — 409 з причиною, ClinicCards не відповідає — 503.
"""
from __future__ import annotations

import logging
from datetime import UTC, datetime
from typing import Annotated, Literal

from aiogram.exceptions import TelegramAPIError
from fastapi import APIRouter, Cookie, Depends, Header, HTTPException, Query, Response
from pydantic import BaseModel, Field, StringConstraints

from app.api.panel import etagged
from app.config import get_settings
from app.db.models import TgUser
from app.db.session import session_scope
from app.services import booking, cabinet, cabinet_data, connect, consents, events, linking, support, visit_answers
from app.services.cliniccards import get_cc
from app.services.panel import device_label
from app.services.visit_wishes import details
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
Uuid = Annotated[str, StringConstraints(pattern=r"^[0-9a-f-]{36}$")]
Text = Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]
Days = Annotated[list[Annotated[int, Field(ge=0, le=6)]], Field(max_length=7)]
Part = Literal["morning", "day", "evening"]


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
    section: Literal["home", "visits", "messages", "profile"]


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


class SeenIn(BaseModel):
    seen: Annotated[str, StringConstraints(max_length=16)]


class WishIn(SeenIn):
    request_id: Uuid
    action: Literal["move", "cancel"]
    reason: Literal["illness", "work", "family", "money", "clinic", "other"] | None = None
    days: Days = []
    part: Part | None = None
    comment: Text = ""


def _refused(exc: visit_answers.Refused) -> HTTPException:
    return HTTPException(status_code=503 if exc.detail == "offline" else 409, detail=exc.detail)


@router.post("/visits/{visit_id}/confirm", **post)
async def confirm(visit_id: str, body: SeenIn, me: Me) -> dict:
    async with session_scope() as session:
        found = await cabinet_data.own_visit(session, me, visit_id)
        if found is None:
            raise HTTPException(status_code=404, detail="visit")
        try:
            await visit_answers.confirm(session, bot_or_none(), get_cc(), me, found[0], body.seen)
        except visit_answers.Refused as exc:
            raise _refused(exc) from None
    return OK


@router.post("/visits/{visit_id}/request", **post)
async def ask(visit_id: str, body: WishIn, me: Me) -> dict:
    async with session_scope() as session:
        found = await cabinet_data.own_visit(session, me, visit_id)
        if found is None:
            raise HTTPException(status_code=404, detail="visit")
        wish = visit_answers.Wish(body.action, body.request_id, body.reason, body.days, body.part, body.comment)
        try:
            await visit_answers.ask(session, bot_or_none(), get_cc(), me, found[0], body.seen, wish)
        except visit_answers.Refused as exc:
            raise _refused(exc) from None
    return OK


@router.get("/visits/{visit_id}/calendar.ics")
async def calendar(visit_id: str, me: Me) -> Response:
    async with session_scope() as session:
        found = await cabinet_data.own_visit(session, me, visit_id)
        if found is None or found[0].missing_since is not None:
            raise HTTPException(status_code=404, detail="visit")
        body = cabinet_data.ics(found[0], f"{found[1].id}-{found[0].fingerprint}")
    return Response(body, media_type="text/calendar; charset=utf-8", headers={
        "Cache-Control": "no-store", "Content-Disposition": 'attachment; filename="bright.ics"', "X-Content-Type-Options": "nosniff"})


# ---------------------------------------------------------------- запис
@router.get("/doctors")
async def doctors(_: Me) -> dict:
    return {"doctors": [{"id": d.idx, "name": d.name, "specialty": d.specialty} for d in booking.bookable_doctors()]}


class BookingIn(BaseModel):
    request_id: Uuid
    card: Annotated[str, StringConstraints(max_length=16)] = ""
    doctor: int | None = None  # None — допомогти обрати
    kind: Literal["v", "c"] = "v"  # запис до лікаря | консультація
    via: Literal["call", "chat"]
    days: Days = []
    part: Part | None = None
    comment: Text = ""


@router.post("/booking", **post)
async def book(body: BookingIn, me: Me) -> dict:
    async with session_scope() as session:
        user = await session.get(TgUser, me)
        doctor = booking.doctor(body.doctor)
        if body.doctor is not None and doctor is None:
            raise HTTPException(status_code=409, detail="doctor")
        extra = []
        if body.card:
            card = await cabinet.open_card(session, me, body.card)
            if card is None:
                raise HTTPException(status_code=404, detail="card")
            if card.patient:
                extra.append(f"Для кого: {card.patient.firstname} {card.patient.lastname}".strip())
        phone = await booking.known_phone(session, user) if body.via == "call" else None
        if body.via == "call" and phone is None:
            raise HTTPException(status_code=409, detail="phone")
        extra += details(None, body.days, body.part, body.comment)
        intake = await booking.submit(session, bot_or_none(), user, booking.Booking(
            doctor, body.kind, body.via, phone, tuple(extra), "cabinet", body.request_id))
    return OK | {"offhours": intake.offhours_text}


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


class ConsentIn(BaseModel):
    kind: Literal["service", "marketing"]
    on: bool


@router.post("/consents", **post)
async def consent(body: ConsentIn, me: Me) -> dict:
    async with session_scope() as session:
        if await consents.has(session, me, body.kind) != body.on:
            await consents.record(session, me, body.kind, body.on, "cabinet", actor_tg_id=me)
    return OK


@router.post("/cards/{card}/detach", **post)
async def detach(card: str, me: Me) -> dict:
    async with session_scope() as session:
        found = next((c for c in await cabinet.cards(session, me) if c.id == card), None)
        if found is None:
            raise HTTPException(status_code=404, detail="card")
        await linking.revoke_link(session, found.link, me)
    return OK


@router.post("/link", **post)
async def link(me: Me) -> dict:
    """Запит на підключення картки — лише за номером, який підтвердив Telegram. Інакше номер просить бот."""
    async with session_scope() as session:
        user = await session.get(TgUser, me)
        if not user.phone_verified:
            raise HTTPException(status_code=409, detail="phone")
        if await linking.open_request(session, me) is None:
            await connect.by_phone(session, bot_or_none(), get_cc(), user, user.phone_verified)
    return OK


# Прохання, які виконує людина: у відділ турботи звичайним повідомленням
ASKS = {"change": "Прошу оновити дані картки", "card": "Прошу додати картку до кабінету", "access": "Прошу відновити доступ до картки",
        "copy": "Прошу надати копію моїх даних", "delete": "Прошу видалити дані мого кабінету"}
NEEDS_TEXT = {"change", "card"}


class AskIn(BaseModel):
    request_id: Uuid
    kind: Literal["change", "card", "access", "copy", "delete"]
    card: Annotated[str, StringConstraints(max_length=16)] = ""
    text: Text = ""


@router.post("/asks", **post)
async def patient_ask(body: AskIn, me: Me) -> dict:
    if body.kind in NEEDS_TEXT and not body.text:
        raise HTTPException(status_code=422, detail="text")
    async with session_scope() as session:
        head = ASKS[body.kind]
        if body.card:
            card = next((c for c in await cabinet.cards(session, me) if c.id == body.card), None)
            if card is None:
                raise HTTPException(status_code=404, detail="card")
            if card.patient:
                head += f" ({card.patient.firstname} {card.patient.lastname})"
        text = f"{head}: {body.text}" if body.text else head
        await support.patient_message(session, bot_or_none(), await session.get(TgUser, me), text, topic_hint=ASKS[body.kind],
                                      request_id=body.request_id)
    return OK

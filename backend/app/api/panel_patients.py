"""API розділу «Пацієнти» вебпанелі. Правила — у services/panel_patients.py, ті самі, що в боті."""
from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Path, Query, Response
from pydantic import BaseModel, StringConstraints, model_validator

from app.api.panel import COOKIE_PATH, current_staff_id, enabled, etagged, same_site
from app.api.panel_sources import _bot_username
from app.api.panel_stats import head_id
from app.config import get_settings
from app.db.models import Staff
from app.db.session import session_scope
from app.services import app_settings, panel_audit, panel_cabinet
from app.services import panel_patients as pp
from app.tg.dispatcher import bot_or_none

Me = Annotated[int, Depends(current_staff_id)]
Head = Annotated[int, Depends(head_id)]
PatientId = Annotated[str, Path(max_length=32, pattern=r"^t?[\w-]+$")]
router = APIRouter(prefix=f"{COOKIE_PATH}/patients", dependencies=[Depends(enabled)])
post = {"dependencies": [Depends(same_site)]}
OK = {"ok": True}
NOT_FOUND = {"patient", "request", "note", "tag", "chat", "visit"}


@asynccontextmanager
async def acting(me: int) -> AsyncIterator[tuple]:
    async with session_scope() as session:
        try:
            yield session, await session.get(Staff, me)
        except pp.Refused as e:
            detail = str(e)
            code = 404 if detail in NOT_FOUND else 403 if detail == "head" else 409
            raise HTTPException(status_code=code, detail=e.detail) from None


# ---------------------------------------------------------------- пошук
@router.get("")
async def search(me: Me, q: Annotated[str, Query(max_length=64)] = "", tag: int | None = None,
                 page: Annotated[int, Query(ge=0, le=1000)] = 0, if_none_match: Annotated[str, Header()] = "") -> Response:
    async with session_scope() as session:
        data = await pp.search(session, q.strip(), tag, page)
        data["tags"] = await pp.all_tags(session)
    return etagged(data, if_none_match)


# ---------------------------------------------------------------- запити на прив'язку (до /{patient_id}, щоб адреса не сплуталась)
@router.get("/requests")
async def link_requests(me: Me, if_none_match: Annotated[str, Header()] = "") -> Response:
    async with session_scope() as session:
        return etagged({"requests": await pp.requests(session)}, if_none_match)


class LinkIn(BaseModel):
    patient: Annotated[str, StringConstraints(max_length=32)]
    relation: Literal["self", "guardian"]


@router.post("/requests/{request_id}/link", **post)
async def link(request_id: int, body: LinkIn, me: Me) -> dict:
    async with acting(me) as (session, staff):
        done = await pp.confirm(session, bot_or_none(), request_id, body.patient, body.relation, staff)
        await panel_audit.track_patient(session, me, body.patient, "link", request=request_id)
    return {"done": done}


class CloseIn(BaseModel):
    result: Literal["done", "rejected"]


@router.post("/requests/{request_id}/close", **post)
async def close(request_id: int, body: CloseIn, me: Me) -> dict:
    async with acting(me) as (session, staff):
        await pp.close(session, bot_or_none(), request_id, body.result, staff)
        await panel_audit.track_patient(session, me, None, "reject" if body.result == "rejected" else "close", request=request_id)
    return OK


# ---------------------------------------------------------------- картка
@router.get("/{patient_id}")
async def card(patient_id: PatientId, me: Me, if_none_match: Annotated[str, Header()] = "") -> Response:
    async with acting(me) as (session, staff):
        data = await pp.card(session, patient_id, staff)
        data["allTags"] = await pp.all_tags(session)
        await panel_audit.track_patient(session, me, patient_id, "open")
    return etagged(data, if_none_match)


class NoteIn(BaseModel):
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=pp.NOTE_MAX)]


class TesterIn(BaseModel):
    on: bool


@router.post("/{patient_id}/tester", **post)
async def tester(patient_id: PatientId, body: TesterIn, me: Head) -> dict:
    """Додати всі чати людини в тестувальники або прибрати їх. Запис у журналі робить сам список тестувальників."""
    try:
        async with session_scope() as session:
            await app_settings.set_patient_tester(session, await session.get(Staff, me), patient_id, body.on)
    except app_settings.Refused as e:
        raise HTTPException(status_code=409, detail=str(e)) from None
    return OK


class CabinetIn(BaseModel):
    chat: int
    open: bool


@router.post("/{patient_id}/cabinet", **post)
async def cabinet_access(patient_id: PatientId, body: CabinetIn, me: Me) -> dict:
    """Закрити одній людині цю картку в кабінеті або відкрити знову. Діє з її наступного запиту."""
    async with acting(me) as (session, staff):
        if not await panel_cabinet.set_access(session, patient_id, body.chat, body.open, staff):
            raise pp.Refused("chat")
    return OK


@router.post("/{patient_id}/notes", **post)
async def add_note(patient_id: PatientId, body: NoteIn, me: Me) -> dict:
    async with acting(me) as (session, staff):
        note_id = await pp.add_note(session, patient_id, body.text, staff)
        await panel_audit.track_patient(session, me, patient_id, "note")
    return {"id": note_id}


@router.post("/{patient_id}/notes/{note_id}/delete", **post)
async def delete_note(patient_id: PatientId, note_id: int, me: Me) -> dict:
    async with acting(me) as (session, staff):
        await pp.delete_note(session, patient_id, note_id, staff)
        await panel_audit.track_patient(session, me, patient_id, "note_delete")
    return OK


class TagIn(BaseModel):
    tag: int | None = None
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=pp.TAG_MAX)] | None = None
    on: bool = True

    @model_validator(mode="after")
    def one(self) -> TagIn:
        if (self.tag is None) == (self.name is None):
            raise ValueError("потрібен або tag, або name")
        return self


@router.post("/{patient_id}/tags", **post)
async def tag(patient_id: PatientId, body: TagIn, me: Me) -> dict:
    async with acting(me) as (session, staff):
        await pp.set_tag(session, patient_id, staff, tag_id=body.tag, name=body.name, on=body.on)
        await panel_audit.track_patient(session, me, patient_id, "tag")
    return OK


class ContactIn(BaseModel):
    channel: Literal["telegram", "call", "sms"] | None = None
    time: Annotated[str, StringConstraints(strip_whitespace=True, max_length=pp.TIME_MAX)] | None = None


@router.post("/{patient_id}/contact", **post)
async def contact(patient_id: PatientId, body: ContactIn, me: Me) -> dict:
    async with acting(me) as (session, staff):
        await pp.set_contact(session, patient_id, staff, channel=body.channel, time=body.time)
        await panel_audit.track_patient(session, me, patient_id, "contact")
    return OK


@router.post("/{patient_id}/visits/{visit_id}/survey", **post)
async def survey(patient_id: PatientId, visit_id: Annotated[str, Path(max_length=64)], me: Me) -> dict:
    """Попросити пацієнта оцінити завершений візит. Одне запрошення на візит."""
    async with acting(me) as (session, _):
        await pp.send_survey(session, bot_or_none(), patient_id, visit_id)
        await panel_audit.track_patient(session, me, patient_id, "survey")
    return OK


@router.post("/{patient_id}/invite", **post)
async def invite(patient_id: PatientId, me: Me) -> dict:
    username = await _bot_username()
    if username is None:
        raise HTTPException(status_code=409, detail="telegram")
    async with acting(me) as (session, staff):
        raw = await pp.invite(session, patient_id, staff)
        await panel_audit.track_patient(session, me, patient_id, "invite")
    return {"link": f"https://t.me/{username}?start={raw}", "hours": get_settings().invite_ttl_hours}

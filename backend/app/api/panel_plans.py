"""API планів лікування у вебпанелі (картка пацієнта → «План лікування»). Правила — у services/plans.py."""
from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, StringConstraints
from sqlalchemy import select

from app.api.panel import enabled, same_site
from app.api.panel_patients import OK, Me, PatientId
from app.api.panel_patients import router as patients_router
from app.db.models import CcPatient, CcStaff, Staff, TreatmentPlan
from app.db.session import session_scope
from app.services import panel_audit, plan_source, plans
from app.services.cliniccards import ClinicCardsError, get_cc
from app.tg.dispatcher import bot_or_none

log = logging.getLogger("plans")


def plans_on() -> None:
    if not plans.enabled():
        raise HTTPException(status_code=404)


router = APIRouter(prefix=f"{patients_router.prefix}/{{patient_id}}", dependencies=[Depends(enabled), Depends(plans_on)])
post = {"dependencies": [Depends(same_site)]}


@asynccontextmanager
async def acting(me: int) -> AsyncIterator[tuple]:
    async with session_scope() as session:
        try:
            yield session, await session.get(Staff, me)
        except plans.Refused as e:
            detail = str(e)
            raise HTTPException(status_code=404 if detail in ("plan", "patient", "chat") else 409, detail=detail) from None


@asynccontextmanager
async def editing(me: int, patient_id: str, plan_id: int) -> AsyncIterator[tuple]:
    async with acting(me) as (session, staff):
        yield session, staff, await plans.get(session, patient_id, plan_id, lock=True)


@router.get("/plans")
async def list_plans(patient_id: PatientId, me: Me) -> dict:
    async with session_scope() as session:
        return {"plans": await plans.for_panel(session, patient_id)}


@router.get("/plan-source")
async def source(patient_id: PatientId, me: Me) -> dict:
    """План із ClinicCards: лише читання. Кілька секунд, тож з'єднання з базою на цей час не тримаємо."""
    async with session_scope() as session:
        if await session.get(CcPatient, patient_id) is None:
            raise HTTPException(status_code=404, detail="patient")
        await panel_audit.track_patient(session, me, patient_id, "plan_source")
        staff = {s.doctor_id: (f"{s.lastname} {s.firstname}".strip(), s.role) for s in await session.scalars(select(CcStaff))}
    try:
        return await plan_source.load(get_cc(), patient_id, staff)
    except ClinicCardsError as e:
        log.warning("Plan source failed: %s", e)
        raise HTTPException(status_code=424, detail="cliniccards") from None


@router.post("/plans", **post)
async def create(patient_id: PatientId, body: plans.Body, me: Me) -> dict:
    async with acting(me) as (session, staff):
        return await plans.details(session, await plans.create(session, patient_id, body, staff))


@router.get("/plans/{plan_id}")
async def read(patient_id: PatientId, plan_id: int, me: Me) -> dict:
    async with acting(me) as (session, _):
        plan: TreatmentPlan = await plans.get(session, patient_id, plan_id)
        await panel_audit.track_patient(session, me, patient_id, "plan_open")
        return await plans.details(session, plan)


class RevIn(BaseModel):
    rev: int


class SaveIn(RevIn):
    body: plans.Body


class ApproveIn(RevIn):
    doctor: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=128)]


@router.post("/plans/{plan_id}", **post)
async def save(patient_id: PatientId, plan_id: int, data: SaveIn, me: Me) -> dict:
    async with editing(me, patient_id, plan_id) as (session, staff, plan):
        await plans.save(session, plan, data.rev, data.body, staff)
        return await plans.details(session, plan)


@router.post("/plans/{plan_id}/submit", **post)
async def submit(patient_id: PatientId, plan_id: int, data: RevIn, me: Me) -> dict:
    async with editing(me, patient_id, plan_id) as (session, staff, plan):
        await plans.submit(session, plan, data.rev, staff)
        return await plans.details(session, plan)


@router.post("/plans/{plan_id}/approve", **post)
async def approve(patient_id: PatientId, plan_id: int, data: ApproveIn, me: Me) -> dict:
    async with editing(me, patient_id, plan_id) as (session, staff, plan):
        await plans.approve(session, plan, data.rev, data.doctor, staff)
        return await plans.details(session, plan)


@router.post("/plans/{plan_id}/publish", **post)
async def publish(patient_id: PatientId, plan_id: int, data: RevIn, me: Me) -> dict:
    async with editing(me, patient_id, plan_id) as (session, staff, plan):
        sent = await plans.publish(session, bot_or_none(), plan, data.rev, staff)
        return await plans.details(session, plan) | {"sent": sent}


@router.post("/plans/{plan_id}/hide", **post)
async def hide(patient_id: PatientId, plan_id: int, me: Me) -> dict:
    async with editing(me, patient_id, plan_id) as (session, staff, plan):
        await plans.hide(session, plan, staff)
        return await plans.details(session, plan)


class CareIn(BaseModel):
    chat: int
    open: bool


@router.post("/care", **post)
async def care(patient_id: PatientId, body: CareIn, me: Me) -> dict:
    async with acting(me) as (session, staff):
        await plans.set_care(session, patient_id, body.chat, body.open, staff)
    return OK

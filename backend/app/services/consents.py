"""Згоди: лише додаємо записи; чинний стан — останній запис цього виду."""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Consent


async def record(session: AsyncSession, tg_user_id: int, kind: str, granted: bool, source: str,
                 actor_tg_id: int | None = None, patient_id: str | None = None) -> Consent:
    row = Consent(tg_user_id=tg_user_id, kind=kind, granted=granted, source=source,
                  actor_tg_id=actor_tg_id, patient_id=patient_id)
    session.add(row)
    await session.flush()
    return row


async def current(session: AsyncSession, tg_user_id: int, kind: str) -> Consent | None:
    return await session.scalar(
        select(Consent).where(Consent.tg_user_id == tg_user_id, Consent.kind == kind).order_by(Consent.id.desc()).limit(1)
    )


async def has(session: AsyncSession, tg_user_id: int, kind: str) -> bool:
    row = await current(session, tg_user_id, kind)
    return bool(row and row.granted)

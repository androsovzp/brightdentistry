from __future__ import annotations

from aiogram.types import User
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc
from app.db.models import CcPatient, PatientLink, TgUser


def tg_search_text(u: TgUser) -> str:
    parts = [u.first_name, u.last_name, u.username and f"@{u.username}", u.phone_verified, str(u.tg_user_id)]
    return " ".join(p for p in parts if p).lower()


async def upsert_tg_user(session: AsyncSession, user: User) -> TgUser:
    row = await session.get(TgUser, user.id)
    now = now_utc()
    if row is None:
        row = TgUser(tg_user_id=user.id, started_at=now)
        session.add(row)
    row.username = user.username
    row.first_name = user.first_name
    row.last_name = user.last_name
    row.last_seen_at = now
    row.blocked_at = None  # людина пише боту — отже, не заблокувала
    row.search_text = tg_search_text(row)
    return row


async def confirmed_patient_ids(session: AsyncSession, tg_user_id: int) -> list[str]:
    rows = await session.scalars(
        select(PatientLink.patient_id).where(PatientLink.tg_user_id == tg_user_id, PatientLink.status == "confirmed")
    )
    return list(rows)


async def confirmed_links(session: AsyncSession, tg_user_id: int) -> list[tuple[PatientLink, CcPatient | None]]:
    rows = await session.execute(
        select(PatientLink, CcPatient)
        .join(CcPatient, CcPatient.patient_id == PatientLink.patient_id, isouter=True)
        .where(PatientLink.tg_user_id == tg_user_id, PatientLink.status == "confirmed")
        .order_by(PatientLink.id)
    )
    return [(link, patient) for link, patient in rows.all()]


async def chats_for_patient(session: AsyncSession, patient_id: str) -> list[int]:
    rows = await session.scalars(
        select(PatientLink.tg_user_id).where(PatientLink.patient_id == patient_id, PatientLink.status == "confirmed")
    )
    return list(rows)


async def patient_label_for_user(session: AsyncSession, tg_user: TgUser) -> str:
    """Як показувати людину рецепції: «Telegram-ім'я · ПІБ з картки»."""
    links = await confirmed_links(session, tg_user.tg_user_id)
    names = [p.full_name for _, p in links if p]
    label = tg_user.display_name
    if names:
        label += " · " + ", ".join(names)
    return label

"""Працівники: список задається змінними оточення, роль і підпис — у БД."""
from __future__ import annotations

import logging

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.models import Staff

log = logging.getLogger("staff")


async def seed_staff(session: AsyncSession) -> list[Staff]:
    """Синхронізує таблицю staff з BRIGHT_ADMIN_IDS / BRIGHT_HEAD_ADMIN_IDS / BRIGHT_DUTY_ADMIN_ID."""
    s = get_settings()
    heads = s.head_admin_ids
    admins = [i for i in s.admin_ids if i not in heads]
    wanted = {i: "head" for i in heads} | {i: "admin" for i in admins}
    if s.bright_duty_admin_id and s.bright_duty_admin_id not in wanted:
        wanted[s.bright_duty_admin_id] = "admin"
    signatures = s.staff_signatures

    existing = {row.tg_user_id: row for row in await session.scalars(select(Staff))}
    admin_no = 0
    for tg_id, role in wanted.items():
        if role == "admin":
            admin_no += 1
        default_sig = "Менеджер Bright" if role == "head" else f"Адміністратор Bright {admin_no}"
        row = existing.get(tg_id)
        if row is None:
            row = Staff(tg_user_id=tg_id)
            session.add(row)
        row.role = role
        row.active = True
        if tg_id in signatures:
            row.signature = signatures[tg_id]
        elif not row.signature:
            row.signature = default_sig
        row.is_duty = tg_id == s.bright_duty_admin_id
    for tg_id, row in existing.items():
        if tg_id not in wanted:
            row.active = False
            row.is_duty = False
    await session.flush()
    rows = [r for r in await session.scalars(select(Staff).where(Staff.active.is_(True)))]
    log.info("Staff: %d active (%s)", len(rows), ", ".join(f"{r.signature}" for r in rows))
    return rows


async def get_staff_by_tg(session: AsyncSession, tg_user_id: int) -> Staff | None:
    return await session.scalar(select(Staff).where(Staff.tg_user_id == tg_user_id, Staff.active.is_(True)))


async def active_staff(session: AsyncSession) -> list[Staff]:
    return list(await session.scalars(select(Staff).where(Staff.active.is_(True)).order_by(Staff.id)))


async def duty_staff(session: AsyncSession) -> Staff | None:
    return await session.scalar(select(Staff).where(Staff.active.is_(True), Staff.is_duty.is_(True)))


async def fallback_recipients(session: AsyncSession) -> list[Staff]:
    """Кому сповіщати, якщо відповідального немає: черговий, інакше — всі активні."""
    duty = await duty_staff(session)
    return [duty] if duty else await active_staff(session)

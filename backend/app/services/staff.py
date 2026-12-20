"""Працівники: перших задає env (BRIGHT_*_IDS), далі команду ведуть у боті («⚙️ Налаштування → Працівники»)."""
from __future__ import annotations

import hashlib
import logging
import re
import secrets
from datetime import timedelta

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc
from app.config import get_settings
from app.db.models import DeepLinkToken, Staff, TgUser
from app.services import runtime

log = logging.getLogger("staff")


async def seed_staff(session: AsyncSession) -> list[Staff]:
    """Початкове заповнення з BRIGHT_ADMIN_IDS / BRIGHT_HEAD_ADMIN_IDS / BRIGHT_DUTY_ADMIN_ID.

    Далі команду ведуть у боті («⚙️ Налаштування → Працівники»), тому env лише додає відсутніх людей
    і нікого не вимикає та не перезаписує. Виняток — захист від блокування: головні з BRIGHT_HEAD_ADMIN_IDS
    на кожному старті активні й мають роль head.
    """
    s = get_settings()
    heads = s.head_admin_ids
    admins = [i for i in s.admin_ids if i not in heads]
    wanted = {i: "head" for i in heads} | {i: "admin" for i in admins}
    if s.bright_duty_admin_id and s.bright_duty_admin_id not in wanted:
        wanted[s.bright_duty_admin_id] = "admin"
    signatures = s.staff_signatures

    existing = {row.tg_user_id: row for row in await session.scalars(select(Staff))}
    for tg_id, role in wanted.items():
        row = existing.get(tg_id)
        if row is None:
            row = Staff(tg_user_id=tg_id, role=role, active=True, is_duty=False,
                        signature=signatures.get(tg_id) or await _default_signature(session, role))
            session.add(row)
            await session.flush()
        elif role == "head":
            row.role, row.active = "head", True
    if s.bright_duty_admin_id and runtime.value(runtime.DUTY) is None:
        duty_set = await session.scalar(select(Staff.id).where(Staff.is_duty.is_(True), Staff.active.is_(True)))
        if duty_set is None:
            for row in await session.scalars(select(Staff)):
                row.is_duty = row.tg_user_id == s.bright_duty_admin_id
    for row, user in (await session.execute(
            select(Staff, TgUser).join(TgUser, TgUser.tg_user_id == Staff.tg_user_id))).tuples():
        fill_name(row, user)
    await session.flush()
    rows = [r for r in await session.scalars(select(Staff).where(Staff.active.is_(True)))]
    log.info("Staff: %d active (%s)", len(rows), ", ".join(f"{r.signature}" for r in rows))
    return rows


async def _default_signature(session: AsyncSession, role: str) -> str:
    if role == "head":
        return "Менеджер Bright"
    n = await session.scalar(select(func.count()).select_from(Staff).where(Staff.role == "admin")) or 0
    return f"Адміністратор Bright {n + 1}"


_DEFAULT_SIGNATURE = re.compile(r"Менеджер Bright|Адміністратор Bright \d+")


def fill_name(row: Staff, user: TgUser) -> None:
    """Стандартний підпис («Менеджер Bright») однаковий у кількох людей — замінюємо його іменем з Telegram.

    Підпис, який задали вручну в «Працівниках», не чіпаємо.
    """
    if _DEFAULT_SIGNATURE.fullmatch(row.signature) and (user.first_name or user.last_name or user.username):
        row.signature = user.display_name[:60]


def env_head(tg_id: int) -> bool:
    """Головні з Render: у боті їх не вимкнути й не понизити (на старті все одно повернуться)."""
    return tg_id in get_settings().head_admin_ids


# ---------------------------------------------------------------- керування командою з бота
STAFF_INVITE_PREFIX = "stf_"


async def create_staff_invite(session: AsyncSession, role: str, created_by: int) -> str:
    if role not in ("admin", "head"):
        raise ValueError(role)
    raw = STAFF_INVITE_PREFIX + secrets.token_urlsafe(24)
    session.add(DeepLinkToken(kind="staff", token_sha256=hashlib.sha256(raw.encode()).hexdigest(),
                              payload={"role": role}, created_by=created_by,
                              expires_at=now_utc() + timedelta(hours=STAFF_INVITE_TTL_HOURS)))
    await session.flush()
    return raw


STAFF_INVITE_TTL_HOURS = 24


async def consume_staff_invite(session: AsyncSession, raw: str, user: TgUser) -> tuple[Staff | None, DeepLinkToken | None]:
    """Повертає (працівник, токен). (None, None) — посилання недійсне; (staff, None) — людина вже в команді."""
    current = await get_staff_by_tg(session, user.tg_user_id)
    if current is not None:
        return current, None
    now = now_utc()
    token = await session.scalar(select(DeepLinkToken).where(
        DeepLinkToken.kind == "staff", DeepLinkToken.token_sha256 == hashlib.sha256(raw.encode()).hexdigest()))
    if token is None:
        return None, None
    res = await session.execute(update(DeepLinkToken).where(
        DeepLinkToken.id == token.id, DeepLinkToken.used_at.is_(None), DeepLinkToken.expires_at > now)
        .values(used_at=now, used_by=user.tg_user_id))
    if res.rowcount != 1:
        return None, None
    role = token.payload.get("role", "admin")
    row = await session.scalar(select(Staff).where(Staff.tg_user_id == user.tg_user_id))
    if row is None:
        row = Staff(tg_user_id=user.tg_user_id, role=role, is_duty=False, active=True,
                    signature=await _default_signature(session, role))
        session.add(row)
    else:  # колись працював — повертаємо
        row.role, row.active = role, True
    fill_name(row, user)
    await session.flush()
    return row, token


async def set_duty(session: AsyncSession, staff_id: int | None, actor_tg_id: int) -> None:
    for row in await session.scalars(select(Staff)):
        row.is_duty = row.id == staff_id and row.active
    await runtime.put(session, runtime.DUTY, staff_id or 0, actor_tg_id)


async def deactivate(session: AsyncSession, row: Staff, actor: Staff) -> str | None:
    """None — успіх, інакше причина відмови."""
    if row.id == actor.id:
        return "Себе вимкнути не можна"
    if env_head(row.tg_user_id):
        return "Цього головного адміністратора задано в Render — вимкнути можна лише там"
    if row.is_head:
        heads = await session.scalar(select(func.count()).select_from(Staff).where(
            Staff.active.is_(True), Staff.role == "head"))
        if heads <= 1:
            return "Це останній головний адміністратор"
    row.active, row.is_duty = False, False
    await session.flush()
    return None


async def set_role(session: AsyncSession, row: Staff, role: str, actor: Staff) -> str | None:
    if role not in ("admin", "head"):
        return "Невідома роль"
    if row.id == actor.id:
        return "Свою роль змінити не можна"
    if role == "admin" and env_head(row.tg_user_id):
        return "Цього головного адміністратора задано в Render — змінити роль можна лише там"
    row.role = role
    await session.flush()
    return None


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

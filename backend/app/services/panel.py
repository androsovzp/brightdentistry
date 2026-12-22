"""Вхід у вебпанель: бот видає працівникові одноразовий код, браузер міняє його на сесію.

Сесію отримує лише той браузер, де відкрили посилання або ввели код. Тому чуже посилання «підтвердіть вхід»
адміністраторові не підсунути: підтверджувати в боті нічого.
"""
from __future__ import annotations

import hashlib
import secrets
from datetime import timedelta

from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc
from app.config import get_settings
from app.db.models import DeepLinkToken, PanelSession, Staff
from app.services import events

START_PAYLOAD = "panel"  # t.me/<bot>?start=panel
CODE_TTL_MINUTES = 5
CODE_LENGTH = 8
_ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ"  # без 0/O, 1/I/L: код можуть переписувати з телефона


def _sha(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


async def create_code(session: AsyncSession, staff: Staff) -> str:
    """Новий код скасовує попередні невикористані коди цієї людини."""
    now = now_utc()
    await session.execute(update(DeepLinkToken).where(
        DeepLinkToken.kind == "panel", DeepLinkToken.created_by == staff.tg_user_id, DeepLinkToken.used_at.is_(None),
        DeepLinkToken.expires_at > now).values(expires_at=now))
    code = "".join(secrets.choice(_ALPHABET) for _ in range(CODE_LENGTH))
    session.add(DeepLinkToken(kind="panel", token_sha256=_sha(code), created_by=staff.tg_user_id,
                              expires_at=now + timedelta(minutes=CODE_TTL_MINUTES)))
    await session.flush()
    return code


def login_link(code: str) -> str:
    """Код — після #: ця частина адреси не потрапляє на сервер і в журнали."""
    return f"{get_settings().panel_base}/#/login/{code}"


async def login(session: AsyncSession, code: str) -> tuple[str, Staff] | None:
    """Повертає (токен для cookie, працівник) або None, якщо код чужий, використаний чи застарів."""
    code = "".join(ch for ch in code.upper() if ch.isalnum())
    now = now_utc()
    # Одним запитом: два одночасні входи з тим самим кодом не пройдуть
    tg_id = await session.scalar(update(DeepLinkToken).where(
        DeepLinkToken.kind == "panel", DeepLinkToken.token_sha256 == _sha(code), DeepLinkToken.used_at.is_(None),
        DeepLinkToken.expires_at > now).values(used_at=now, used_by=DeepLinkToken.created_by)
        .returning(DeepLinkToken.created_by).execution_options(synchronize_session=False))
    staff = await session.scalar(select(Staff).where(Staff.tg_user_id == tg_id, Staff.active.is_(True))) if tg_id else None
    if staff is None:
        return None
    raw = secrets.token_urlsafe(32)
    session.add(PanelSession(token_sha256=_sha(raw), staff_id=staff.id,
                             expires_at=now + timedelta(hours=get_settings().panel_session_hours)))
    events.track(session, "panel.login", staff_id=staff.id)
    return raw, staff


async def session_staff(session: AsyncSession, raw: str | None) -> Staff | None:
    """Працівник за cookie. Може бути вже вимкненим — перевіряйте `active`."""
    if not raw:
        return None
    return await session.scalar(select(Staff).join(PanelSession, PanelSession.staff_id == Staff.id).where(
        PanelSession.token_sha256 == _sha(raw), PanelSession.expires_at > now_utc()))


async def logout(session: AsyncSession, raw: str | None) -> None:
    if raw:
        await session.execute(delete(PanelSession).where(PanelSession.token_sha256 == _sha(raw)))

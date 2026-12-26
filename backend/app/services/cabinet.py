"""Особистий кабінет пацієнта: хто входить, сеанси та картки, які людині можна бачити.

Увійти можна лише через Telegram, з яким картку вже прив'язано: підписаними даними кнопки в боті (initData) або одноразовим
посиланням від бота. Які картки доступні, сервер щоразу визначає із сеансу: id з адреси чи тіла запиту сам доступу не дає.
"""
from __future__ import annotations

import hashlib
import secrets
from dataclasses import dataclass
from datetime import date, timedelta

from aiogram.utils.web_app import safe_parse_webapp_init_data
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc, today_local
from app.config import get_settings
from app.db.helpers import insert_ignore
from app.db.models import CabinetSession, CcPatient, DeepLinkToken, PatientLink, Staff
from app.services import events, runtime
from app.services.users import confirmed_links

START_PAYLOAD = "cabinet"  # t.me/<bot>?start=cabinet
CONNECT_PAYLOAD = "connect"  # t.me/<bot>?start=connect — надати номер, щоб ми знайшли картку
CODE_TTL = timedelta(minutes=5)
SEEN_EVERY = timedelta(minutes=5)
ADULT = 18


def _sha(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


async def allowed(session: AsyncSession, tg_user_id: int) -> bool:
    """Поки кабінет не відкрито для всіх, ним користуються лише працівники й тестувальники."""
    if not get_settings().cabinet_base:
        return False
    if runtime.flag("cabinet_public") or tg_user_id in runtime.testers():
        return True
    return await session.scalar(select(Staff.id).where(Staff.tg_user_id == tg_user_id, Staff.active.is_(True))) is not None


# ---------------------------------------------------------------- вхід
async def create_code(session: AsyncSession, tg_user_id: int) -> str:
    """Код для посилання з бота. Новий скасовує попередні невикористані."""
    now = now_utc()
    await session.execute(update(DeepLinkToken).where(
        DeepLinkToken.kind == "cabinet", DeepLinkToken.created_by == tg_user_id, DeepLinkToken.used_at.is_(None),
        DeepLinkToken.expires_at > now).values(expires_at=now))
    code = secrets.token_urlsafe(24)
    session.add(DeepLinkToken(kind="cabinet", token_sha256=_sha(code), created_by=tg_user_id, expires_at=now + CODE_TTL))
    await session.flush()
    return code


def login_link(code: str) -> str:
    """Код — після #: ця частина адреси не потрапляє на сервер і в журнали."""
    return f"{get_settings().cabinet_base}/#/login/{code}"


async def _by_code(session: AsyncSession, code: str) -> int | None:
    now = now_utc()
    # Одним запитом: два одночасні входи з тим самим кодом не пройдуть
    return await session.scalar(update(DeepLinkToken).where(
        DeepLinkToken.kind == "cabinet", DeepLinkToken.token_sha256 == _sha(code), DeepLinkToken.used_at.is_(None),
        DeepLinkToken.expires_at > now).values(used_at=now, used_by=DeepLinkToken.created_by)
        .returning(DeepLinkToken.created_by).execution_options(synchronize_session=False))


async def _by_init_data(session: AsyncSession, init_data: str) -> int | None:
    """Кнопка бота відкрила кабінет усередині Telegram: дані підписано токеном бота. Діють 5 хвилин і лише раз."""
    try:
        data = safe_parse_webapp_init_data(get_settings().bright_bot_token, init_data)
    except (ValueError, TypeError):
        return None
    now = now_utc()
    if data.user is None or not data.hash or not now - CODE_TTL <= data.auth_date <= now + timedelta(minutes=1):
        return None
    fresh = await insert_ignore(session, DeepLinkToken, {
        "kind": "cabinet", "token_sha256": _sha(f"init:{data.hash}"), "payload": {}, "created_by": data.user.id, "created_at": now,
        "expires_at": now + CODE_TTL, "used_at": now, "used_by": data.user.id}, ["token_sha256"])
    return data.user.id if fresh else None


async def login(session: AsyncSession, *, code: str = "", init_data: str = "", device: str = "") -> tuple[str, int] | None:
    """Повертає (токен для cookie, tg_user_id) або None, якщо код чи дані кнопки не діють."""
    tg_id = await (_by_init_data(session, init_data) if init_data else _by_code(session, code))
    if tg_id is None:
        return None
    raw, now = secrets.token_urlsafe(32), now_utc()
    if await allowed(session, tg_id):
        session.add(CabinetSession(token_sha256=_sha(raw), tg_user_id=tg_id, device=device[:64], last_seen_at=now,
                                   expires_at=now + timedelta(days=get_settings().cabinet_session_days)))
        events.track(session, "cabinet.login", tg_user_id=tg_id, device=device, via="bot" if init_data else "link")
    return raw, tg_id


# ---------------------------------------------------------------- сеанси
async def current(session: AsyncSession, raw: str | None) -> CabinetSession | None:
    """Чинний сеанс за cookie. Строк відсувається з кожним використанням, але в базу пишемо не частіше ніж раз на 5 хв."""
    if not raw:
        return None
    now = now_utc()
    row = await session.scalar(select(CabinetSession).where(CabinetSession.token_sha256 == _sha(raw), CabinetSession.expires_at > now))
    if row is None or not await allowed(session, row.tg_user_id):
        return None
    if row.last_seen_at < now - SEEN_EVERY:
        row.last_seen_at, row.expires_at = now, now + timedelta(days=get_settings().cabinet_session_days)
    return row


async def sessions(session: AsyncSession, tg_user_id: int) -> list[CabinetSession]:
    return list(await session.scalars(select(CabinetSession).where(
        CabinetSession.tg_user_id == tg_user_id, CabinetSession.expires_at > now_utc()).order_by(CabinetSession.last_seen_at.desc())))


async def end_session(session: AsyncSession, tg_user_id: int, session_id: int) -> bool:
    """Людина завершує власний сеанс, зокрема на іншому пристрої. False — такого сеансу в неї немає."""
    done = await session.execute(delete(CabinetSession).where(CabinetSession.id == session_id, CabinetSession.tg_user_id == tg_user_id))
    if done.rowcount:
        events.track(session, "cabinet.logout", tg_user_id=tg_user_id)
    return bool(done.rowcount)


async def logout(session: AsyncSession, raw: str | None) -> None:
    if raw and (row := await session.scalar(select(CabinetSession).where(CabinetSession.token_sha256 == _sha(raw)))):
        await end_session(session, row.tg_user_id, row.id)


# ---------------------------------------------------------------- картки
@dataclass(frozen=True)
class Card:
    id: str  # випадковий на вигляд і свій для кожної людини: номера ClinicCards в адресах немає
    link: PatientLink
    patient: CcPatient | None
    reason: str | None  # чому закрито: clinic — закрила команда, adult — дитині виповнилося 18; None — картка відкрита

    @property
    def closed(self) -> bool:
        return self.reason is not None

    @property
    def patient_id(self) -> str:
        return self.link.patient_id

    @property
    def child(self) -> bool:
        """Картка підопічного або дитини до 14 років, яку підключено за номером когось із батьків."""
        years = age(self.patient.birthday) if self.patient else None
        return self.link.relation == "guardian" or (years is not None and years < 14)


def birth_date(raw: str | None) -> date | None:
    try:
        return date.fromisoformat((raw or "")[:10])
    except ValueError:
        return None


def age(raw: str | None) -> int | None:
    born = birth_date(raw)
    if born is None:
        return None
    today = today_local()
    return today.year - born.year - ((today.month, today.day) < (born.month, born.day))


def card_id(link: PatientLink) -> str:
    return _sha(f"card:{link.id}:{link.tg_user_id}:{link.patient_id}")[:16]


def closed_reason(link: PatientLink, patient: CcPatient | None) -> str | None:
    if link.cabinet_closed_at is not None:
        return "clinic"
    years = age(patient.birthday) if patient else None
    return "adult" if link.relation == "guardian" and years is not None and years >= ADULT else None


async def cards(session: AsyncSession, tg_user_id: int) -> list[Card]:
    """Картки людини: спершу власна, тоді решта. Закриті лишаються у списку з поясненням, але даних не дають."""
    out = []
    for link, patient in await confirmed_links(session, tg_user_id):
        out.append(Card(card_id(link), link, patient, closed_reason(link, patient)))
    return sorted(out, key=lambda c: (c.child, c.link.id))


async def open_card(session: AsyncSession, tg_user_id: int, cid: str) -> Card | None:
    return next((c for c in await cards(session, tg_user_id) if c.id == cid and not c.closed), None)

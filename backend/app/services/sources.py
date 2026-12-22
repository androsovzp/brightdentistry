"""Екран «Джерела» вебпанелі: мічені посилання на бота, їхні QR-коди й числа за період.

Правила атрибуції — у services/traffic.py, ті самі, що в боті. Тут лише перелік, зміни довідника й QR.
Працівників серед людей не рахуємо, як і в статистиці.
"""
from __future__ import annotations

import io
from datetime import timedelta
from typing import Any

import segno
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc, to_local
from app.db.models import BotEntry, Event, PatientLink, Staff, TgUser, TrafficSource
from app.services import traffic

PERIODS = (7, 30, 90, 0)  # 0 — увесь час
SYSTEM = {"invite"}  # бот ставить сам (персональне запрошення за токеном): посилання не роздають і в архів не прибирають
LABEL_MAX = 96


def _since(days: int):
    return now_utc() - timedelta(days=days) if days else None


async def listing(session: AsyncSession, days: int, bot_username: str | None) -> dict[str, Any]:
    """Усі джерела (і архівні) з числами за період. bot_username None — Telegram вимкнено, посилань немає."""
    since = _since(days)
    staff = set(await session.scalars(select(Staff.tg_user_id)))
    users_q = select(TgUser.tg_user_id, TgUser.source_id)
    if since:
        users_q = users_q.where(TgUser.started_at >= since)
    users = [(uid, src) for uid, src in (await session.execute(users_q)).all() if uid not in staff]

    entries_q = select(BotEntry.source_id, BotEntry.tg_user_id).where(BotEntry.source_id.is_not(None)).distinct()
    if since:
        entries_q = entries_q.where(BotEntry.created_at >= since)
    entered: dict[int, set[int]] = {}
    for src, uid in (await session.execute(entries_q)).all():
        if uid not in staff:
            entered.setdefault(src, set()).add(uid)

    linked = set(await session.scalars(select(PatientLink.tg_user_id).where(PatientLink.status == "confirmed")))
    booked_q = select(Event.tg_user_id).where(Event.name == "booking.request")
    if since:
        booked_q = booked_q.where(Event.at >= since)
    booked = set(await session.scalars(booked_q))

    by_source: dict[int | None, list[int]] = {}
    for uid, src in users:
        by_source.setdefault(src, []).append(uid)

    authors = dict((await session.execute(select(Staff.tg_user_id, Staff.signature))).all())
    rows = []
    for s in await session.scalars(select(TrafficSource).order_by(TrafficSource.id)):
        mine = by_source.get(s.id, [])
        rows.append({
            "id": s.id, "code": s.code, "category": s.category, "label": s.label, "active": s.active,
            "system": s.code in SYSTEM,
            "link": traffic.link(bot_username, s.code) if bot_username and s.code not in SYSTEM else None,
            "createdAt": to_local(s.created_at).date().isoformat() if s.created_at else None,
            "createdBy": authors.get(s.created_by),
            "new": len(mine), "linked": sum(1 for u in mine if u in linked), "booked": sum(1 for u in mine if u in booked),
            "entries": len(entered.get(s.id, ())),
        })
    unknown = by_source.get(None, [])
    return {
        "days": days, "bot": bot_username,
        "total": len(users), "unknown": len(unknown),
        "sources": rows,
    }


async def create(session: AsyncSession, category: str, label: str, staff_tg_id: int) -> TrafficSource:
    return await traffic.create_source(session, category, label, staff_tg_id)


class Refused(Exception):
    """Зміну не можна зробити: причина — для панелі."""


async def update(session: AsyncSession, source_id: int, *, label: str | None, active: bool | None) -> TrafficSource:
    src = await session.get(TrafficSource, source_id, with_for_update=True)
    if src is None:
        raise Refused("source")
    if active is not None and src.code in SYSTEM:
        raise Refused("system")
    if label is not None:
        src.label = label.strip()[:LABEL_MAX]
    if active is not None:
        src.active = active
    await session.flush()
    return src


async def label_taken(session: AsyncSession, label: str, except_id: int | None = None) -> bool:
    """Та сама назва серед активних — у звітах їх не розрізнити. Порівнюємо в Python: lower() SQLite не знає кирилиці."""
    want = label.strip().casefold()
    q = select(TrafficSource.label).where(TrafficSource.active.is_(True))
    if except_id is not None:
        q = q.where(TrafficSource.id != except_id)
    return any(name.strip().casefold() == want for name in await session.scalars(q))


def qr(link: str, kind: str) -> bytes:
    """QR-код посилання: svg — для друку будь-якого розміру, png — для месенджерів і соцмереж."""
    code = segno.make(link, error="m")
    buf = io.BytesIO()
    if kind == "svg":
        code.save(buf, kind="svg", scale=10, border=4, xmldecl=False, svgns=True, dark="#2B1A27")
    else:
        code.save(buf, kind="png", scale=16, border=4, dark="#2B1A27")
    return buf.getvalue()

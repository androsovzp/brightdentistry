"""Блок «Кабінет пацієнта» в картці вебпанелі: хто з підключених до картки людей бачить її в кабінеті, і закриття доступу.

Доступ — окремо для кожної пари «людина — картка»: закрити мамі одну картку не означає закрити решту.
Бот, нагадування й розмову це не змінює.
"""
from __future__ import annotations

from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc
from app.config import get_settings
from app.db.models import CabinetSession, CcPatient, Event, PatientLink, Staff
from app.services import cabinet, panel_audit, plans
from app.services.panel_state import _ms


async def access(session: AsyncSession, patient: CcPatient, links: list[PatientLink]) -> dict[int, dict[str, Any]]:
    """За id прив'язки. Порожньо, якщо кабінет не підключено (CABINET_URL)."""
    if not links or not get_settings().cabinet_base:
        return {}
    ids = [link.tg_user_id for link in links]
    live = {tg: (n, at) for tg, n, at in (await session.execute(
        select(CabinetSession.tg_user_id, func.count(), func.max(CabinetSession.last_seen_at))
        .where(CabinetSession.tg_user_id.in_(ids), CabinetSession.expires_at > now_utc()).group_by(CabinetSession.tg_user_id))).tuples()}
    # Після виходу сеансу вже немає, а запис про вхід лишається
    logins = dict((await session.execute(select(Event.tg_user_id, func.max(Event.at)).where(
        Event.name == "cabinet.login", Event.tg_user_id.in_(ids)).group_by(Event.tg_user_id))).tuples().all())
    names = {s.id: s.signature for s in await session.scalars(select(Staff).where(
        Staff.id.in_({link.cabinet_closed_by for link in links if link.cabinet_closed_by})))}
    out = {}
    care = plans.enabled()
    for link in links:
        count, seen_at = live.get(link.tg_user_id, (0, None))
        out[link.id] = {
            "chat": link.id, "reason": cabinet.closed_reason(link, patient), "allowed": await cabinet.allowed(session, link.tg_user_id),
            "seenAt": _ms(max((t for t in (seen_at, logins.get(link.tg_user_id)) if t), default=None)), "devices": count,
            "closedAt": _ms(link.cabinet_closed_at), "closedBy": names.get(link.cabinet_closed_by),
            "care": {"at": _ms(link.care_at), "refusal": plans.refusal(link, patient)} if care else None}
    return out


async def set_access(session: AsyncSession, patient_id: str, link_id: int, is_open: bool, actor: Staff) -> bool:
    """False — такої прив'язки в цієї картки немає. Повторне натискання нічого не змінює й у журнал не потрапляє."""
    link = await session.scalar(select(PatientLink).where(
        PatientLink.id == link_id, PatientLink.patient_id == patient_id, PatientLink.status == "confirmed").with_for_update())
    if link is None:
        return False
    if is_open == (link.cabinet_closed_at is None):
        return True
    link.cabinet_closed_at, link.cabinet_closed_by = (None, None) if is_open else (now_utc(), actor.id)
    await panel_audit.track_patient(session, actor.id, patient_id, "cabinet_open" if is_open else "cabinet_close")
    return True

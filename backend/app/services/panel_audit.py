"""«Журнал доступу» вебпанелі: хто входив, з якого пристрою, які розділи відкривав, чиї картки пацієнтів дивився чи змінював,
які налаштування змінив.

Записи — у журналі подій (services/events.py): panel.login, panel.logout, panel.revoke, panel.view, panel.patient,
settings.change, settings.tester. Без змісту: лише хто, коли й що саме зроблено.
З бота сюди потрапляють тільки зміни налаштувань — решти дій адмінки бота в журналі немає.
"""
from __future__ import annotations

from datetime import timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_local, now_utc
from app.db.models import CcPatient, Event, Staff, TgUser
from app.services import events, panel
from app.services.panel_state import _ms

PERIODS = (1, 7, 30, 90)
PAGE = 50
OPEN_AGAIN = timedelta(minutes=10)  # картку перечитують після кожної дії: одне відкриття — один запис
KINDS = {
    "access": ("panel.login", "panel.logout", "panel.revoke"),
    "views": ("panel.view",),
    "patients": ("panel.patient",),
    "settings": ("settings.change", "settings.tester"),
}
ACTIONS = ("open", "note", "note_delete", "tag", "contact", "invite", "survey", "link", "close", "reject", "cabinet_close", "cabinet_open",
           "plan_open", "plan_source", "plan_save", "plan_submit", "plan_approve", "plan_publish", "plan_hide", "care_open", "care_close")


async def track_patient(session: AsyncSession, staff_id: int, patient_id: str | None, action: str,
                        request: int | None = None) -> None:
    """Дія з карткою в панелі. «t…» — людина з Telegram без картки: її Telegram ID у журнал не пишемо.
    None — дія без картки (закрити запит на прив'язку)."""
    tg = bool(patient_id) and patient_id.startswith("t")
    pid = None if tg else patient_id
    if action in ("open", "plan_source") and not tg:
        recent = await session.scalar(select(func.count()).select_from(Event).where(
            Event.name == "panel.patient", Event.staff_id == staff_id, Event.patient_id == pid,
            Event.at > now_utc() - OPEN_AGAIN, Event.props["action"].as_string() == action))
        if recent:
            return
    events.track(session, "panel.patient", staff_id=staff_id, patient_id=pid, action=action, kind="tg" if tg else None,
                 request=request)


def _since(days: int):
    """Початок періоду: північ за Києвом. 1 — лише сьогодні."""
    return now_local().replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=days - 1)


async def journal(session: AsyncSession, me: int, days: int, staff_id: int | None, kind: str, page: int) -> dict[str, Any]:
    names = {s.id: (s.signature, s.role, s.active) for s in await session.scalars(select(Staff))}
    sessions = [{
        "id": ps.id, "staffId": s.id, "name": s.signature, "role": s.role, "device": ps.device or "Невідомий пристрій",
        "createdAt": _ms(ps.created_at), "lastSeenAt": _ms(ps.last_seen_at) if ps.last_seen_at else None,
        "expiresAt": _ms(ps.expires_at), "mine": s.id == me, "disabled": not s.active,
    } for ps, s in await panel.active_sessions(session)]

    conds = [Event.name.in_(KINDS.get(kind) or [n for group in KINDS.values() for n in group]), Event.at >= _since(days)]
    if staff_id:
        conds.append(Event.staff_id == staff_id)
    total = await session.scalar(select(func.count()).select_from(Event).where(*conds)) or 0
    rows = list(await session.scalars(select(Event).where(*conds).order_by(Event.at.desc(), Event.id.desc())
                                      .offset(page * PAGE).limit(PAGE)))
    patients = {p.patient_id: p.full_name for p in await session.scalars(
        select(CcPatient).where(CcPatient.patient_id.in_({e.patient_id for e in rows if e.patient_id})))}
    testers = {u.tg_user_id: u.display_name for u in await session.scalars(
        select(TgUser).where(TgUser.tg_user_id.in_({e.tg_user_id for e in rows if e.name == "settings.tester"})))}
    return {
        "days": days, "staffId": staff_id, "kind": kind, "page": page, "pageSize": PAGE, "total": total,
        "staff": sorted(({"id": i, "name": n, "role": r, "active": a} for i, (n, r, a) in names.items()), key=lambda x: x["name"]),
        "sessions": sessions,
        "rows": [{
            "id": e.id, "at": _ms(e.at), "event": e.name.removeprefix("panel."), "staffId": e.staff_id,
            "staff": names.get(e.staff_id, ("Невідомий працівник",))[0],
            "section": e.props.get("section"), "device": e.props.get("device"), "action": e.props.get("action"),
            "request": e.props.get("request"), "tgOnly": e.props.get("kind") == "tg",
            "target": names[e.props["target"]][0] if e.props.get("target") in names else testers.get(e.tg_user_id),
            "key": e.props.get("key"), "on": e.props.get("on"), "via": e.props.get("via"),
            "patientId": e.patient_id if e.patient_id in patients else None,
            "patient": patients.get(e.patient_id) if e.patient_id else None,
        } for e in rows],
    }

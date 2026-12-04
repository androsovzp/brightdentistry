"""Дзеркало пацієнтів ClinicCards: лише копія мінімальних полів + локальний пошук."""
from __future__ import annotations

import re
from dataclasses import dataclass

from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc
from app.db.helpers import upsert
from app.db.models import CcPatient, PatientLink, PatientTag, TgUser
from app.services.cliniccards.schemas import CcPatientIn, normalize_phone

PAGE = 8
MIRROR_FIELDS = ["lastname", "firstname", "phone", "phone2", "birthday", "code", "search_text", "synced_at", "sync_run_id", "missing_since"]


def _search_text(p: CcPatientIn) -> str:
    parts = [p.lastname, p.firstname, p.phone, p.phone2, p.code]
    return " ".join(x for x in parts if x).lower()


def mirror_row(p: CcPatientIn, run_id: int | None = None) -> dict:
    return {
        "patient_id": p.patient_id, "lastname": p.lastname or "", "firstname": p.firstname or "",
        "phone": p.phone, "phone2": p.phone2, "birthday": p.birthday, "code": p.code,
        "search_text": _search_text(p), "synced_at": now_utc(), "sync_run_id": run_id, "missing_since": None,
    }


async def upsert_patients(session: AsyncSession, items: list[CcPatientIn], run_id: int | None = None) -> None:
    """run_id — номер повного вивантаження; за ним визначаємо, кого API більше не повертає."""
    rows = [mirror_row(p, run_id) for p in items]
    fields = MIRROR_FIELDS if run_id is not None else [f for f in MIRROR_FIELDS if f != "sync_run_id"]
    await upsert(session, CcPatient, rows, ["patient_id"], fields)


def _terms(q: str) -> list[str]:
    q = q.strip().lower()
    digits = re.sub(r"\D", "", q)
    if len(digits) >= 5 and len(digits) >= len(q.replace(" ", "")) - 2:  # схоже на телефон
        norm = normalize_phone(digits) or digits
        return [norm[-9:]]
    return [t for t in q.split() if t]


async def search(session: AsyncSession, q: str = "", page: int = 0, tag_id: int | None = None):
    conds = [CcPatient.missing_since.is_(None)]
    for term in _terms(q):
        conds.append(CcPatient.search_text.contains(term))
    if tag_id:
        conds.append(CcPatient.patient_id.in_(select(PatientTag.patient_id).where(PatientTag.tag_id == tag_id)))
    where = and_(*conds)
    total = await session.scalar(select(func.count()).select_from(CcPatient).where(where)) or 0
    rows = await session.scalars(
        select(CcPatient).where(where).order_by(CcPatient.lastname, CcPatient.firstname).offset(page * PAGE).limit(PAGE))
    return list(rows), total


async def search_tg_users(session: AsyncSession, q: str, limit: int = 5) -> list[TgUser]:
    """Люди, які запускали бота, але картку ще не прив'язано (для «Написати першим»)."""
    terms = _terms(q)
    if not terms:
        return []
    linked = select(PatientLink.tg_user_id).where(PatientLink.status == "confirmed")
    conds = [TgUser.search_text.contains(t) for t in terms]
    rows = await session.scalars(select(TgUser).where(and_(*conds), TgUser.tg_user_id.not_in(linked)).limit(limit))
    return list(rows)


async def find_by_phone_local(session: AsyncSession, phone: str) -> list[CcPatient]:
    norm = normalize_phone(phone)
    if not norm:
        return []
    rows = await session.scalars(
        select(CcPatient).where(CcPatient.missing_since.is_(None), or_(CcPatient.phone == norm, CcPatient.phone2 == norm)))
    return list(rows)


@dataclass
class Flags:
    tg_ids: list[int]
    linked: bool
    tg_available: bool
    can_write: bool

    def icons(self) -> str:
        return ("📱" if self.tg_available else "▫️") + ("🔗" if self.linked else "▫️") + ("✉️" if self.can_write else "▫️")


async def flags(session: AsyncSession, patient_id: str) -> Flags:
    rows = await session.execute(
        select(PatientLink.tg_user_id, TgUser.blocked_at)
        .join(TgUser, TgUser.tg_user_id == PatientLink.tg_user_id, isouter=True)
        .where(PatientLink.patient_id == patient_id, PatientLink.status == "confirmed"))
    rows = rows.all()
    tg_ids = [r[0] for r in rows]
    return Flags(tg_ids=tg_ids, linked=bool(rows), tg_available=bool(rows),
                 can_write=any(r[1] is None for r in rows))

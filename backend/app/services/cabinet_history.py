"""Давні візити для кабінету: дзеркало cc_visits починається за 30 днів до запуску бота, а пацієнт очікує побачити попередні.

ClinicCards не вміє віддавати візити одного пацієнта, лише всі за період. Тому вночі раз читаємо 24 місяці й зберігаємо
тільки рядки щойно прив'язаних карток, без тексту й назви візиту. Решту відповіді відкидаємо.
"""
from __future__ import annotations

import logging
from datetime import timedelta

from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc, today_local
from app.config import get_settings
from app.db.helpers import upsert
from app.db.models import PastVisit, PatientLink
from app.services.cliniccards import ClinicCardsPort

log = logging.getLogger("cabinet")

MONTHS_BACK = 24
STEP_DAYS = 31


async def fill(session: AsyncSession, cc: ClinicCardsPort) -> int:
    """Повертає кількість збережених візитів. Якщо нових карток немає, у ClinicCards не звертається."""
    linked = select(PatientLink.patient_id).where(PatientLink.status == "confirmed")
    await session.execute(delete(PastVisit).where(PastVisit.patient_id.not_in(linked)))  # картку від'єднали
    if not get_settings().cabinet_base:
        return 0
    wanted = set(await session.scalars(linked.where(PatientLink.history_at.is_(None))))
    if not wanted:
        return 0
    rows: dict[str, dict] = {}
    day, today = today_local() - timedelta(days=MONTHS_BACK * 365 // 12), today_local()
    while day <= today:
        end = min(day + timedelta(days=STEP_DAYS - 1), today)
        for v in await cc.get_visits(day, end):
            if v.patient_id in wanted:
                rows[v.visit_id] = {"visit_id": v.visit_id, "patient_id": v.patient_id, "doctor_name": (v.doctor or "").strip()[:128],
                                    "status": v.status, "start_at": v.start_utc, "end_at": v.end_utc}
        day = end + timedelta(days=1)
    await upsert(session, PastVisit, list(rows.values()), ["visit_id"], ["patient_id", "doctor_name", "status", "start_at", "end_at"])
    await session.execute(update(PatientLink).where(PatientLink.patient_id.in_(wanted), PatientLink.status == "confirmed",
                                                    PatientLink.history_at.is_(None)).values(history_at=now_utc()))
    log.info("Past visits for the cabinet: %d cards, %d visits", len(wanted), len(rows))
    return len(rows)

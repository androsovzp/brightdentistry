"""Зміна статусу візиту в ClinicCards за відповіддю пацієнта (Підтверджено / Не дозвонились).

Працює лише з CLINICCARDS_WRITE_ENABLED=true. Перед записом бот читає візит наживо: якщо час, лікар чи статус
уже змінила рецепція — нічого не перезаписує. Помилку запису бачить рецепція (одне сповіщення на візит і статус).
"""
from __future__ import annotations

import logging

from aiogram import Bot
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import fmt_date, fmt_time, to_local
from app.config import get_settings
from app.db.models import CcPatient, CcVisit
from app.services import runtime
from app.services.cliniccards import ClinicCardsError, ClinicCardsPort
from app.services.cliniccards.schemas import STATUS_LABELS
from app.services.notify import notify_staff
from app.services.staff import fallback_recipients
from app.services.support import esc
from app.services.visits import live_visit

log = logging.getLogger("cc_status")

# З яких статусів бот може перевести візит
CONFIRM_FROM = {"PLANNED", "NOT_CONFIRMED", "BOOKING"}
NO_ANSWER_FROM = {"PLANNED", "BOOKING"}


async def push_status(session: AsyncSession, bot: Bot | None, cc: ClinicCardsPort, visit: CcVisit, target: str,
                      allowed_from: set[str]) -> str:
    """Повертає: off | ok | same | skipped | changed | error."""
    s = get_settings()
    if not runtime.flag("cliniccards_write_enabled"):
        return "off"
    try:
        live = await live_visit(cc, visit)
        if live is None or live.fingerprint != visit.fingerprint:
            return "changed"
        if live.status == target:
            visit.status = target
            return "same"
        if live.status not in allowed_from:
            return "skipped"  # рецепція вже поставила інший статус — не перезаписуємо
        updated = await cc.set_visit_status(visit.visit_id, to_local(visit.start_at).date(), target,
                                            empty_note_text=s.cc_empty_note_text)
        visit.status = updated.status or target
        log.info("Visit %s status -> %s", visit.visit_id, target)
        return "ok"
    except ClinicCardsError as exc:
        log.warning("Visit %s status -> %s failed: %s", visit.visit_id, target, exc)
        patient = await session.get(CcPatient, visit.patient_id)
        name = patient.full_name if patient else f"картка {visit.patient_id}"
        body = (f"⚠️ <b>Не вдалося змінити статус у ClinicCards</b> на «{STATUS_LABELS.get(target, target)}».\n"
                f"Змініть, будь ласка, вручну.\n\n👤 {esc(name)}\n"
                f"📅 {fmt_date(visit.start_at)}, {fmt_time(visit.start_at)} — {esc(visit.doctor_name)}\n"
                f"Причина: {esc(str(exc))}")
        await notify_staff(bot, session, f"ccstatus:{visit.visit_id}:{target}",
                           [x.tg_user_id for x in await fallback_recipients(session)], body)
        return "error"

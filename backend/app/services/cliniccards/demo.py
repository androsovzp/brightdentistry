"""Демо-режим ClinicCards: один пацієнт і два візити відносно сьогоднішньої дати.

Для чистого демо (ТЗ): «Ортодонтична консультація», Окружко Анна Сергіївна, без посади.
У демо будь-який номер телефону знаходить демо-картку — так можна пройти прив'язку з будь-якого акаунта.
"""
from __future__ import annotations

from collections.abc import Iterable
from datetime import date, datetime, timedelta
from typing import Any

from app.clock import now_local
from app.services.cliniccards.client import ClinicCardsError
from app.services.cliniccards.schemas import CcPatientIn, CcStaffIn, CcVisitIn

DEMO_PATIENT_ID = "demo-1"
DEMO_DOCTOR_ID = "demo-d1"
DEMO_DOCTOR = "Окружко Анна Сергіївна"
DEMO_TITLE = "Ортодонтична консультація"


class DemoClinicCards:
    mode = "demo"

    def __init__(self) -> None:
        self.overrides: dict[str, dict[str, Any]] = {}  # visit_id → змінені поля (для тестів)
        self.status_writes: list[tuple[str, str]] = []  # які статуси бот записав (для тестів)

    async def aclose(self) -> None:
        return None

    def _visits(self) -> list[CcVisitIn]:
        now = now_local().replace(tzinfo=None, second=0, microsecond=0)
        tomorrow = (now + timedelta(days=1)).replace(hour=10, minute=0)
        past = (now - timedelta(hours=3)).replace(minute=0)
        raw = [
            {"visit_id": "demo-v1", "status": "PLANNED", "visit_start": tomorrow, "visit_end": tomorrow + timedelta(minutes=45)},
            {"visit_id": "demo-v2", "status": "VISITED", "visit_start": past, "visit_end": past + timedelta(minutes=45)},
        ]
        out = []
        for item in raw:
            item.update(self.overrides.get(item["visit_id"], {}))
            if item.get("_deleted"):
                continue
            out.append(
                CcVisitIn(
                    visit_id=item["visit_id"],
                    patient_id=DEMO_PATIENT_ID,
                    status=item["status"],
                    doctor=DEMO_DOCTOR,
                    doctor_id=DEMO_DOCTOR_ID,
                    visit_start=item["visit_start"],
                    visit_end=item["visit_end"],
                    note="Демо-візит",
                    price_items=[{"price_item_name": DEMO_TITLE}],
                )
            )
        return out

    async def get_visits(self, date_from: date, date_to: date) -> list[CcVisitIn]:
        return [v for v in self._visits() if date_from <= v.visit_start.date() <= date_to]

    def _patient(self) -> CcPatientIn:
        return CcPatientIn(patient_id=DEMO_PATIENT_ID, lastname="Демо", firstname="Пацієнт", phone="380000000000", code="DEMO1")

    async def get_patients_page(self, limit: int, offset: int) -> list[CcPatientIn]:
        return [self._patient()] if offset == 0 else []

    async def get_patients_by_ids(self, ids: Iterable[str]) -> list[CcPatientIn]:
        return [self._patient()] if DEMO_PATIENT_ID in set(ids) else []

    async def find_patients_by_phone(self, phone: str) -> list[CcPatientIn]:
        return [self._patient()]

    async def get_staff(self) -> list[CcStaffIn]:
        return [CcStaffIn(doctor_id=DEMO_DOCTOR_ID, lastname="Окружко", firstname="Анна", role="DOCTOR")]

    async def set_visit_status(self, visit_id: str, day: date, status: str, *, empty_note_text: str = "") -> CcVisitIn:
        for v in self._visits():
            if v.visit_id == visit_id:
                self.overrides.setdefault(visit_id, {})["status"] = status
                self.status_writes.append((visit_id, status))
                return v.model_copy(update={"status": status})
        raise ClinicCardsError(f"Візит {visit_id} не знайдено")

    async def get_clinic_profile(self) -> dict[str, Any]:
        return {"name": "Bright Dentistry (демо)", "checked_at": datetime.now().isoformat()}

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
from app.services.cliniccards.schemas import CcInvoiceIn, CcPatientIn, CcPlanIn, CcPlanItemIn, CcStaffIn, CcVisitIn

DEMO_PATIENT_ID = "demo-1"
DEMO_DOCTOR_ID = "demo-d1"
DEMO_DOCTOR = "Окружко Анна Сергіївна"
DEMO_TITLE = "Ортодонтична консультація"


class DemoClinicCards:
    mode = "demo"

    def __init__(self) -> None:
        self.overrides: dict[str, dict[str, Any]] = {}  # visit_id → змінені поля (для тестів)
        self.items: dict[str, dict[str, Any]] = {}  # позиція плану → змінені поля (для тестів)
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
        return CcPatientIn(patient_id=DEMO_PATIENT_ID, lastname="Демо", firstname="Пацієнт", phone="380000000000", code="DEMO1",
                           curator=DEMO_DOCTOR, plans=["900"])

    async def get_patients_page(self, limit: int, offset: int) -> list[CcPatientIn]:
        return [self._patient()] if offset == 0 else []

    async def get_patients_by_ids(self, ids: Iterable[str]) -> list[CcPatientIn]:
        return [self._patient()] if DEMO_PATIENT_ID in set(ids) else []

    async def find_patients_by_phone(self, phone: str) -> list[CcPatientIn]:
        return [self._patient()]

    async def get_staff(self) -> list[CcStaffIn]:
        return [CcStaffIn(doctor_id=DEMO_DOCTOR_ID, lastname="Окружко", firstname="Анна", role="DOCTOR")]

    # План лікування: огляд виконано, решта попереду. Зміни в ClinicCards тести роблять через self.items
    def _items(self) -> dict[str, dict[str, Any]]:
        def item(stage: str, name: str, price: int, **more: Any) -> dict[str, Any]:
            return {"plan_id": "900", "stage_id": stage, "name": name, "price": str(price), "amount": "1", "discount": "0", "zone": None,
                    "status": "NEW", "date_created": "2026-11-20 10:00:00"} | more
        rows = {"9001": item("91", "Консультація", 500, status="INVOICED"), "9002": item("91", "КТ 2 щелепи", 1000),
                "9003": item("92", "Контрольний огляд", 900, discount="10"), "9004": item("92", "Контрольний огляд", 900, discount="10"),
                "9005": item("92", "Професійна гігієна", 2000, zone="36", status="PLANNED_TO_DO")}
        for key, patch in self.items.items():
            rows[key] = rows.get(key, item("92", "", 0)) | patch
        return {k: v | {"plan_item_id": k} for k, v in rows.items() if not v.get("_deleted")}

    async def get_plan_items(self, status: str, date_from: date, date_to: date, patient_id: str) -> list[CcPlanItemIn]:
        if patient_id != DEMO_PATIENT_ID:
            return []
        return [CcPlanItemIn.planned(x) for x in self._items().values()
                if x["status"] == status and date_from.isoformat() <= x["date_created"][:10] <= date_to.isoformat()]

    async def get_plans(self, date_from: date, date_to: date, ids: set[str]) -> list[CcPlanIn]:
        plan = {"plan_id": "900", "plan_name": "План лікування", "doctor_id": DEMO_DOCTOR_ID, "stages_list": {"91": "Обстеження", "92": "Огляди"}}
        return [CcPlanIn.parse(plan)] if "900" in ids else []

    async def get_invoices(self, patient_id: str, date_from: date, date_to: date) -> list[CcInvoiceIn]:
        rows = [x | {"plan_item_name": x["name"], "quantity": 1, "price": int(x["price"]) * (100 - int(x["discount"])) / 100} for x in self._items().values() if x["status"] == "INVOICED"]
        return [CcInvoiceIn.parse({"date_created": "2026-11-25", "invoice_items": rows})] if rows and patient_id == DEMO_PATIENT_ID else []

    async def set_visit_status(self, visit_id: str, day: date, status: str, *, empty_note_text: str = "") -> CcVisitIn:
        for v in self._visits():
            if v.visit_id == visit_id:
                self.overrides.setdefault(visit_id, {})["status"] = status
                self.status_writes.append((visit_id, status))
                return v.model_copy(update={"status": status})
        raise ClinicCardsError(f"Візит {visit_id} не знайдено")

    async def get_clinic_profile(self) -> dict[str, Any]:
        return {"name": "Bright Dentistry (демо)", "checked_at": datetime.now().isoformat()}

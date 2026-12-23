from __future__ import annotations

import hashlib
import html
import re
from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, field_validator

from app.clock import local_naive_to_utc

ACTIVE_STATUSES = {"PLANNED", "CONFIRMED", "NOT_CONFIRMED", "BOOKING"}
GONE_STATUSES = ("CANCELLED", "MOVED")  # візит не відбудеться в цей час

STATUS_LABELS = {
    "PLANNED": "Заплановано",
    "CONFIRMED": "Підтверджено",
    "NOT_CONFIRMED": "Очікує підтвердження",
    "BOOKING": "Попередній запис",
    "VISITED": "Завершено",
    "MOVED": "Перенесено",
    "CANCELLED": "Скасовано",
    "DID_NOT_COME": "Пропущено",
    "IN_CLINIC": "У клініці",
    "IN_CHAIR": "У кріслі",
}


def _s(v: Any) -> str | None:
    if v is None:
        return None
    s = str(v).strip()
    return s or None


def _text(v: Any) -> Any:
    """ClinicCards віддає текст з HTML-сутностями: «Дар&#39;я» → «Дар'я»."""
    return html.unescape(v) if isinstance(v, str) else v


class PriceItem(BaseModel):
    model_config = ConfigDict(extra="ignore")
    price_item_name: str | None = None

    @field_validator("price_item_name", mode="before")
    @classmethod
    def _unescape(cls, v: Any) -> Any:
        return _text(v)


class CcVisitIn(BaseModel):
    """Візит, як його віддає GET /visits (час — локальний час клініки без зони)."""

    model_config = ConfigDict(extra="ignore")

    visit_id: str
    patient_id: str
    status: str
    doctor: str | None = None
    doctor_id: str | None = None
    visit_start: datetime
    visit_end: datetime
    date_edited: str | None = None
    note: str | None = None
    cabinet: str | None = None
    price_items: list[PriceItem] | None = None

    @field_validator("visit_id", "patient_id", "doctor_id", mode="before")
    @classmethod
    def _to_str(cls, v: Any) -> Any:
        return None if v is None else str(v)

    @field_validator("doctor", "note", "cabinet", mode="before")
    @classmethod
    def _unescape(cls, v: Any) -> Any:
        return _text(v)

    @property
    def start_utc(self) -> datetime:
        return local_naive_to_utc(self.visit_start)

    @property
    def end_utc(self) -> datetime:
        return local_naive_to_utc(self.visit_end)

    @property
    def fingerprint(self) -> str:
        raw = f"{self.visit_start:%Y-%m-%d %H:%M}|{self.visit_end:%Y-%m-%d %H:%M}|{self.doctor_id or ''}"
        return hashlib.sha1(raw.encode()).hexdigest()[:16]

    def title(self, source: str = "auto") -> str:
        items = [p.price_item_name.strip() for p in (self.price_items or []) if p.price_item_name and p.price_item_name.strip()]
        note = (self.note or "").strip()
        if source == "price_items":
            return items[0] if items else "Прийом"
        if source == "note":
            return note[:120] if note else "Прийом"
        if items:
            return items[0]
        # Нотатка без службових слів і не надто довга — схожа на назву прийому
        if note and len(note) <= 60 and "api" not in note.lower():
            return note
        return "Прийом"


class CcPatientIn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    patient_id: str
    lastname: str | None = ""
    firstname: str | None = ""
    phone: str | None = None
    phone2: str | None = None
    birthday: str | None = None
    code: str | None = None

    @field_validator("patient_id", mode="before")
    @classmethod
    def _id(cls, v: Any) -> str:
        return str(v)

    @field_validator("phone", "phone2", mode="before")
    @classmethod
    def _phone(cls, v: Any) -> str | None:
        return normalize_phone(v) if _s(v) else None

    @field_validator("lastname", "firstname", "birthday", "code", mode="before")
    @classmethod
    def _str(cls, v: Any) -> str | None:
        return _s(_text(v))


class CcStaffIn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    doctor_id: str
    lastname: str | None = ""
    firstname: str | None = ""
    role: str | None = None

    @field_validator("doctor_id", mode="before")
    @classmethod
    def _id(cls, v: Any) -> str:
        return str(v)

    @field_validator("lastname", "firstname", mode="before")
    @classmethod
    def _unescape(cls, v: Any) -> Any:
        return _text(v)


def normalize_phone(raw: Any) -> str | None:
    """До формату ClinicCards: 380XXXXXXXXX (без +). Нерозпізнане — лише цифри."""
    digits = re.sub(r"\D", "", str(raw or ""))
    if not digits:
        return None
    if len(digits) > 15:  # довше за будь-який номер (E.164) — у полі кілька номерів, беремо перший
        m = re.search(r"380\d{9}|0\d{9}", digits)
        digits = m.group(0) if m else digits[:15]
    if len(digits) == 10 and digits.startswith("0"):
        return "38" + digits
    if len(digits) == 9:
        return "380" + digits
    if len(digits) == 11 and digits.startswith("80"):
        return "3" + digits
    return digits

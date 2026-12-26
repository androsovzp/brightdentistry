from __future__ import annotations

import hashlib
import html
import re
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal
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
    curator: str = ""  # лікар, який веде пацієнта
    plans: list[str] = []  # номери планів лікування

    @field_validator("patient_id", mode="before")
    @classmethod
    def _id(cls, v: Any) -> str:
        return str(v)

    @field_validator("curator", mode="before")
    @classmethod
    def _curator(cls, v: Any) -> str:
        return (_s(_text(v)) or "")[:128]

    @field_validator("plans", mode="before")
    @classmethod
    def _plans(cls, v: Any) -> list[str]:
        return [str(x) for x in v] if isinstance(v, list) else []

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


def _kop(value: Decimal) -> int:
    return max(0, int((value * 100).to_integral_value(ROUND_HALF_UP)))


def _money(price: Any, discount: Any) -> tuple[int, int]:
    """Ціна за одиницю в копійках і знижка цілими відсотками. Знижку з дробом одразу враховуємо в ціні."""
    full, off = Decimal(str(price or 0)), Decimal(str(discount or 0))
    if off == off.to_integral_value() and 0 <= off <= 100:
        return _kop(full), int(off)
    return _kop(full * (100 - off) / 100), 0


class CcPlanItemIn(BaseModel):
    """Позиція плану лікування: запланована (GET /planItems) або вже з акта (GET /invoices). Довжини — як у services/plans.py."""

    plan_item_id: str
    plan_id: str = ""
    stage_id: str = ""
    name: str
    tooth: str = ""
    amount: int = 1
    price: int
    discount: int = 0
    date_created: datetime | None = None

    @classmethod
    def planned(cls, raw: dict[str, Any]) -> CcPlanItemIn:
        price, discount = _money(raw["price"], raw.get("discount"))
        return cls(plan_item_id=str(raw["plan_item_id"]), plan_id=str(raw["plan_id"]), stage_id=str(raw["stage_id"]),
                   name=_name(raw.get("name"), 160), tooth=_name(raw.get("zone"), 24, ""), amount=_amount(raw.get("amount")),
                   price=price, discount=discount, date_created=raw["date_created"])

    @classmethod
    def invoiced(cls, raw: dict[str, Any]) -> CcPlanItemIn:
        """В акті price — сума рядка: уже зі знижкою й помножена на кількість. Знижка поруч лише для довідки, вдруге не рахуємо."""
        amount = _amount(raw.get("quantity"))
        return cls(plan_item_id=str(raw["plan_item_id"]), name=_name(raw.get("plan_item_name"), 160),
                   tooth=_name(raw.get("zone"), 24, ""), amount=amount, price=_kop(Decimal(str(raw["price"] or 0)) / amount))


def _name(raw: Any, limit: int, empty: str = "Без назви") -> str:
    return " ".join(str(_text(raw) or "").split())[:limit].strip() or empty


def _amount(raw: Any) -> int:
    return min(99, max(1, int(Decimal(str(raw or 1)))))


class CcPlanIn(BaseModel):
    """План лікування: назва, лікар і назви етапів за номером."""

    plan_id: str
    plan_name: str = ""
    doctor_id: str | None = None
    stages: dict[str, str] = {}

    @classmethod
    def parse(cls, raw: dict[str, Any]) -> CcPlanIn:
        stages = raw.get("stages_list")
        return cls(plan_id=str(raw["plan_id"]), plan_name=_name(raw.get("plan_name"), 120, ""), doctor_id=_s(raw.get("doctor_id")),
                   stages={str(k): _name(v, 120, "") for k, v in stages.items()} if isinstance(stages, dict) else {})


class CcInvoiceIn(BaseModel):
    """Акт виконаних робіт: день і позиції плану."""

    date_created: datetime
    items: list[CcPlanItemIn] = []

    @classmethod
    def parse(cls, raw: dict[str, Any]) -> CcInvoiceIn:
        return cls(date_created=raw["date_created"],
                   items=[CcPlanItemIn.invoiced(i) for i in raw.get("invoice_items") or [] if i.get("plan_item_id")])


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

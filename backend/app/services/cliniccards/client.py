"""Клієнт ClinicCards API.

Читання — завжди. Запис — лише один виклик: зміна статусу візиту (PUT /visits), і лише коли клієнт створено
з allow_writes=True (CLINICCARDS_WRITE_ENABLED). Будь-який інший не-GET запит кидає ReadOnlyViolation.
"""
from __future__ import annotations

import logging
from collections.abc import Callable, Iterable
from datetime import date
from typing import Any, Protocol

import httpx

from app.services.cliniccards.schemas import (
    CcInvoiceIn,
    CcPatientIn,
    CcPlanIn,
    CcPlanItemIn,
    CcStaffIn,
    CcVisitIn,
    normalize_phone,
)

log = logging.getLogger("cliniccards")


class ClinicCardsError(Exception):
    pass


class ReadOnlyViolation(ClinicCardsError):
    pass


class VisitNoteRequired(ClinicCardsError):
    """PUT /visits вимагає непорожній коментар, а в CC він порожній і текст-замінник не задано."""


# Єдиний дозволений запис: (метод, шлях)
WRITE_ALLOWED = {("PUT", "visits")}


class ClinicCardsPort(Protocol):
    mode: str

    async def get_visits(self, date_from: date, date_to: date) -> list[CcVisitIn]: ...
    async def get_patients_page(self, limit: int, offset: int) -> list[CcPatientIn]: ...
    async def get_patients_by_ids(self, ids: Iterable[str]) -> list[CcPatientIn]: ...
    async def find_patients_by_phone(self, phone: str) -> list[CcPatientIn]: ...
    async def get_staff(self) -> list[CcStaffIn]: ...
    async def get_plan_items(self, status: str, date_from: date, date_to: date, patient_id: str) -> list[CcPlanItemIn]: ...
    async def get_plans(self, date_from: date, date_to: date, ids: set[str]) -> list[CcPlanIn]: ...
    async def get_invoices(self, patient_id: str, date_from: date, date_to: date) -> list[CcInvoiceIn]: ...
    async def get_clinic_profile(self) -> dict[str, Any]: ...
    async def set_visit_status(self, visit_id: str, day: date, status: str, *, empty_note_text: str = "") -> CcVisitIn: ...
    async def aclose(self) -> None: ...


class ClinicCardsClient:
    mode = "live"

    def __init__(self, base_url: str, token: str, timeout: float = 20.0, transport: httpx.AsyncBaseTransport | None = None,
                 *, allow_writes: bool | Callable[[], bool] = False):
        self.allow_writes = allow_writes  # bool або функція: прапорець можна змінити в боті без перезапуску
        if not token:
            raise ClinicCardsError("CLINICCARDS_API_KEY не задано")
        self._http = httpx.AsyncClient(
            base_url=base_url.rstrip("/") + "/",
            headers={"Token": token, "Content-Type": "application/json"},
            timeout=timeout,
            transport=transport,
        )

    async def aclose(self) -> None:
        await self._http.aclose()

    async def _request(self, method: str, path: str, params: dict[str, Any] | None = None,
                       json: dict[str, Any] | None = None) -> Any:
        method = method.upper()
        writes = self.allow_writes() if callable(self.allow_writes) else self.allow_writes
        if method != "GET" and not (writes and (method, path.strip("/")) in WRITE_ALLOWED):
            raise ReadOnlyViolation(f"{method} {path}: бот не змінює ClinicCards (крім статусу візиту, якщо ввімкнено)")
        try:
            resp = await self._http.request(method, path.lstrip("/"), params=params, json=json)
        except httpx.TimeoutException as exc:
            raise ClinicCardsError(f"ClinicCards не відповів вчасно ({path})") from exc
        except httpx.HTTPError as exc:
            raise ClinicCardsError(f"Помилка з'єднання з ClinicCards ({path}): {exc.__class__.__name__}") from exc
        if resp.status_code >= 400:
            raise ClinicCardsError(f"ClinicCards HTTP {resp.status_code} ({path})")
        try:
            body = resp.json()
        except ValueError as exc:
            raise ClinicCardsError(f"ClinicCards повернув не JSON ({path})") from exc
        if not isinstance(body, dict) or body.get("result") != "success":
            err = body.get("error") if isinstance(body, dict) else None
            raise ClinicCardsError(f"ClinicCards: {err or 'невідома помилка'} ({path})")
        return body.get("data")

    async def get_visits(self, date_from: date, date_to: date) -> list[CcVisitIn]:
        data = await self._request("GET", "visits", {"from": date_from.isoformat(), "to": date_to.isoformat()})
        return _parse_list(data, CcVisitIn, "visit")

    async def get_patients_page(self, limit: int, offset: int) -> list[CcPatientIn]:
        data = await self._request("GET", "patients", {"limit": limit, "offset": offset})
        return _parse_list(data, CcPatientIn, "patient")

    async def get_patients_by_ids(self, ids: Iterable[str]) -> list[CcPatientIn]:
        ids = [str(i) for i in ids if str(i).strip()]
        out: list[CcPatientIn] = []
        for start in range(0, len(ids), 50):
            chunk = ",".join(ids[start:start + 50])
            data = await self._request("GET", f"patients/{chunk}")
            if isinstance(data, dict):
                data = [data]
            out.extend(_parse_list(data, CcPatientIn, "patient"))
        return out

    async def find_patients_by_phone(self, phone: str) -> list[CcPatientIn]:
        norm = normalize_phone(phone)
        if not norm:
            return []
        data = await self._request("GET", "patients", {"phone": norm})
        return _parse_list(data, CcPatientIn, "patient")

    async def get_staff(self) -> list[CcStaffIn]:
        return _parse_list(await self._request("GET", "staff"), CcStaffIn, "staff")

    # Плани лікування — лише читання: ClinicCards тут джерело істини, наші правки туди не потрапляють (WRITE_ALLOWED)
    async def get_plan_items(self, status: str, date_from: date, date_to: date, patient_id: str) -> list[CcPlanItemIn]:
        """Заплановані позиції одного пацієнта. API віддає всю клініку: чужі рядки відкидаємо, не розбираючи."""
        data = await self._request("GET", f"planItems/{status}", {"from": date_from.isoformat(), "to": date_to.isoformat()})
        return _parse_each((x for x in data or [] if str(x.get("patient_id")) == patient_id), CcPlanItemIn.planned, "plan item")

    async def get_plans(self, date_from: date, date_to: date, ids: set[str]) -> list[CcPlanIn]:
        data = await self._request("GET", "plans", {"from": date_from.isoformat(), "to": date_to.isoformat()})
        return _parse_each((x for x in data or [] if str(x.get("plan_id")) in ids), CcPlanIn.parse, "plan")

    async def get_invoices(self, patient_id: str, date_from: date, date_to: date) -> list[CcInvoiceIn]:
        data = await self._request("GET", "invoices", {"from": date_from.isoformat(), "to": date_to.isoformat(), "patient_id": patient_id})
        return _parse_each((x for x in data or [] if str(x.get("patient_id")) == patient_id), CcInvoiceIn.parse, "invoice")

    async def get_clinic_profile(self) -> dict[str, Any]:
        data = await self._request("GET", "clinic-profile")
        return data if isinstance(data, dict) else {}

    async def set_visit_status(self, visit_id: str, day: date, status: str, *, empty_note_text: str = "") -> CcVisitIn:
        """Змінює лише статус. PUT /visits перезаписує візит цілком, тому решту полів беремо зі свіжого GET як є."""
        raw = await self._request("GET", "visits", {"from": day.isoformat(), "to": day.isoformat()})
        item = next((v for v in raw or [] if str(v.get("visit_id")) == str(visit_id)), None)
        if item is None:
            raise ClinicCardsError(f"Візит {visit_id} не знайдено в ClinicCards")
        note = item.get("note") or ""
        if not note.strip():
            if not empty_note_text:
                raise VisitNoteRequired("У візиті порожній коментар — ClinicCards не дозволяє змінити статус через API")
            note = empty_note_text
        if len(note) > 400:
            raise ClinicCardsError("Коментар візиту довший за 400 символів — статус змініть вручну")
        start, end = str(item["visit_start"]), str(item["visit_end"])
        body = {
            "visit_id": str(item["visit_id"]), "status": status, "patient_id": str(item["patient_id"]),
            "cabinet_id": str(item["cabinet_id"]), "doctor_id": str(item["doctor_id"]), "note": note,
            "date": start[:10], "time_start": start[11:16], "time_end": end[11:16],
        }
        data = await self._request("PUT", "visits", json=body)
        return CcVisitIn.model_validate(data)


def _parse_list(data: Any, model: type, what: str) -> list:
    return _parse_each(data or [], model.model_validate, what)


def _parse_each(rows: Iterable[Any], parse: Callable[[Any], Any], what: str) -> list:
    out = []
    for raw in rows:
        try:
            out.append(parse(raw))
        except Exception:  # один битий запис не зупиняє синхронізацію
            log.warning("Skip malformed %s record from ClinicCards", what)
    return out

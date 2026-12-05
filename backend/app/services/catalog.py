"""Статичні дані: лікарі та інформація про клініку."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, time, timedelta
from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml

from app.clock import now_local

DATA = Path(__file__).resolve().parent.parent / "data"
WEEKDAYS_ACC = ["понеділок", "вівторок", "середу", "четвер", "пʼятницю", "суботу", "неділю"]


@dataclass(frozen=True)
class Doctor:
    idx: int
    name: str
    specialty: str
    group: str


@lru_cache
def doctors() -> list[Doctor]:
    raw = yaml.safe_load((DATA / "doctors.yaml").read_text(encoding="utf-8"))
    return [Doctor(i, d["name"], d["specialty"], d.get("group", "doctor")) for i, d in enumerate(raw)]


@lru_cache
def clinic() -> dict[str, Any]:
    return yaml.safe_load((DATA / "clinic.yaml").read_text(encoding="utf-8"))


def _hours() -> dict[int, tuple[time, time]]:
    out = {}
    for day, (start, end) in clinic()["hours"].items():
        out[int(day)] = (time.fromisoformat(start), time.fromisoformat(end))
    return out


def is_open(at: datetime | None = None) -> bool:
    at = at or now_local()
    hours = _hours().get(at.weekday())
    return bool(hours and hours[0] <= at.time() < hours[1])


def next_open_text(at: datetime | None = None) -> str:
    """«сьогодні після 09:00» / «завтра після 09:00» / «у понеділок після 09:00»."""
    at = at or now_local()
    hours = _hours()
    for shift in range(0, 8):
        day = at + timedelta(days=shift)
        h = hours.get(day.weekday())
        if not h:
            continue
        if shift == 0 and at.time() >= h[0]:
            continue
        when = "сьогодні" if shift == 0 else "завтра" if shift == 1 else f"у {WEEKDAYS_ACC[day.weekday()]}"
        return f"{when} після {h[0].strftime('%H:%M')}"
    return "найближчим робочим часом"

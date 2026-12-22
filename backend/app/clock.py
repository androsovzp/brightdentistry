"""Єдине джерело часу: у тестах підмінюється через time-machine."""
from __future__ import annotations

from datetime import UTC, date, datetime

from app.config import get_settings

UA_WEEKDAYS = ["понеділок", "вівторок", "середа", "четвер", "пʼятниця", "субота", "неділя"]
UA_MONTHS_GEN = [
    "січня", "лютого", "березня", "квітня", "травня", "червня",
    "липня", "серпня", "вересня", "жовтня", "листопада", "грудня",
]


def now_utc() -> datetime:
    return datetime.now(UTC)


def now_local() -> datetime:
    return now_utc().astimezone(get_settings().tz)


def today_local() -> date:
    return now_local().date()


def local_naive_to_utc(value: datetime) -> datetime:
    """ClinicCards віддає час клініки без зони → aware UTC."""
    return value.replace(tzinfo=get_settings().tz).astimezone(UTC)


def to_local(value: datetime) -> datetime:
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(get_settings().tz)


def fmt_date(value: datetime) -> str:
    """«15 грудня, понеділок» у часі клініки."""
    d = to_local(value)
    return f"{d.day} {UA_MONTHS_GEN[d.month - 1]}, {UA_WEEKDAYS[d.weekday()]}"


def fmt_time(value: datetime) -> str:
    return to_local(value).strftime("%H:%M")


def fmt_dt_short(value: datetime | None) -> str:
    if value is None:
        return "—"
    d = to_local(value)
    return d.strftime("%d.%m %H:%M")


def fmt_dt_dated(value: datetime) -> str:
    """Як fmt_dt_short, але з роком, коли він не поточний: «10.05.2027 11:00»."""
    d = to_local(value)
    return d.strftime("%d.%m %H:%M" if d.year == to_local(now_utc()).year else "%d.%m.%Y %H:%M")

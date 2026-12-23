"""Подробиці прохання пацієнта: причина, зручні дні й час. Самі назви — ті, що бачать працівники."""
from __future__ import annotations

REASONS = {"illness": "Хвороба", "work": "Робота або навчання", "family": "Сімейні обставини", "money": "Фінанси",
           "clinic": "Обрали іншу клініку", "other": "Інше"}
PARTS = {"morning": "зранку", "day": "вдень", "evening": "увечері"}
DAYS = ("пн", "вт", "ср", "чт", "пт", "сб", "нд")


def when_text(days: list[int], part: str | None) -> str:
    """«ср, чт, увечері»; порожньо — будь-коли."""
    return ", ".join([DAYS[d] for d in sorted(set(days)) if 0 <= d < 7] + ([PARTS[part]] if part in PARTS else []))


def details(reason: str | None, days: list[int], part: str | None, comment: str) -> list[str]:
    """Рядки для сповіщення бота, розмови й екрана «Дзвінки»."""
    rows = [("Причина", REASONS.get(reason or "")), ("Зручно", when_text(days, part)), ("Коментар", comment)]
    return [f"{label}: {value}" for label, value in rows if value]

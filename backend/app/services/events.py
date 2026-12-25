"""Журнал подій для статистики.

Що пишемо: назву події з каталогу, час, внутрішні id (Telegram-користувач, працівник, картка, візит) і кілька коротких
полів, теж перелічених у каталозі. Чого не пишемо ніколи: тексти повідомлень, імена, телефони, коментарі.
Перевірка тут, а не на совісті кожного виклику: невідома подія чи поле відкидаються (у тестах — помилка).

Те, що вже має власну історію в БД, сюди не дублюємо: входи в бот (bot_entries), нагадування (reminders),
анкети (surveys), підтримка (support_events), замовлення (orders), згоди (consents). Статистика читає їх напряму.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import timedelta
from typing import Any

from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc
from app.db.models import Event

log = logging.getLogger("events")

# Тести вмикають: помилка в назві чи полі події має ламати тест, а в роботі — лише лишати слід у лозі
STRICT = False
MAX_TEXT = 64


@dataclass(frozen=True)
class Spec:
    label: str
    props: frozenset[str] = frozenset()


def _spec(label: str, *props: str) -> Spec:
    return Spec(label, frozenset(props))


EVENTS: dict[str, Spec] = {
    # Бот: будь-яка дія людини в приватному чаті
    "bot.tap": _spec("Натискання кнопки в боті", "btn", "a", "i", "k", "m", "v", "state"),
    "bot.msg": _spec("Повідомлення боту (без тексту)", "kind", "cmd", "state"),
    "bot.blocked": _spec("Людина заблокувала бота"),
    "bot.unblocked": _spec("Людина розблокувала бота"),
    "booking.request": _spec("Запит на запис із бота", "kind", "doctor", "via"),
    # Особистий кабінет
    "cabinet.login": _spec("Вхід у кабінет", "device", "via"),
    "cabinet.logout": _spec("Вихід із кабінету"),
    "cabinet.view": _spec("Відкрито розділ кабінету", "section"),
    # Дзвінки
    "call.mark": _spec("Результат дзвінка в панелі", "result", "prev"),
    "call.calling": _spec("Працівник почав дзвонити"),
    "call.cc": _spec("Запис «Підтверджено» в ClinicCards", "result"),
    "cancel.reason": _spec("Причина скасування чи перенесення візиту", "reason", "prev", "kind"),
    "task.action": _spec("Дія із завданням черги дзвінків", "action", "reason", "via"),
    # Панель
    "panel.login": _spec("Вхід у вебпанель", "device"),
    "panel.logout": _spec("Вихід із вебпанелі"),
    "panel.revoke": _spec("Головний адміністратор завершив чужий сеанс", "target"),
    "panel.view": _spec("Відкрито розділ вебпанелі", "section"),
    # Журнал доступу: хто відкривав і змінював картки пацієнтів у панелі (без змісту — лише що саме зроблено)
    "panel.patient": _spec("Картка пацієнта у вебпанелі", "action", "kind", "request"),
    # Тексти бота: хто і де змінив (save) чи повернув стандартний (reset). Сам текст — у text_overrides
    "text.change": _spec("Змінено текст бота", "key", "action", "via"),
    # Налаштування: який перемикач і кого додали в тест чи прибрали; via — бот чи панель
    "settings.change": _spec("Змінено налаштування", "key", "on", "via"),
    "settings.tester": _spec("Змінено список тестувальників", "on", "via"),
}

# Дрібні події, які чистимо через EVENTS_KEEP_DAYS; решту тримаємо, поки клініка не вирішить інакше
NOISY = ("bot.tap", "bot.msg", "panel.view", "call.calling", "cabinet.view")


def _clean(name: str, props: dict[str, Any]) -> dict[str, Any] | None:
    spec = EVENTS.get(name)
    if spec is None:
        return _reject(f"невідома подія {name!r}")
    out: dict[str, Any] = {}
    for key, value in props.items():
        if value is None:
            continue
        if key not in spec.props:
            return _reject(f"поле {key!r} не описане для {name!r}")
        if isinstance(value, bool | int | float):
            out[key] = value
        elif isinstance(value, str):
            out[key] = value[:MAX_TEXT]
        else:
            return _reject(f"поле {key!r} події {name!r}: лише число, так/ні або короткий рядок")
    return out


def _reject(why: str) -> None:
    if STRICT:
        raise ValueError(why)
    log.error("Подію не записано: %s", why)
    return None


def track(session: AsyncSession, name: str, *, tg_user_id: int | None = None, staff_id: int | None = None,
          patient_id: str | None = None, visit_id: str | None = None, **props: Any) -> None:
    """Додає подію в ту саму транзакцію, що й дію: дію відкотили — події теж немає."""
    clean = _clean(name, props)
    if clean is None:
        return
    session.add(Event(name=name, tg_user_id=tg_user_id, staff_id=staff_id, patient_id=patient_id,
                      visit_id=visit_id, props=clean))


# ---------------------------------------------------------------- кнопки бота
# Які поля callback-даних пишемо (за префіксом кнопки, tg/callbacks.py). Решта полів — id нагадувань, анкет,
# карток, розмов: їх у журнал не беремо. Для адмінки — лише сама дія.
_TAP_FIELDS: dict[str, tuple[str, ...]] = {
    "m": ("a",), "bk": ("a", "i", "k", "m"), "doc": ("a", "i"), "pf": ("a",),
    "rm": ("", "a"), "sv": ("", "a", "v"),
}
_ADMIN_ACTION = ("a",)


def tap_props(data: str) -> dict[str, Any]:
    """«bk:how:3:v:call» → {"btn": "bk", "a": "how", "i": 3, "k": "v", "m": "call"}."""
    prefix, *values = (data or "").split(":")
    fields = _TAP_FIELDS.get(prefix, _ADMIN_ACTION)
    out: dict[str, Any] = {"btn": prefix[:8]}
    for field_name, value in zip(fields, values, strict=False):
        if not field_name or value == "":
            continue
        out[field_name] = int(value) if value.lstrip("-").isdigit() and field_name in ("i", "v") else value[:24]
    return out


def message_props(message: Any) -> dict[str, Any]:
    """Тип повідомлення без змісту; для команди — лише її назва."""
    kind = str(getattr(message, "content_type", "") or "other")
    text = getattr(message, "text", None) or ""
    if kind == "text" and text.startswith("/"):
        return {"kind": "command", "cmd": text[1:].split(maxsplit=1)[0].split("@")[0][:24].lower()}
    return {"kind": kind[:24]}


async def prune(session: AsyncSession, keep_days: int) -> int:
    if keep_days <= 0:
        return 0
    result = await session.execute(delete(Event).where(
        Event.name.in_(NOISY), Event.at < now_utc() - timedelta(days=keep_days)))
    return result.rowcount or 0

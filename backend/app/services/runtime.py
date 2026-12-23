"""Налаштування, які головні адміністратори змінюють у боті («⚙️ Налаштування») без Render і перезапуску.

Значення з таблиці app_settings мають пріоритет над змінними оточення; якщо в боті нічого не змінювали —
діє env. Кеш у пам'яті оновлюється одразу після зміни й щохвилини (на випадок двох інстансів під час деплою).
"""
from __future__ import annotations

import logging
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc
from app.config import get_settings
from app.db.models import AppSetting

log = logging.getLogger("runtime")

# Перемикачі: ключ = назва поля в Settings (env)
FLAGS: dict[str, str] = {
    "auto_reminders_enabled": "🔔 Автонагадування за 48 год",
    "surveys_enabled": "⭐ Анкети після прийому",
    "cliniccards_write_enabled": "🗂 «Підтверджую» → статус у ClinicCards",
    "patient_send_restricted": "🧪 Тестовий режим (лише тестувальники)",
    "phone_autoconfirm_single": "🔗 Автопідключення картки (1 збіг за номером)",
    "cabinet_public": "🏠 Кабінет пацієнта для всіх",
}
TESTERS = "testers"  # list[int] — тестувальники, додані в боті (до них додаються PATIENT_SEND_ALLOWLIST з env)
DUTY = "duty_tg_id"  # черговий, обраний у боті (має пріоритет над BRIGHT_DUTY_ADMIN_ID)
SUPPORT_GROUP = "support_group"  # int — група працівників з гілками; 0 — не підключено
SUPPORT_GROUP_TITLE = "support_group_title"

_cache: dict[str, Any] = {}


def reset() -> None:
    """Для тестів."""
    _cache.clear()


def flag(name: str) -> bool:
    if name not in FLAGS:
        raise KeyError(name)
    if name in _cache:
        return bool(_cache[name])
    return bool(getattr(get_settings(), name))


def flag_source(name: str) -> str:
    return "бот" if name in _cache else "Render"


def env_testers() -> set[int]:
    return set(get_settings().allowlist_ids)


def bot_testers() -> set[int]:
    return {int(x) for x in _cache.get(TESTERS, [])}


def testers() -> set[int]:
    return env_testers() | bot_testers()


def value(key: str, default: Any = None) -> Any:
    return _cache.get(key, default)


async def load(session: AsyncSession) -> None:
    rows = (await session.scalars(select(AppSetting))).all()
    _cache.clear()
    _cache.update({r.key: r.value for r in rows})


async def put(session: AsyncSession, key: str, val: Any, actor_tg_id: int | None) -> None:
    row = await session.get(AppSetting, key)
    if row is None:
        session.add(AppSetting(key=key, value=val, updated_by=actor_tg_id, updated_at=now_utc()))
    else:
        row.value, row.updated_by, row.updated_at = val, actor_tg_id, now_utc()
    await session.flush()
    _cache[key] = val
    log.info("Setting %s changed by %s", key, actor_tg_id)


async def set_flag(session: AsyncSession, name: str, on: bool, actor_tg_id: int) -> None:
    if name not in FLAGS:
        raise KeyError(name)
    await put(session, name, bool(on), actor_tg_id)


async def add_tester(session: AsyncSession, tg_id: int, actor_tg_id: int) -> bool:
    current = bot_testers()
    if tg_id in current or tg_id in env_testers():
        return False
    await put(session, TESTERS, sorted(current | {tg_id}), actor_tg_id)
    return True


async def remove_tester(session: AsyncSession, tg_id: int, actor_tg_id: int) -> bool:
    current = bot_testers()
    if tg_id not in current:
        return False
    await put(session, TESTERS, sorted(current - {tg_id}), actor_tg_id)
    return True

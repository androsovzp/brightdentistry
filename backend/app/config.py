"""Налаштування бота зі змінних оточення (Render) або локальних .env-файлів.

Локально (запуск із backend/) читаються ../.env.local (корінь репо: там уже лежить CLINICCARDS_API_KEY),
потім backend/.env і backend/.env.local — пізніші перекривають попередні. Змінні оточення важливіші за файли.
"""
from __future__ import annotations

import hashlib
from datetime import time
from functools import lru_cache
from typing import Literal
from zoneinfo import ZoneInfo

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def _ids(raw: str) -> list[int]:
    out: list[int] = []
    for part in (raw or "").replace(";", ",").split(","):
        part = part.strip()
        if part.lstrip("-").isdigit():
            out.append(int(part))
    return out


def _hhmm(raw: str) -> time:
    hh, mm = raw.strip().split(":")
    return time(int(hh), int(mm))


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=("../.env.local", ".env", ".env.local"), extra="ignore")

    # Telegram
    bright_bot_token: str = ""
    bot_run_mode: Literal["webhook", "polling", "off"] = "webhook"  # off — без Telegram: лише API й база (Docker без тестового бота)
    public_url: str = ""  # якщо порожньо — RENDER_EXTERNAL_URL
    render_external_url: str = ""
    webhook_secret: str = ""
    error_chat_id: int | None = None

    # Магазин: сайт передає замовлення в POST /api/orders, бот надсилає їх у чат замовлень
    site_api_secret: str = ""  # той самий, що BACKEND_API_SECRET у Vercel
    orders_chat_id: str = ""  # ID групи (від'ємне число)

    # Панель команди: адреса, за якою її відкривають. Порожньо — панель вимкнено (ні кнопки в боті, ні API)
    panel_url: str = ""
    panel_session_hours: int = 12  # приблизно одна зміна: комп'ютер на рецепції спільний

    # Особистий кабінет пацієнта: адреса. Порожньо — кабінет вимкнено (ні кнопки в боті, ні API)
    cabinet_url: str = ""
    cabinet_session_days: int = 30  # без активності
    cabinet_public: bool = False  # False — входять лише працівники й тестувальники; перемикач є в «⚙️ Налаштування»
    plans_enabled: bool = False  # плани лікування в панелі й кабінеті. Медичні дані: лише після рішення юриста й клініки

    # База
    database_url: str = "sqlite+aiosqlite:///./bright_local.db"

    # ClinicCards
    cliniccards_mode: Literal["demo", "live"] = "demo"
    cliniccards_api_key: str = ""
    cliniccards_base_url: str = "https://cliniccards.com/api"
    cliniccards_timeout: float = 20.0
    visit_title_source: Literal["auto", "price_items", "note"] = "auto"
    # Запис статусу візиту в ClinicCards (PUT /visits). Вимкнено, доки клініка не погодить.
    cliniccards_write_enabled: bool = False
    cc_status_confirmed: str = "CONFIRMED"  # пацієнт підтвердив у боті
    cc_status_no_answer: str = ""  # порожньо — без відповіді статус не змінюємо (рішення клініки 11.12); «Не додзвонилися» = NOT_CONFIRMED
    # PUT /visits вимагає непорожній коментар (1–400). Якщо в CC коментар порожній — підставляємо цей текст;
    # порожнє значення = не чіпати такі візити (рецепція змінить статус вручну).
    cc_empty_note_text: str = "Bright Bot"  # лише в зовсім порожній коментар; наявний не змінюємо

    # Клініка
    clinic_tz: str = "Europe/Kyiv"

    # Працівники: ID через кому; підписи — "id:Підпис;id:Підпис"
    bright_admin_ids: str = ""
    bright_head_admin_ids: str = ""
    bright_duty_admin_id: int | None = None
    bright_staff_signatures: str = ""

    # Пілот і прапорці
    patient_send_restricted: bool = True  # повідомлення з ініціативи бота — лише allowlist
    patient_send_allowlist: str = ""  # Telegram ID через кому
    auto_reminders_enabled: bool = False
    surveys_enabled: bool = False
    call_queue_autofill_enabled: bool = False  # «не підключений до бота» → черга дзвінків
    videos_enabled: bool = False
    phone_autoconfirm_single: bool = False
    scheduler_enabled: bool = True

    # Час
    reminder_lead_hours: int = 48  # нагадування за 48 год до прийому
    reminder_no_answer_hours: int = 24  # без відповіді за 24 год до прийому → черга дзвінків
    reminder_min_lead_hours: int = 2
    reminder_send_from: str = "09:00"
    reminder_send_to: str = "20:00"
    reminder_deadline_hours: int = 2  # мінімальний час на відповідь, якщо візит записали пізно
    survey_delay_min: int = 120
    survey_send_until: str = "21:00"
    survey_next_day_from: str = "10:00"  # за вчорашні візити, які закрили пізно, — з цієї години
    invite_ttl_hours: int = 72

    # Посилання
    shop_url: str = "https://shop.bright-dentistry.com"
    site_url: str = "https://bright-dentistry.com"
    price_url: str = "https://bright-dentistry.com/price"
    fsm_state_ttl_minutes: int = 120  # незавершене введення (коментар, відгук, номер) скасовується через 2 год
    events_keep_days: int = 400  # дрібні події статистики (натискання, перегляди) старші — видаляються; 0 — не видаляти

    @field_validator("bright_duty_admin_id", "error_chat_id", mode="before")
    @classmethod
    def _blank_id(cls, value: object) -> object:
        """`BRIGHT_DUTY_ADMIN_ID=` у .env-файлі означає «не задано», а не помилку."""
        return None if isinstance(value, str) and not value.strip() else value

    # ---- похідні значення ----
    @property
    def tz(self) -> ZoneInfo:
        return ZoneInfo(self.clinic_tz)

    @property
    def orders_chat(self) -> int | None:
        return next(iter(_ids(self.orders_chat_id)), None)

    @property
    def admin_ids(self) -> list[int]:
        return _ids(self.bright_admin_ids)

    @property
    def head_admin_ids(self) -> list[int]:
        return _ids(self.bright_head_admin_ids)

    @property
    def allowlist_ids(self) -> set[int]:
        return set(_ids(self.patient_send_allowlist))

    @property
    def staff_signatures(self) -> dict[int, str]:
        out: dict[int, str] = {}
        for part in (self.bright_staff_signatures or "").split(";"):
            if ":" in part:
                key, sig = part.split(":", 1)
                if key.strip().isdigit() and sig.strip():
                    out[int(key.strip())] = sig.strip()
        return out

    @property
    def telegram_secret(self) -> str:
        """Telegram дозволяє в secret_token лише A-Z a-z 0-9 _ -, а Render генерує base64 (+ / =) — передаємо hex-похідну."""
        return hashlib.sha256(self.webhook_secret.encode()).hexdigest() if self.webhook_secret else ""

    @property
    def webhook_base(self) -> str:
        return (self.public_url or self.render_external_url).rstrip("/")

    @property
    def panel_base(self) -> str:
        return self.panel_url.strip().rstrip("/")

    @property
    def cabinet_base(self) -> str:
        return self.cabinet_url.strip().rstrip("/")

    @property
    def reminder_window(self) -> tuple[time, time]:
        return _hhmm(self.reminder_send_from), _hhmm(self.reminder_send_to)

    @property
    def survey_until(self) -> time:
        return _hhmm(self.survey_send_until)

    @property
    def survey_morning(self) -> time:
        return _hhmm(self.survey_next_day_from)

    @property
    def async_database_url(self) -> str:
        url = self.database_url
        if url.startswith("postgres://"):
            url = "postgresql+asyncpg://" + url[len("postgres://"):]
        elif url.startswith("postgresql://"):
            url = "postgresql+asyncpg://" + url[len("postgresql://"):]
        return url


@lru_cache
def get_settings() -> Settings:
    return Settings()

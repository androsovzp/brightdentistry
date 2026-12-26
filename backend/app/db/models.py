"""Схема БД бота.

Два шари:
* дзеркало ClinicCards (cc_*) — лише копія, бот ці поля не редагує;
* власні дані бота з ключами patient_id / visit_id / tg_user_id — синхронізація їх не чіпає.
"""
from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    ForeignKey,
    Index,
    Integer,
    MetaData,
    String,
    Text,
    UniqueConstraint,
    false,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from app.clock import now_utc
from app.db.types import UtcDateTime

NAMING = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING)
    type_annotation_map = {datetime: UtcDateTime, dict[str, Any]: JSON, list[Any]: JSON}


def _now() -> datetime:
    return now_utc()


# ---------------------------------------------------------------- Telegram і працівники
class TgUser(Base):
    __tablename__ = "tg_users"

    tg_user_id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=False)
    username: Mapped[str | None] = mapped_column(String(64))
    first_name: Mapped[str | None] = mapped_column(String(128))
    last_name: Mapped[str | None] = mapped_column(String(128))
    phone_verified: Mapped[str | None] = mapped_column(String(20))
    search_text: Mapped[str] = mapped_column(Text, default="")
    started_at: Mapped[datetime] = mapped_column(default=_now)
    last_seen_at: Mapped[datetime] = mapped_column(default=_now)
    blocked_at: Mapped[datetime | None]
    # Джерело залучення (атрибуція): перше відоме з міченого посилання або вручну від адміністратора; None — «Невідомо»
    source_id: Mapped[int | None] = mapped_column(ForeignKey("traffic_sources.id"))
    source_set_by: Mapped[str | None] = mapped_column(String(8))  # link | staff
    source_set_at: Mapped[datetime | None]
    source_actor_tg_id: Mapped[int | None] = mapped_column(BigInteger)

    @property
    def display_name(self) -> str:
        name = " ".join(p for p in (self.first_name, self.last_name) if p).strip()
        if not name and self.username:
            name = f"@{self.username}"
        return name or f"ID {self.tg_user_id}"


class TrafficSource(Base):
    """Довідник джерел трафіку. Мічене посилання: t.me/<bot>?start=s_<code>."""

    __tablename__ = "traffic_sources"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    code: Mapped[str] = mapped_column(String(40), unique=True)
    # organic | paid | partner | recommendation | doctor — джерело залучення; entry — лише спосіб входу (QR, база…)
    category: Mapped[str] = mapped_column(String(16))
    label: Mapped[str] = mapped_column(String(96))
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[int | None] = mapped_column(BigInteger)
    created_at: Mapped[datetime] = mapped_column(default=_now)


class BotEntry(Base):
    """Журнал входів у бот (/start): за міткою або без неї. Лише додаємо записи."""

    __tablename__ = "bot_entries"
    __table_args__ = (Index("ix_bot_entries_created", "created_at"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    tg_user_id: Mapped[int] = mapped_column(BigInteger, index=True)
    source_id: Mapped[int | None] = mapped_column(ForeignKey("traffic_sources.id"))
    payload: Mapped[str] = mapped_column(String(64), default="")
    created_at: Mapped[datetime] = mapped_column(default=_now)


class Staff(Base):
    __tablename__ = "staff"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    tg_user_id: Mapped[int] = mapped_column(BigInteger, unique=True)
    signature: Mapped[str] = mapped_column(String(80))
    role: Mapped[str] = mapped_column(String(16), default="admin")  # admin | head
    is_duty: Mapped[bool] = mapped_column(Boolean, default=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    can_edit_texts: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())  # редактор текстів бота
    created_at: Mapped[datetime] = mapped_column(default=_now)

    @property
    def is_head(self) -> bool:
        return self.role == "head"


class PanelSession(Base):
    """Вхід у вебпанель. У браузера — випадковий токен у cookie, тут лише його хеш."""

    __tablename__ = "panel_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    token_sha256: Mapped[str] = mapped_column(String(64), unique=True)
    staff_id: Mapped[int] = mapped_column(ForeignKey("staff.id"))
    created_at: Mapped[datetime] = mapped_column(default=_now)
    expires_at: Mapped[datetime]
    device: Mapped[str] = mapped_column(String(64), default="", server_default="")  # «Chrome · Windows» — для журналу доступу
    last_seen_at: Mapped[datetime | None]  # остання дія, з точністю до 5 хв


class CabinetSession(Base):
    """Вхід пацієнта в особистий кабінет. У браузера — випадковий токен у cookie, тут лише його хеш."""

    __tablename__ = "cabinet_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    token_sha256: Mapped[str] = mapped_column(String(64), unique=True)
    tg_user_id: Mapped[int] = mapped_column(BigInteger, index=True)
    device: Mapped[str] = mapped_column(String(64), default="")
    created_at: Mapped[datetime] = mapped_column(default=_now)
    last_seen_at: Mapped[datetime] = mapped_column(default=_now)  # з точністю до 5 хв
    expires_at: Mapped[datetime]  # відсувається з кожним використанням


class AppSetting(Base):
    """Налаштування, які головні адміністратори змінюють у боті («⚙️ Налаштування»). Мають пріоритет над env."""

    __tablename__ = "app_settings"

    key: Mapped[str] = mapped_column(String(48), primary_key=True)
    value: Mapped[Any] = mapped_column(JSON)
    updated_by: Mapped[int | None] = mapped_column(BigInteger)
    updated_at: Mapped[datetime] = mapped_column(default=_now)


class TextOverride(Base):
    """Тексти бота, змінені в «📝 Тексти бота». Стандартні значення — у tg/texts.py."""

    __tablename__ = "text_overrides"

    key: Mapped[str] = mapped_column(String(48), primary_key=True)
    value: Mapped[str] = mapped_column(Text)
    updated_by: Mapped[int | None] = mapped_column(BigInteger)
    updated_at: Mapped[datetime] = mapped_column(default=_now)


# ---------------------------------------------------------------- Дзеркало ClinicCards
class CcPatient(Base):
    __tablename__ = "cc_patients"

    patient_id: Mapped[str] = mapped_column(String(32), primary_key=True)
    lastname: Mapped[str] = mapped_column(String(64), default="")
    firstname: Mapped[str] = mapped_column(String(64), default="")
    phone: Mapped[str | None] = mapped_column(String(20), index=True)
    phone2: Mapped[str | None] = mapped_column(String(20), index=True)
    birthday: Mapped[str | None] = mapped_column(String(10))
    code: Mapped[str | None] = mapped_column(String(32))
    search_text: Mapped[str] = mapped_column(Text, default="")
    synced_at: Mapped[datetime] = mapped_column(default=_now)
    sync_run_id: Mapped[int | None] = mapped_column(Integer)  # останнє повне вивантаження, у якому був пацієнт
    missing_since: Mapped[datetime | None]

    @property
    def full_name(self) -> str:
        return f"{self.lastname} {self.firstname}".strip() or f"Картка {self.patient_id}"

    @property
    def short_name(self) -> str:
        """«Анна О.» — для повідомлень пацієнту."""
        if self.firstname:
            return f"{self.firstname} {self.lastname[:1]}.".strip() if self.lastname else self.firstname
        return self.full_name


class CcVisit(Base):
    __tablename__ = "cc_visits"
    __table_args__ = (
        Index("ix_cc_visits_patient_start", "patient_id", "start_at"),
        Index("ix_cc_visits_status_start", "status", "start_at"),
    )

    visit_id: Mapped[str] = mapped_column(String(32), primary_key=True)
    patient_id: Mapped[str] = mapped_column(String(32))
    doctor_id: Mapped[str | None] = mapped_column(String(32))
    doctor_name: Mapped[str] = mapped_column(String(128), default="")
    status: Mapped[str] = mapped_column(String(20))
    start_at: Mapped[datetime]
    end_at: Mapped[datetime]
    title: Mapped[str] = mapped_column(String(255), default="")
    cabinet: Mapped[str | None] = mapped_column(String(64))
    date_edited: Mapped[str | None] = mapped_column(String(20))
    fingerprint: Mapped[str] = mapped_column(String(16))
    synced_at: Mapped[datetime] = mapped_column(default=_now)
    missing_since: Mapped[datetime | None]


class CcStaff(Base):
    __tablename__ = "cc_staff"

    doctor_id: Mapped[str] = mapped_column(String(32), primary_key=True)
    lastname: Mapped[str] = mapped_column(String(64), default="")
    firstname: Mapped[str] = mapped_column(String(64), default="")
    role: Mapped[str | None] = mapped_column(String(32))
    synced_at: Mapped[datetime] = mapped_column(default=_now)


# ---------------------------------------------------------------- Прив'язка картки
class PatientLink(Base):
    __tablename__ = "patient_links"
    __table_args__ = (UniqueConstraint("patient_id", "tg_user_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    patient_id: Mapped[str] = mapped_column(String(32), index=True)
    tg_user_id: Mapped[int] = mapped_column(BigInteger, index=True)
    relation: Mapped[str] = mapped_column(String(16), default="self")  # self | guardian
    status: Mapped[str] = mapped_column(String(16), default="pending")  # pending|confirmed|rejected|revoked
    source: Mapped[str] = mapped_column(String(16))  # manual | invite | phone
    request_id: Mapped[int | None] = mapped_column(Integer)
    confirmed_by: Mapped[int | None] = mapped_column(BigInteger)
    created_at: Mapped[datetime] = mapped_column(default=_now)
    confirmed_at: Mapped[datetime | None]
    revoked_at: Mapped[datetime | None]
    history_at: Mapped[datetime | None]  # коли для кабінету дібрали давні візити цієї картки (services/cabinet_history.py)
    # Команда закрила цій людині картку в кабінеті. Повторне підключення картки доступу не повертає, лише команда
    cabinet_closed_at: Mapped[datetime | None]
    cabinet_closed_by: Mapped[int | None] = mapped_column(Integer)  # staff.id
    # Лікування в кабінеті: команда перевірила особу за документом і отримала згоду. Повторне підключення — перевірити знову
    care_at: Mapped[datetime | None]
    care_by: Mapped[int | None] = mapped_column(Integer)  # staff.id


class TreatmentPlan(Base):
    """План лікування: чернетка, яку править команда. Пацієнт бачить лише версії (services/plans.py)."""

    __tablename__ = "treatment_plans"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    patient_id: Mapped[str] = mapped_column(String(32), index=True)
    body: Mapped[dict[str, Any]]
    rev: Mapped[int] = mapped_column(Integer)  # росте з кожною правкою: двоє не перезапишуть одне одного
    submitted_at: Mapped[datetime | None]
    approved_at: Mapped[datetime | None]
    approved_doctor: Mapped[str | None] = mapped_column(String(128))
    approved_by: Mapped[int | None] = mapped_column(Integer)  # хто з команди записав погодження (staff.id)
    published: Mapped[int | None] = mapped_column(Integer)  # номер останньої опублікованої версії
    published_rev: Mapped[int | None] = mapped_column(Integer)
    hidden_at: Mapped[datetime | None]
    created_at: Mapped[datetime] = mapped_column(default=_now)
    updated_at: Mapped[datetime] = mapped_column(default=_now)
    updated_by: Mapped[int | None] = mapped_column(Integer)


class TreatmentPlanVersion(Base):
    """Опублікована версія плану. Не змінюється."""

    __tablename__ = "treatment_plan_versions"
    __table_args__ = (UniqueConstraint("plan_id", "number"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    plan_id: Mapped[int] = mapped_column(ForeignKey("treatment_plans.id"))
    number: Mapped[int] = mapped_column(Integer)
    body: Mapped[dict[str, Any]]
    approved_doctor: Mapped[str] = mapped_column(String(128))
    approved_at: Mapped[datetime]
    approved_by: Mapped[int | None] = mapped_column(Integer)
    published_at: Mapped[datetime] = mapped_column(default=_now)
    published_by: Mapped[int | None] = mapped_column(Integer)


class LinkRequest(Base):
    __tablename__ = "link_requests"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    tg_user_id: Mapped[int] = mapped_column(BigInteger, index=True)
    phone: Mapped[str] = mapped_column(String(20))
    candidates: Mapped[list[Any]] = mapped_column(default=lambda: [])
    status: Mapped[str] = mapped_column(String(16), default="open")  # open | done | rejected
    handled_by: Mapped[int | None] = mapped_column(BigInteger)
    created_at: Mapped[datetime] = mapped_column(default=_now)
    handled_at: Mapped[datetime | None]


class DeepLinkToken(Base):
    __tablename__ = "deep_link_tokens"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    kind: Mapped[str] = mapped_column(String(16))  # invite | staff | panel | cabinet
    token_sha256: Mapped[str] = mapped_column(String(64), unique=True)
    payload: Mapped[dict[str, Any]] = mapped_column(default=lambda: {})
    created_by: Mapped[int | None] = mapped_column(BigInteger)
    created_at: Mapped[datetime] = mapped_column(default=_now)
    expires_at: Mapped[datetime]
    used_at: Mapped[datetime | None]
    used_by: Mapped[int | None] = mapped_column(BigInteger)


# ---------------------------------------------------------------- Шар розширення (немає полів у CC)
class PatientProfileExt(Base):
    __tablename__ = "patient_profile_ext"

    patient_id: Mapped[str] = mapped_column(String(32), primary_key=True)
    preferred_channel: Mapped[str | None] = mapped_column(String(16))  # telegram | call | sms
    preferred_time: Mapped[str | None] = mapped_column(String(64))
    updated_by: Mapped[int | None] = mapped_column(BigInteger)
    updated_at: Mapped[datetime] = mapped_column(default=_now)


class Tag(Base):
    __tablename__ = "tags"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(48), unique=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[int | None] = mapped_column(BigInteger)
    created_at: Mapped[datetime] = mapped_column(default=_now)


class PatientTag(Base):
    __tablename__ = "patient_tags"

    patient_id: Mapped[str] = mapped_column(String(32), primary_key=True)
    tag_id: Mapped[int] = mapped_column(ForeignKey("tags.id"), primary_key=True)
    assigned_by: Mapped[int | None] = mapped_column(BigInteger)
    assigned_at: Mapped[datetime] = mapped_column(default=_now)


class PatientNote(Base):
    __tablename__ = "patient_notes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    patient_id: Mapped[str] = mapped_column(String(32), index=True)
    author_tg_id: Mapped[int] = mapped_column(BigInteger)
    text: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(default=_now)
    deleted_at: Mapped[datetime | None]
    deleted_by: Mapped[int | None] = mapped_column(BigInteger)


class Consent(Base):
    """Лише додаємо записи: поточний стан — останній запис цього виду."""

    __tablename__ = "consents"
    __table_args__ = (Index("ix_consents_user_kind", "tg_user_id", "kind", "id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    tg_user_id: Mapped[int] = mapped_column(BigInteger)
    patient_id: Mapped[str | None] = mapped_column(String(32))
    kind: Mapped[str] = mapped_column(String(16))  # service | marketing | medical
    granted: Mapped[bool] = mapped_column(Boolean)
    source: Mapped[str] = mapped_column(String(16))  # bot | reception
    actor_tg_id: Mapped[int | None] = mapped_column(BigInteger)
    created_at: Mapped[datetime] = mapped_column(default=_now)


# ---------------------------------------------------------------- Підтримка
class SupportDialog(Base):
    __tablename__ = "support_dialogs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    tg_user_id: Mapped[int] = mapped_column(BigInteger, unique=True)
    status: Mapped[str] = mapped_column(String(16), default="new")  # new | in_work | closed
    assignee_staff_id: Mapped[int | None] = mapped_column(ForeignKey("staff.id"))
    awaiting_reply: Mapped[bool] = mapped_column(Boolean, default=False)
    topic: Mapped[str] = mapped_column(String(120), default="")
    episode_opened_at: Mapped[datetime] = mapped_column(default=_now)
    episode_first_response_at: Mapped[datetime | None]
    last_in_at: Mapped[datetime | None]
    last_out_at: Mapped[datetime | None]
    offhours_notice_at: Mapped[datetime | None]
    created_at: Mapped[datetime] = mapped_column(default=_now)
    closed_at: Mapped[datetime | None]
    cabinet_seen_id: Mapped[int | None] = mapped_column(Integer)  # останнє повідомлення, яке пацієнт бачив у кабінеті
    # Гілка розмови в групі працівників (services/threads.py)
    thread_chat_id: Mapped[int | None] = mapped_column(BigInteger)
    thread_id: Mapped[int | None] = mapped_column(Integer)
    thread_from_id: Mapped[int] = mapped_column(Integer, default=0, server_default="0")  # повідомлення до нього — лише в короткій історії
    thread_state: Mapped[str] = mapped_column(String(32), default="", server_default="")  # що вже показано: значок:хто веде:закрито
    # Скільки було змін і скільки з них уже в гілці. Різні — гілку треба оновити, навіть після перезапуску сервера
    thread_rev: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    thread_done: Mapped[int] = mapped_column(Integer, default=0, server_default="0")


class SupportMessage(Base):
    __tablename__ = "support_messages"
    __table_args__ = (UniqueConstraint("dialog_id", "direction", "tg_message_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    dialog_id: Mapped[int] = mapped_column(ForeignKey("support_dialogs.id"), index=True)
    direction: Mapped[str] = mapped_column(String(8))  # in | out | system
    staff_id: Mapped[int | None] = mapped_column(ForeignKey("staff.id"))
    tg_message_id: Mapped[int | None] = mapped_column(BigInteger)
    text: Mapped[str] = mapped_column(Text, default="")
    media_type: Mapped[str | None] = mapped_column(String(16))
    media_meta: Mapped[dict | None] = mapped_column(JSON(none_as_null=True))  # опис файлу в Telegram (services/media.py); None — у старих повідомленнях
    # ok | failed | sending (з панелі чи гілки, ще надсилається) | deleted (відкликано в пацієнта)
    delivery_status: Mapped[str] = mapped_column(String(8), default="ok")
    delivery_error: Mapped[str | None] = mapped_column(String(255))
    request_id: Mapped[str | None] = mapped_column(String(36), unique=True)  # ключ повтору з панелі чи гілки: другої відповіді не буде
    thread_msg_id: Mapped[int | None] = mapped_column(Integer, index=True)  # це саме повідомлення в гілці групи
    created_at: Mapped[datetime] = mapped_column(default=_now)


class SupportEvent(Base):
    __tablename__ = "support_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    dialog_id: Mapped[int] = mapped_column(ForeignKey("support_dialogs.id"), index=True)
    kind: Mapped[str] = mapped_column(String(24))
    actor_staff_id: Mapped[int | None] = mapped_column(Integer)
    from_staff_id: Mapped[int | None] = mapped_column(Integer)
    to_staff_id: Mapped[int | None] = mapped_column(Integer)
    meta: Mapped[dict[str, Any]] = mapped_column(default=lambda: {})
    created_at: Mapped[datetime] = mapped_column(default=_now)


class StaffNotification(Base):
    __tablename__ = "staff_notifications"
    __table_args__ = (UniqueConstraint("idem_key", "staff_tg_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    idem_key: Mapped[str] = mapped_column(String(96))
    staff_tg_id: Mapped[int] = mapped_column(BigInteger)
    tg_message_id: Mapped[int | None] = mapped_column(BigInteger)
    error: Mapped[str | None] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(default=_now)


# ---------------------------------------------------------------- Нагадування, черга дзвінків, анкети
class Reminder(Base):
    __tablename__ = "reminders"
    __table_args__ = (UniqueConstraint("visit_id", "tg_user_id", "kind", "fingerprint"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    visit_id: Mapped[str] = mapped_column(String(32), index=True)
    patient_id: Mapped[str] = mapped_column(String(32))
    tg_user_id: Mapped[int] = mapped_column(BigInteger)
    kind: Mapped[str] = mapped_column(String(8))  # manual | auto
    fingerprint: Mapped[str] = mapped_column(String(16))
    visit_start_at: Mapped[datetime]
    status: Mapped[str] = mapped_column(String(16), default="sending")  # sending|sent|failed|stale|no_response
    response: Mapped[str | None] = mapped_column(String(16))  # confirm | reschedule | cancel | call_me
    responded_at: Mapped[datetime | None]
    deadline_at: Mapped[datetime | None]
    tg_message_id: Mapped[int | None] = mapped_column(BigInteger)
    sent_by: Mapped[int | None] = mapped_column(BigInteger)
    error: Mapped[str | None] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(default=_now)


class CallTask(Base):
    __tablename__ = "call_tasks"
    __table_args__ = (UniqueConstraint("visit_id", "reason"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    patient_id: Mapped[str | None] = mapped_column(String(32))
    tg_user_id: Mapped[int | None] = mapped_column(BigInteger)
    visit_id: Mapped[str | None] = mapped_column(String(32))
    reminder_id: Mapped[int | None] = mapped_column(Integer)
    reason: Mapped[str] = mapped_column(String(16))  # call_me|reschedule|cancel|no_response|undelivered|not_connected
    status: Mapped[str] = mapped_column(String(16), default="open")  # open|in_progress|done|dismissed
    assignee_tg_id: Mapped[int | None] = mapped_column(BigInteger)
    outcome: Mapped[str | None] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(default=_now)
    updated_at: Mapped[datetime] = mapped_column(default=_now)


class PastVisit(Base):
    """Давні візити прив'язаних карток — лише для кабінету. Дзеркало cc_visits тримає всю клініку, але тільки з часу запуску
    бота; якби давні візити кількох карток лягли туди, статистика за ті місяці стала б хибною."""

    __tablename__ = "past_visits"
    __table_args__ = (Index("ix_past_visits_patient_start", "patient_id", "start_at"),)

    visit_id: Mapped[str] = mapped_column(String(32), primary_key=True)
    patient_id: Mapped[str] = mapped_column(String(32))
    doctor_name: Mapped[str] = mapped_column(String(128), default="")
    status: Mapped[str] = mapped_column(String(20))
    start_at: Mapped[datetime]
    end_at: Mapped[datetime]


class CallMark(Base):
    """Результат дзвінка з панелі (екран «Дзвінки»): один рядок на візит, останній стан.

    version росте з кожною зміною: панель каже, яку версію бачила, і чужу свіжу відмітку не перезапише мовчки.
    Наслідки (статус у ClinicCards, закриття завдань черги) виконуються з затримкою, коли відмітку вже не скасовують:
    pending — результат змінився, а наслідки ще не виконано.
    """

    __tablename__ = "call_marks"

    visit_id: Mapped[str] = mapped_column(String(32), primary_key=True)
    result: Mapped[str | None] = mapped_column(String(8))  # ok | miss | move | cancel; None — відмітку знято
    comment: Mapped[str | None] = mapped_column(String(500))
    staff_id: Mapped[int | None] = mapped_column(Integer)
    marked_at: Mapped[datetime | None]
    fingerprint: Mapped[str | None] = mapped_column(String(16))  # візит у момент відмітки
    version: Mapped[int] = mapped_column(Integer, default=0)
    pending: Mapped[bool] = mapped_column(Boolean, default=False)
    cc_result: Mapped[str | None] = mapped_column(String(16))  # чим скінчився запис «Підтверджено» в ClinicCards
    calling_staff_id: Mapped[int | None] = mapped_column(Integer)  # хто саме зараз дзвонить
    calling_at: Mapped[datetime | None]


class CancelReason(Base):
    """Чому візит скасували чи перенесли (екран «Дзвінки» → «Скасування»): один рядок на візит.

    noticed_at — коли синхронізація побачила зміну статусу: ClinicCards не каже, коли візит скасували.
    version росте з кожною зміною причини, як у call_marks.
    """

    __tablename__ = "cancel_reasons"

    visit_id: Mapped[str] = mapped_column(String(32), primary_key=True)
    noticed_at: Mapped[datetime | None]
    reason: Mapped[str | None] = mapped_column(String(16))  # код із services/cancels.py; None — ще не вказано або знято
    comment: Mapped[str | None] = mapped_column(String(500))
    staff_id: Mapped[int | None] = mapped_column(Integer)
    set_at: Mapped[datetime | None]
    version: Mapped[int] = mapped_column(Integer, default=0)


class Survey(Base):
    __tablename__ = "surveys"
    __table_args__ = (
        CheckConstraint("csat IS NULL OR (csat BETWEEN 1 AND 5)", name="csat_range"),
        CheckConstraint("nps IS NULL OR (nps BETWEEN 0 AND 10)", name="nps_range"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    visit_id: Mapped[str] = mapped_column(String(32), unique=True)
    patient_id: Mapped[str] = mapped_column(String(32))
    doctor_id: Mapped[str | None] = mapped_column(String(32))
    doctor_name: Mapped[str] = mapped_column(String(128), default="")
    visit_start_at: Mapped[datetime]
    tg_user_id: Mapped[int] = mapped_column(BigInteger)
    invited_at: Mapped[datetime | None]
    invite_error: Mapped[str | None] = mapped_column(String(255))
    tg_message_id: Mapped[int | None] = mapped_column(BigInteger)
    csat: Mapped[int | None] = mapped_column(Integer)
    csat_comment: Mapped[str | None] = mapped_column(Text)
    nps: Mapped[int | None] = mapped_column(Integer)
    nps_comment: Mapped[str | None] = mapped_column(Text)
    completed_at: Mapped[datetime | None]


class GeneralFeedback(Base):
    __tablename__ = "general_feedback"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    tg_user_id: Mapped[int] = mapped_column(BigInteger)
    patient_ids: Mapped[list[Any]] = mapped_column(default=lambda: [])
    text: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(default=_now)


# ---------------------------------------------------------------- Магазин
class Order(Base):
    """Замовлення із сайту. Склад і ціни — знімок на момент замовлення (каталог живе в репозиторії сайту)."""

    __tablename__ = "orders"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    number: Mapped[str] = mapped_column(String(16), unique=True)  # BD-123456 — його бачить покупець
    request_id: Mapped[str] = mapped_column(String(64), unique=True)  # повтор того самого запиту не створює дубль
    first_name: Mapped[str] = mapped_column(String(100))
    last_name: Mapped[str] = mapped_column(String(100), default="")
    phone: Mapped[str] = mapped_column(String(32))
    city: Mapped[str] = mapped_column(String(120), default="")
    warehouse: Mapped[str] = mapped_column(String(200), default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    delivery: Mapped[str] = mapped_column(String(16))  # nova_poshta | pickup
    payment: Mapped[str] = mapped_column(String(16))  # prepayment | at_clinic
    items: Mapped[list[Any]]  # [{code, title, price_kop, quantity}]
    total_kop: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(default=_now, index=True)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    attempted_at: Mapped[datetime | None]
    notified_at: Mapped[datetime | None]  # коли повідомлення потрапило в чат замовлень
    notify_error: Mapped[str | None] = mapped_column(String(255))


# ---------------------------------------------------------------- Статистика
class Event(Base):
    """Журнал подій для статистики (services/events.py): лише додаємо записи.

    Без персональних даних: назва події з каталогу, час, внутрішні id і кілька коротких полів (теж із каталогу).
    Те, що вже має власну історію (входи, нагадування, анкети, підтримка, замовлення), сюди не дублюється.
    """

    __tablename__ = "events"
    __table_args__ = (Index("ix_events_name_at", "name", "at"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    at: Mapped[datetime] = mapped_column(default=_now, index=True)
    name: Mapped[str] = mapped_column(String(32))
    tg_user_id: Mapped[int | None] = mapped_column(BigInteger)
    staff_id: Mapped[int | None] = mapped_column(Integer)
    patient_id: Mapped[str | None] = mapped_column(String(32))
    visit_id: Mapped[str | None] = mapped_column(String(32))
    props: Mapped[dict[str, Any]] = mapped_column(default=lambda: {})


# ---------------------------------------------------------------- Службові
class SyncRun(Base):
    __tablename__ = "sync_runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    kind: Mapped[str] = mapped_column(String(16))  # visits | horizon | patients | check
    mode: Mapped[str] = mapped_column(String(8))
    started_at: Mapped[datetime] = mapped_column(default=_now)
    finished_at: Mapped[datetime | None]
    ok: Mapped[bool] = mapped_column(Boolean, default=False)
    fetched: Mapped[int] = mapped_column(Integer, default=0)
    matched: Mapped[int] = mapped_column(Integer, default=0)
    error: Mapped[str | None] = mapped_column(Text)


class FsmState(Base):
    __tablename__ = "fsm_states"

    key: Mapped[str] = mapped_column(String(160), primary_key=True)
    state: Mapped[str | None] = mapped_column(String(128))
    data: Mapped[dict[str, Any]] = mapped_column(default=lambda: {})
    updated_at: Mapped[datetime] = mapped_column(default=_now)


class CcOutbox(Base):
    """Майбутній запис у ClinicCards. На пілоті не використовується."""

    __tablename__ = "cc_outbox"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    kind: Mapped[str] = mapped_column(String(24))
    payload: Mapped[dict[str, Any]] = mapped_column(default=lambda: {})
    status: Mapped[str] = mapped_column(String(16), default="disabled")
    created_at: Mapped[datetime] = mapped_column(default=_now)

"""Екран «Статистика» вебпанелі: показники за період і порівняння з попереднім таким самим періодом.

Рахуємо з наявних таблиць (входи, прив'язки, нагадування, анкети, підтримка, замовлення) і журналу подій (events).
Журнал ведемо з 22.12.2026: показники з нього (активність у боті, запити на запис, дзвінки з панелі) до цієї дати
порожні — панель про це попереджає за полем eventsSince.

Імен пацієнтів, телефонів і текстів тут немає: лише числа, назви джерел, лікарів і підписи працівників.
Дні — за часом клініки (Europe/Kyiv). Працівників серед пацієнтів не рахуємо.
"""
from __future__ import annotations

import statistics
from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Any

from sqlalchemy import and_, func, select, true
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import to_local
from app.config import get_settings
from app.db.models import (
    CancelReason,
    CcVisit,
    Event,
    Order,
    PatientLink,
    Reminder,
    Staff,
    SupportEvent,
    SupportMessage,
    Survey,
    TgUser,
    TrafficSource,
)
from app.services.cancels import MOVED_REASONS, REASONS
from app.services.catalog import is_open
from app.services.cliniccards.schemas import GONE_STATUSES
from app.services.surveys import csat_pct, nps

MAX_DAYS = 366
WEEKLY_FROM = 63  # довший період показуємо тижнями: 90 стовпчиків по днях не прочитати
SLA_MINUTES = 20  # перша відповідь у робочий час довша — «чекали довго» (у панелі розмова червоніє з 20 хв)
DELIVERED = ("sent", "no_response", "stale")  # нагадування дійшло до пацієнта
CAME, MISSED = "VISITED", "DID_NOT_COME"
UNKNOWN = "Невідомо"
CONSULT = "Консультація: допомогти обрати"

MENU = {  # кнопки головного меню бота (tg/keyboards.py); «Ціни» й «Магазин» — посилання, їх Telegram нам не повідомляє
    "book": "Записатися на прийом", "visits": "Мої візити", "care": "Відділ турботи", "support": "Поставити запитання",
    "feedback": "Залишити відгук", "doctors": "Наші лікарі", "about": "Про клініку", "videos": "Корисні відео",
}


@dataclass(frozen=True)
class Span:
    first: date  # перший день, включно
    last: date  # останній день, включно

    @property
    def days(self) -> int:
        return (self.last - self.first).days + 1

    @property
    def start(self) -> datetime:
        return _midnight(self.first)

    @property
    def end(self) -> datetime:
        return _midnight(self.last + timedelta(days=1))

    def previous(self) -> Span:
        return Span(self.first - timedelta(days=self.days), self.first - timedelta(days=1))


def _midnight(day: date) -> datetime:
    return datetime.combine(day, time(0), tzinfo=get_settings().tz)


def _between(column, span: Span):
    return and_(column >= span.start, column < span.end)


def _not_staff(column, staff: set[int]):
    return column.not_in(staff) if staff else true()


def _pct(part: int, whole: int) -> float | None:
    return round(100 * part / whole, 1) if whole else None


def _median(values: list[float]) -> float | None:
    return round(statistics.median(values), 1) if values else None


async def _staff_tg_ids(session: AsyncSession) -> set[int]:
    return set(await session.scalars(select(Staff.tg_user_id)))


async def _events(session: AsyncSession, span: Span, *names: str) -> list[Event]:
    return list(await session.scalars(select(Event).where(Event.name.in_(names), _between(Event.at, span))))


async def _linked_patients(session: AsyncSession) -> set[str]:
    return set(await session.scalars(select(PatientLink.patient_id).where(PatientLink.status == "confirmed")))


async def _visits(session: AsyncSession, span: Span) -> list[CcVisit]:
    return list(await session.scalars(select(CcVisit).where(
        _between(CcVisit.start_at, span), CcVisit.missing_since.is_(None), CcVisit.status.not_in(GONE_STATUSES))))


async def _cancels(session: AsyncSession, span: Span) -> dict[str, Any]:
    """Скасування серед візитів, запланованих на дні періоду: скільки, чому, у яких лікарів."""
    rows = (await session.execute(
        select(CcVisit.status, CcVisit.doctor_name, CancelReason.reason)
        .outerjoin(CancelReason, CancelReason.visit_id == CcVisit.visit_id)
        .where(_between(CcVisit.start_at, span), CcVisit.missing_since.is_(None)))).all()
    reasons = {status: Counter(reason for s, _, reason in rows if s == status and reason) for status in GONE_STATUSES}
    doctors: dict[str, Counter] = {}
    for status, doctor, _ in rows:
        doctors.setdefault(doctor or "—", Counter()).update(("visits", status))
    return {
        "visits": len(rows),
        "cancelled": sum(1 for r in rows if r.status == "CANCELLED"), "moved": sum(1 for r in rows if r.status == "MOVED"),
        "withReason": reasons["CANCELLED"].total(), "movedWithReason": reasons["MOVED"].total(),
        "reasons": _ranked(reasons["CANCELLED"], REASONS), "movedReasons": _ranked(reasons["MOVED"], MOVED_REASONS),
        "doctors": sorted(({"name": name, "visits": c["visits"], "cancelled": c["CANCELLED"], "moved": c["MOVED"]}
                           for name, c in doctors.items() if c["CANCELLED"] or c["MOVED"]),
                          key=lambda r: (-r["cancelled"], -r["moved"], r["name"])),
    }


# ---------------------------------------------------------------- головні показники (і для попереднього періоду)
async def summary(session: AsyncSession, span: Span) -> dict[str, float | int | None]:
    staff = await _staff_tg_ids(session)
    linked = await _linked_patients(session)

    new_users = await session.scalar(select(func.count()).select_from(TgUser).where(
        _between(TgUser.started_at, span), _not_staff(TgUser.tg_user_id, staff))) or 0
    active = {e.tg_user_id for e in await _events(session, span, "bot.tap", "bot.msg") if e.tg_user_id not in staff}
    bookings = [e for e in await _events(session, span, "booking.request") if e.tg_user_id not in staff]

    visits = await _visits(session, span)
    patients = {v.patient_id for v in visits}
    past = [v for v in visits if v.status in (CAME, MISSED)]

    rem = await _reminders(session, span)
    sent_visits = {r.visit_id for r in rem if r.status in DELIVERED or r.response}
    confirmed_visits = {r.visit_id for r in rem if r.response == "confirm"}

    surveys = await _surveys(session, span)
    support = await _support(session, span)
    orders = await _orders(session, span)
    return {
        "newUsers": new_users,
        "activeUsers": len(active),
        "bookings": len(bookings),
        "coverage": _pct(len(patients & linked), len(patients)),
        "selfConfirmed": _pct(len(confirmed_visits), len(sent_visits)),
        "noShow": _pct(sum(1 for v in past if v.status == MISSED), len(past)),
        "csat": csat_pct([s.csat for s in surveys if s.csat is not None]),
        "nps": nps([s.nps for s in surveys if s.nps is not None]),
        "dialogs": support["dialogs"],
        "firstResponse": support["firstResponseWork"],
        "orders": len(orders),
        "revenue": sum(o.total_kop for o in orders) // 100,
    }


async def _reminders(session: AsyncSession, span: Span) -> list[Reminder]:
    return list(await session.scalars(select(Reminder).where(_between(Reminder.created_at, span))))


async def _surveys(session: AsyncSession, span: Span) -> list[Survey]:
    return list(await session.scalars(select(Survey).where(_between(Survey.completed_at, span))))


async def _orders(session: AsyncSession, span: Span) -> list[Order]:
    return list(await session.scalars(select(Order).where(_between(Order.created_at, span))))


async def _support(session: AsyncSession, span: Span) -> dict[str, Any]:
    rows = list(await session.scalars(select(SupportEvent).where(
        _between(SupportEvent.created_at, span), SupportEvent.kind.in_(("opened", "reopened", "first_response")))))
    work: list[float] = []
    off: list[float] = []
    for e in rows:
        if e.kind != "first_response":
            continue
        seconds = float(e.meta.get("seconds", 0))
        opened = to_local(e.created_at) - timedelta(seconds=seconds)  # коли пацієнт написав
        (work if is_open(opened) else off).append(seconds)
    return {
        "dialogs": sum(1 for e in rows if e.kind in ("opened", "reopened")),
        "newPatients": sum(1 for e in rows if e.kind == "opened"),
        "repeat": sum(1 for e in rows if e.kind == "reopened"),
        "firstResponseWork": _median(work),
        "firstResponseOff": _median(off),
        "late": sum(1 for s in work if s > SLA_MINUTES * 60),
        "answered": len(work) + len(off),
    }


# ---------------------------------------------------------------- розділи екрана (лише для обраного періоду)
def _bucket(day: date, weekly: bool) -> date:
    return day - timedelta(days=day.weekday()) if weekly else day


def _trend(span: Span, series: dict[str, Iterable[datetime]], distinct: dict[str, Iterable[tuple[datetime, int]]]) -> list[dict]:
    weekly = span.days >= WEEKLY_FROM
    keys: list[date] = []
    day = span.first
    while day <= span.last:
        b = _bucket(day, weekly)
        if not keys or keys[-1] != b:
            keys.append(b)
        day += timedelta(days=1)
    rows = {k: {"d": k.isoformat()} for k in keys}
    for name, times in series.items():
        counts = Counter(_bucket(to_local(t).date(), weekly) for t in times)
        for k in keys:
            rows[k][name] = counts.get(k, 0)
    for name, pairs in distinct.items():
        seen: dict[date, set[int]] = {}
        for t, who in pairs:
            seen.setdefault(_bucket(to_local(t).date(), weekly), set()).add(who)
        for k in keys:
            rows[k][name] = len(seen.get(k, ()))
    return [rows[k] for k in keys]


async def _sources(session: AsyncSession, span: Span, staff: set[int], booked: set[int]) -> list[dict]:
    users = (await session.execute(select(TgUser.tg_user_id, TrafficSource.label, TrafficSource.category)
                                   .join(TrafficSource, TrafficSource.id == TgUser.source_id, isouter=True)
                                   .where(_between(TgUser.started_at, span)))).all()
    linked_users = set(await session.scalars(select(PatientLink.tg_user_id).where(PatientLink.status == "confirmed")))
    out: dict[str, dict] = {}
    for uid, label, category in users:
        if uid in staff:
            continue
        row = out.setdefault(label or UNKNOWN, {"label": label or UNKNOWN, "category": category or "unknown",
                                                "new": 0, "linked": 0, "booked": 0})
        row["new"] += 1
        row["linked"] += uid in linked_users
        row["booked"] += uid in booked
    return sorted(out.values(), key=lambda r: (r["label"] == UNKNOWN, -r["new"], r["label"]))


def _ranked(counter: Counter, labels: dict[str, str] | None = None) -> list[dict]:
    rows = [{"label": (labels or {}).get(k, k), "n": n} for k, n in counter.items()]
    return sorted(rows, key=lambda r: (-r["n"], r["label"]))


async def _team(session: AsyncSession, span: Span) -> list[dict]:
    staff = list(await session.scalars(select(Staff).order_by(Staff.signature)))
    replies = (await session.execute(select(SupportMessage.staff_id, SupportMessage.request_id).where(
        SupportMessage.direction == "out", SupportMessage.staff_id.is_not(None), _between(SupportMessage.created_at, span)))).all()
    acts = await _events(session, span, "call.mark", "task.action")
    rows = []
    for s in staff:
        mine = [r for r in replies if r.staff_id == s.id]
        marks = [e for e in acts if e.staff_id == s.id and e.name == "call.mark"]
        tasks = [e for e in acts if e.staff_id == s.id and e.name == "task.action"]
        # request_id є у відповідей із панелі й з групи з гілками; з групи — «tg:…» (tg/routers/threads.py)
        panel = (sum(1 for r in mine if r.request_id and not r.request_id.startswith("tg:")) + len(marks)
                 + sum(1 for e in tasks if e.props.get("via") == "panel"))
        total = len(mine) + len(marks) + len(tasks)
        if total or s.active:
            rows.append({"name": s.signature, "active": s.active, "replies": len(mine), "calls": len(marks),
                         "tasks": len(tasks), "panelShare": _pct(panel, total)})
    return sorted(rows, key=lambda r: (-(r["replies"] + r["calls"] + r["tasks"]), r["name"]))


async def report(session: AsyncSession, span: Span) -> dict[str, Any]:
    staff = await _staff_tg_ids(session)
    linked = await _linked_patients(session)
    current, before = await summary(session, span), await summary(session, span.previous())

    taps = [e for e in await _events(session, span, "bot.tap", "bot.msg") if e.tg_user_id not in staff]
    bookings = [e for e in await _events(session, span, "booking.request") if e.tg_user_id not in staff]
    new_users = list(await session.scalars(select(TgUser.started_at).where(
        _between(TgUser.started_at, span), _not_staff(TgUser.tg_user_id, staff))))
    blocked = await session.scalar(select(func.count()).select_from(TgUser).where(
        _between(TgUser.blocked_at, span), _not_staff(TgUser.tg_user_id, staff))) or 0
    dialogs = list(await session.scalars(select(SupportEvent.created_at).where(
        _between(SupportEvent.created_at, span), SupportEvent.kind.in_(("opened", "reopened")))))

    visits = await _visits(session, span)
    patients = {v.patient_id for v in visits}
    past = [v for v in visits if v.status in (CAME, MISSED)]

    def no_show(group: list[CcVisit]) -> dict:
        return {"visits": len(group), "missed": sum(1 for v in group if v.status == MISSED)}

    rem = await _reminders(session, span)
    by_visit: dict[str, list[Reminder]] = {}
    for r in rem:
        by_visit.setdefault(r.visit_id, []).append(r)
    answers = Counter(r.response for r in rem if r.response)
    hours = [(r.responded_at - r.created_at).total_seconds() / 3600 for r in rem if r.responded_at]
    marks = [e for e in await _events(session, span, "call.mark") if e.props.get("result") not in (None, "none")]

    surveys = await _surveys(session, span)
    invited = await session.scalar(select(func.count()).select_from(Survey).where(_between(Survey.invited_at, span))) or 0
    invited_done = await session.scalar(select(func.count()).select_from(Survey).where(
        _between(Survey.invited_at, span), Survey.completed_at.is_not(None))) or 0
    doctors: dict[str, list[Survey]] = {}
    for s in surveys:
        doctors.setdefault(s.doctor_name or "—", []).append(s)

    orders = await _orders(session, span)
    items: dict[str, dict] = {}
    for o in orders:
        for it in o.items:
            row = items.setdefault(str(it.get("code", "")), {"label": it.get("title", ""), "qty": 0, "sum": 0})
            row["qty"] += int(it.get("quantity", 0))
            row["sum"] += int(it.get("price_kop", 0)) * int(it.get("quantity", 0)) // 100

    first_event = await session.scalar(select(func.min(Event.at)))
    return {
        "from": span.first.isoformat(), "to": span.last.isoformat(),
        "prevFrom": span.previous().first.isoformat(), "prevTo": span.previous().last.isoformat(),
        "bucket": "week" if span.days >= WEEKLY_FROM else "day",
        "eventsSince": to_local(first_event).date().isoformat() if first_event else None,
        "kpis": {k: {"value": v, "prev": before[k]} for k, v in current.items()},
        "trend": _trend(span, {"newUsers": new_users, "dialogs": dialogs, "bookings": [e.at for e in bookings]},
                        {"activeUsers": [(e.at, e.tg_user_id) for e in taps if e.tg_user_id]}),
        "acquisition": {
            "sources": await _sources(session, span, staff, {e.tg_user_id for e in bookings}),
            "blocked": blocked,
        },
        "bot": {
            "menu": _ranked(Counter(e.props.get("a") for e in taps if e.props.get("btn") == "m" and e.props.get("a") in MENU), MENU),
            "bookingDoctors": _ranked(Counter(e.props.get("doctor") or CONSULT for e in bookings)),
            "bookingVia": dict(Counter(e.props.get("via") or "chat" for e in bookings)),
            "visitPatients": len(patients), "linkedPatients": len(patients & linked),
        },
        "visits": {
            "reminded": sum(1 for rs in by_visit.values() if any(r.status in DELIVERED or r.response for r in rs)),
            "answers": {k: answers.get(k, 0) for k in ("confirm", "reschedule", "cancel", "call_me")},
            "noAnswer": sum(1 for rs in by_visit.values() if all(r.status == "no_response" for r in rs)),
            "responseHours": _median(hours),
            "calls": {"marks": len(marks), "visits": len({e.visit_id for e in marks}),
                      "missed": sum(1 for e in marks if e.props.get("result") == "miss")},
            "noShow": {"withBot": no_show([v for v in past if v.patient_id in linked]),
                       "withoutBot": no_show([v for v in past if v.patient_id not in linked])},
        },
        "cancels": await _cancels(session, span),
        "quality": {
            "invited": invited, "completed": invited_done, "answers": len(surveys),
            "doctors": sorted(({"name": name, "n": len(group),
                                "csat": csat_pct([s.csat for s in group if s.csat is not None]),
                                "nps": nps([s.nps for s in group if s.nps is not None])} for name, group in doctors.items()),
                              key=lambda r: (-r["n"], r["name"])),
        },
        "support": await _support(session, span) | {"slaMinutes": SLA_MINUTES},
        "shop": {
            "orders": len(orders), "revenue": sum(o.total_kop for o in orders) // 100,
            "delivery": dict(Counter(o.delivery for o in orders)), "payment": dict(Counter(o.payment for o in orders)),
            "top": sorted(items.values(), key=lambda r: (-r["qty"], r["label"]))[:10],
        },
        "team": await _team(session, span),
    }

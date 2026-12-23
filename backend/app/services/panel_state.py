"""Стан «Діалогів» для вебпанелі: усі відкриті розмови, останні закриті й короткі картки пацієнтів.

Один знімок на весь екран: панель опитує його раз на кілька секунд, а незмінний стан коштує їй відповідь 304.
"""
from __future__ import annotations

import re
from collections import defaultdict
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc, today_local
from app.db.models import (
    CcPatient,
    CcVisit,
    LinkRequest,
    PatientLink,
    PatientProfileExt,
    PatientTag,
    Reminder,
    Staff,
    SupportDialog,
    SupportEvent,
    SupportMessage,
    SyncRun,
    Tag,
    TgUser,
    TrafficSource,
)
from app.services import calls, cancels, media, runtime, traffic
from app.services.cliniccards import get_cc
from app.services.cliniccards.schemas import ACTIVE_STATUSES, STATUS_LABELS

CLOSED_LIMIT = 60
ITEMS_LIMIT = 60  # останніх повідомлень у розмові
STALE_AFTER = timedelta(minutes=45)  # уночі розклад оновлюється раз на пів години
SENDING_TIMEOUT = timedelta(minutes=2)
EVENTS = ("opened", "reopened", "taken", "handed_over", "closed")
CHANNELS = {"telegram": "Telegram", "call": "Дзвінок", "sms": "SMS"}


def _ms(value: datetime | None) -> int | None:
    return int(value.timestamp() * 1000) if value else None


def _phone(raw: str) -> str:
    """380971234567 → +380 97 123 45 67"""
    m = re.fullmatch(r"(380)(\d{2})(\d{3})(\d{2})(\d{2})", raw)
    return f"+{' '.join(m.groups())}" if m else f"+{raw.lstrip('+')}"


def _date(raw: str | None) -> str | None:
    """1988-05-14 → 14.05.1988; інші формати лишаємо як є."""
    m = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})", raw or "")
    return ".".join(reversed(m.groups())) if m else raw


async def _last_per_dialog(session: AsyncSession, model: Any, ids: list[int], *where) -> dict[int, list[Any]]:
    """Останні ITEMS_LIMIT + 1 рядків кожної розмови, від старих до нових."""
    n = func.row_number().over(partition_by=model.dialog_id, order_by=model.id.desc()).label("n")
    ranked = select(model.id, n).where(model.dialog_id.in_(ids), *where).subquery()
    rows = await session.scalars(select(model).join(ranked, ranked.c.id == model.id)
                                 .where(ranked.c.n <= ITEMS_LIMIT + 1).order_by(model.id))
    out: dict[int, list[Any]] = defaultdict(list)
    for row in rows:
        out[row.dialog_id].append(row)
    return out


def _message(m: SupportMessage, now: datetime) -> dict:
    item: dict[str, Any] = {"id": f"m{m.id}", "dir": "in" if m.direction == "in" else "out", "at": _ms(m.created_at), "text": m.text}
    if m.media_type:
        item["media"] = media.for_panel(m.media_type, m.media_meta)
    if item["dir"] == "out":
        item |= {"staffId": m.staff_id, "delivery": m.delivery_status}
        if m.delivery_status == "failed":
            item["error"] = m.delivery_error or "невідома помилка"
        elif m.delivery_status == "sending" and now - m.created_at > SENDING_TIMEOUT:
            # Сервер перезапустився посеред надсилання. Самі не повторюємо: пацієнт міг отримати відповідь
            item |= {"delivery": "failed", "error": "сервер перезапускався, невідомо, чи дійшло"}
    return item


def _items(messages: list[SupportMessage], events: list[SupportEvent], now: datetime) -> tuple[list[dict], bool]:
    more = len(messages) > ITEMS_LIMIT
    messages = messages[-ITEMS_LIMIT:]
    since = messages[0].created_at if more else None
    items = [_message(m, now) for m in messages]
    items += [{"id": f"e{e.id}", "dir": "event", "kind": e.kind, "at": _ms(e.created_at), "staffId": e.actor_staff_id,
               "toId": e.to_staff_id} for e in events if since is None or e.created_at >= since]
    # Час однаковий до мілісекунди — спершу подія («Нове звернення»), тоді повідомлення
    return sorted(items, key=lambda i: (i["at"], i["dir"] != "event")), more


def _reminder(r: Reminder | None) -> str | None:
    if r is None or r.status == "sending":
        return None
    return r.response or r.status


async def _patients(session: AsyncSession, tg_ids: list[int]) -> dict[int, dict]:
    """Короткі картки за Telegram ID: особа, найближчий візит, відповідь на нагадування, теги."""
    users = {u.tg_user_id: u for u in await session.scalars(select(TgUser).where(TgUser.tg_user_id.in_(tg_ids)))}
    links: dict[int, list[tuple[PatientLink, CcPatient]]] = defaultdict(list)
    for link, patient in (await session.execute(
            select(PatientLink, CcPatient).join(CcPatient, CcPatient.patient_id == PatientLink.patient_id)
            .where(PatientLink.tg_user_id.in_(tg_ids), PatientLink.status == "confirmed").order_by(PatientLink.id))).tuples():
        links[link.tg_user_id].append((link, patient))
    pids = {p.patient_id for rows in links.values() for _, p in rows}

    visits: dict[str, CcVisit] = {}
    for v in await session.scalars(select(CcVisit).where(
            CcVisit.patient_id.in_(pids), CcVisit.start_at >= now_utc() - timedelta(hours=2), CcVisit.missing_since.is_(None),
            CcVisit.status.in_(ACTIVE_STATUSES)).order_by(CcVisit.start_at)):
        visits.setdefault(v.patient_id, v)
    reminders = {(r.visit_id, r.tg_user_id): r for r in await session.scalars(select(Reminder).where(
        Reminder.visit_id.in_([v.visit_id for v in visits.values()]), Reminder.tg_user_id.in_(tg_ids)).order_by(Reminder.id))}
    prefs = {p.patient_id: p for p in await session.scalars(select(PatientProfileExt).where(PatientProfileExt.patient_id.in_(pids)))}
    tags: dict[str, list[str]] = defaultdict(list)
    for pid, name in (await session.execute(select(PatientTag.patient_id, Tag.name).join(Tag, Tag.id == PatientTag.tag_id)
                                            .where(PatientTag.patient_id.in_(pids), Tag.active.is_(True)).order_by(Tag.name))).tuples():
        tags[pid].append(name)

    out = {}
    for tg_id in tg_ids:
        user, rows = users.get(tg_id), links[tg_id]
        me = next((p for link, p in rows if link.relation == "self"), None)
        others = [p for _, p in rows if p is not me]
        own = me or (others[0] if others else None)  # чиї зручний зв'язок і теги показуємо
        phones = [x for x in dict.fromkeys((me.phone, me.phone2)) if x] if me else []
        if not phones and user and user.phone_verified:
            phones = [user.phone_verified]
        visit = min((visits[p.patient_id] for _, p in rows if p.patient_id in visits), key=lambda v: v.start_at, default=None)
        pref = prefs.get(own.patient_id) if own else None
        out[tg_id] = {
            "name": me.full_name if me else user.display_name if user else f"ID {tg_id}",
            "username": f"@{user.username}" if user and user.username else None,
            "phones": [_phone(x) for x in phones],
            "card": (me.code or me.patient_id) if me else None, "birthday": _date(me.birthday) if me else None,
            "linked": bool(rows), "blocked": bool(user and user.blocked_at),
            "alsoWritesFor": ", ".join(p.full_name for p in others) or None,
            "visit": {
                "at": _ms(visit.start_at), "doctor": visit.doctor_name, "status": STATUS_LABELS.get(visit.status, visit.status),
                "who": next((p.full_name for p in others if p.patient_id == visit.patient_id), None)} if visit else None,
            "reminder": _reminder(reminders.get((visit.visit_id, tg_id))) if visit else None,
            "preferred": ", ".join(x for x in (CHANNELS.get(pref.preferred_channel or ""), pref.preferred_time) if x) if pref else "",
            "tags": tags[own.patient_id] if own else [],
            "sourceId": user.source_id if user else None,
            "patientId": own.patient_id if own else None,  # картка в «Пацієнтах»
        }
    return out


async def _cards_updated(session: AsyncSession) -> datetime | None:
    return await session.scalar(select(SyncRun.finished_at).where(
        SyncRun.kind.in_(("visits", "ahead", "horizon")), SyncRun.mode == get_cc().mode, SyncRun.ok.is_(True))
        .order_by(SyncRun.id.desc()).limit(1))


async def snapshot(session: AsyncSession, me_id: int) -> dict:
    now = now_utc()
    has_messages = select(SupportMessage.id).where(SupportMessage.dialog_id == SupportDialog.id).exists()
    open_ = list(await session.scalars(select(SupportDialog).where(SupportDialog.status != "closed", has_messages)))
    closed = list(await session.scalars(select(SupportDialog).where(SupportDialog.status == "closed", has_messages)
                                        .order_by(SupportDialog.closed_at.desc()).limit(CLOSED_LIMIT + 1)))
    dialogs = open_ + closed[:CLOSED_LIMIT]
    ids = [d.id for d in dialogs]
    messages = await _last_per_dialog(session, SupportMessage, ids)
    events = await _last_per_dialog(session, SupportEvent, ids, SupportEvent.kind.in_(EVENTS))
    patients = await _patients(session, [d.tg_user_id for d in dialogs])
    labels = {s.id: s.label for s in await session.scalars(select(TrafficSource))}
    staff = list(await session.scalars(select(Staff).order_by(Staff.id)))
    me = next(s for s in staff if s.id == me_id)
    updated = await _cards_updated(session)

    rows = []
    for d in sorted(dialogs, key=lambda d: d.id):
        items, more = _items(messages[d.id], events[d.id], now)
        patient = patients[d.tg_user_id]
        source_id = patient.pop("sourceId")
        rows.append({"id": d.id, "status": d.status, "assigneeId": d.assignee_staff_id, "awaitingReply": d.awaiting_reply,
                     "sourceId": source_id, "source": labels.get(source_id), "patient": patient, "items": items, "more": more,
                     "lastIn": max((m.id for m in messages[d.id] if m.direction == "in"), default=None)})
    return {
        "meId": me.id, "role": me.role,
        "testMode": runtime.flag("patient_send_restricted"),
        "cardsUpdatedAt": _ms(updated), "staleCards": bool(updated and now - updated > STALE_AFTER),
        "staff": [{"id": s.id, "name": s.signature, "role": s.role, "active": s.active, "duty": s.is_duty,
                   "canEditTexts": s.is_head or s.can_edit_texts} for s in staff],
        "sources": [{"id": s.id, "label": s.label} for s in await traffic.manual_choices(session)],
        "callsLeft": await calls.left_count(session, today_local() + timedelta(days=1)),
        "cancelsLeft": await cancels.left_count(session),
        # Лічильник «Пацієнти» в меню: запити на прив'язку чекають працівника
        "linkRequests": await session.scalar(select(func.count()).select_from(LinkRequest).where(LinkRequest.status == "open")) or 0,
        "closedMore": len(closed) > CLOSED_LIMIT,
        "dialogs": rows,
    }

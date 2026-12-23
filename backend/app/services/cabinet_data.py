"""Що бачить пацієнт у кабінеті: картки, візити, клініка, повідомлення.

Текст і назва візиту (`cc_visits.title`) сюди не потрапляють: адміністратори пишуть там службові примітки.
Номерів карток ClinicCards, імен працівників і Telegram ID у відповідях теж немає.
"""
from __future__ import annotations

import re
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_local, now_utc, to_local
from app.db.models import CcVisit, PastVisit, SupportDialog, SupportMessage, SyncRun, TgUser, VisitRequest
from app.services import booking, cabinet, catalog, linking, media, visit_answers
from app.services.cabinet import Card
from app.services.cc_status import CONFIRM_FROM
from app.services.cliniccards.schemas import ACTIVE_STATUSES

STATUS = {"PLANNED": "planned", "IS_LATE": "planned", "CONFIRMED": "confirmed", "NOT_CONFIRMED": "waiting", "BOOKING": "pre",
          "IN_CLINIC": "now", "IN_CHAIR": "now", "VISITED": "done", "MOVED": "moved", "CANCELLED": "cancelled", "DID_NOT_COME": "missed"}
OVER = {"done", "missed"}  # візит уже відбувся чи не відбувся, хоч його час може ще тривати
STALE_AFTER = timedelta(minutes=45)  # уночі розклад оновлюється раз на пів години
PAST_PAGE = 20
MESSAGES_PAGE = 40
NEW_FOR = timedelta(days=3)  # людина ще не відкривала повідомлень у кабінеті: давні відповіді не «нові», їх прочитали в Telegram


def ms(value: datetime | None) -> int | None:
    return int(value.timestamp() * 1000) if value else None


def phone_text(raw: str | None) -> str | None:
    """380971234567 → +380 97 123 45 67"""
    if not raw:
        return None
    m = re.fullmatch(r"(380)(\d{2})(\d{3})(\d{2})(\d{2})", raw)
    return f"+{' '.join(m.groups())}" if m else f"+{raw.lstrip('+')}"


def _specialty(doctor: str) -> str | None:
    found = next((d.specialty for d in catalog.doctors() if d.name == doctor), None)
    return found[:1].lower() + found[1:] if found else None


def card_json(c: Card) -> dict[str, Any]:
    p = c.patient
    born = cabinet.birth_date(p.birthday) if p else None
    out: dict[str, Any] = {
        "id": c.id, "name": f"{p.firstname} {p.lastname}".strip() if p else "Картка", "first": p.firstname if p else "",
        "initials": "".join(x[:1] for x in (p.firstname, p.lastname)).upper() if p else "",
        "child": c.child, "age": cabinet.age(p.birthday) if p and c.child else None, "closed": c.closed}
    if c.closed or p is None:
        return out
    return out | {"code": p.code, "phone": phone_text(p.phone), "birthday": born.strftime("%d.%m.%Y") if born else None,
                  "history": c.link.history_at is not None}


def is_ahead(status: str, start: datetime, end: datetime, now: datetime) -> bool:
    """Скасований чи перенесений візит лишається серед майбутніх, доки не настане його час: інакше він просто зник би."""
    return STATUS.get(status, "ask") not in OVER and (start if status in ("MOVED", "CANCELLED") else end) > now


def _visit(v: CcVisit | PastVisit, card: Card) -> dict[str, Any]:
    return {"id": v.visit_id, "card": card.id, "start": ms(v.start_at), "end": ms(v.end_at), "doctor": v.doctor_name or None,
            "specialty": _specialty(v.doctor_name), "status": STATUS.get(v.status, "ask")}


async def visits_json(session: AsyncSession, rows: list[CcVisit], cards: list[Card], tg_user_id: int) -> list[dict[str, Any]]:
    now, by_patient = now_utc(), {c.patient_id: c for c in cards}
    answers = await visit_answers.answers(session, rows, tg_user_id)
    tasks = [a.task_id for a in answers.values() if a.task_id]
    wishes = {r.task_id: r for r in await session.scalars(select(VisitRequest).where(
        VisitRequest.task_id.in_(tasks), VisitRequest.tg_user_id == tg_user_id).order_by(VisitRequest.id))}
    out = []
    for v in rows:
        item = _visit(v, by_patient[v.patient_id])
        answer = answers.get(v.visit_id)
        future = v.missing_since is None and v.status in ACTIVE_STATUSES and v.start_at > now
        if answer and answer.kind == "confirm" and v.status in CONFIRM_FROM:
            item["status"] = "confirmed"  # у ClinicCards статус міг ще не змінитися
        asked = answer is not None and answer.kind != "confirm"
        opens = visit_answers.confirm_from(v)
        item |= {"seen": v.fingerprint, "canAsk": future and (not asked or answer.editable), "confirmFrom": ms(opens),
                 "canConfirm": future and answer is None and v.status in CONFIRM_FROM and opens <= now}
        if asked:
            wish = wishes.get(answer.task_id)
            item["asked"] = {"action": answer.kind} | ({"reason": wish.reason, "days": wish.days, "part": wish.part,
                                                         "comment": wish.comment} if wish else {})
        out.append(item)
    return out


async def upcoming(session: AsyncSession, cards: list[Card], tg_user_id: int) -> list[dict[str, Any]]:
    now = now_utc()
    rows = await session.scalars(select(CcVisit).where(
        CcVisit.patient_id.in_([c.patient_id for c in cards]), CcVisit.end_at > now, CcVisit.missing_since.is_(None))
        .order_by(CcVisit.start_at, CcVisit.visit_id).limit(60))
    return await visits_json(session, [v for v in rows if is_ahead(v.status, v.start_at, v.end_at, now)], cards, tg_user_id)


async def past(session: AsyncSession, card: Card, before: datetime | None) -> dict[str, Any]:
    """Минулі візити картки, від останнього: з дзеркала розкладу й дібрані давніші (services/cabinet_history.py)."""
    now, found = now_utc(), {}
    for model, extra in ((PastVisit, ()), (CcVisit, (CcVisit.missing_since.is_(None),))):  # дзеркало свіжіше, тому друге
        rows = await session.scalars(select(model).where(model.patient_id == card.patient_id, model.start_at < (before or now), *extra)
                                     .order_by(model.start_at.desc()).limit(PAST_PAGE + 5))
        found |= {v.visit_id: v for v in rows if not is_ahead(v.status, v.start_at, v.end_at, now)}
    rows = sorted(found.values(), key=lambda v: (v.start_at, v.visit_id), reverse=True)
    return {"visits": [_visit(v, card) for v in rows[:PAST_PAGE]], "more": len(rows) > PAST_PAGE, "history": card.link.history_at is not None}


async def own_visit(session: AsyncSession, tg_user_id: int, visit_id: str) -> tuple[CcVisit, Card] | None:
    """Візит, до якого людина має доступ. Чужий і невідомий не відрізняються: обидва None."""
    visit = await session.get(CcVisit, visit_id)
    if visit is None:
        return None
    card = next((c for c in await cabinet.cards(session, tg_user_id) if c.patient_id == visit.patient_id and not c.closed), None)
    return (visit, card) if card else None


# ---------------------------------------------------------------- клініка
def clinic_json() -> dict[str, Any]:
    c, now = catalog.clinic(), now_local()
    hours = c["hours"].get(now.weekday())
    is_open = catalog.is_open(now)
    return {"name": c["name"], "phone": c["phone"], "address": f"{c['city']}, {re.sub(r' *[(].*', '', c['address'])}", "route": c["route_url"],
            "hours": c["hours_text"].replace(" – ", "–").split("\n"), "open": is_open,
            "today": f"Працюємо сьогодні до {hours[1]}" if is_open else f"Зараз зачинено. Відкриємо {catalog.next_open_text(now)}",
            "nextOpen": catalog.next_open_text(now)}


# ---------------------------------------------------------------- повідомлення
_MARKS = re.compile(r"^[🗓📞💬]\s*|(?<=: )[📞💬]\s*", re.MULTILINE)


def _shown(m: SupportMessage) -> str:
    """Запити з кнопок бот складає сам, зі значками для працівників; у кабінеті значків немає."""
    return m.text if m.direction == "out" or m.tg_message_id else _MARKS.sub("", m.text)


def message_json(m: SupportMessage) -> dict[str, Any]:
    out: dict[str, Any] = {"id": m.id, "mine": m.direction == "in", "at": ms(m.created_at), "text": _shown(m)}
    if m.media_type:
        out["media"] = media.for_panel(m.media_type, m.media_meta)
    return out


def visible(dialog_id: int):
    """Пацієнт бачить свої повідомлення й лише доставлені відповіді: недоставлених і відкликаних немає і в Telegram."""
    return (SupportMessage.dialog_id == dialog_id, SupportMessage.direction.in_(("in", "out")), SupportMessage.delivery_status == "ok")


async def dialog_of(session: AsyncSession, tg_user_id: int) -> SupportDialog | None:
    return await session.scalar(select(SupportDialog).where(SupportDialog.tg_user_id == tg_user_id))


async def messages(session: AsyncSession, tg_user_id: int, before: int | None) -> dict[str, Any]:
    dialog, rows = await dialog_of(session, tg_user_id), []
    if dialog:
        where = (*visible(dialog.id), SupportMessage.id < before) if before else visible(dialog.id)
        rows = list(await session.scalars(select(SupportMessage).where(*where).order_by(SupportMessage.id.desc()).limit(MESSAGES_PAGE + 1)))
    clinic = clinic_json()
    return {"items": [message_json(m) for m in reversed(rows[:MESSAGES_PAGE])], "more": len(rows) > MESSAGES_PAGE,
            "open": clinic["open"], "nextOpen": clinic["nextOpen"]}


async def unread(session: AsyncSession, tg_user_id: int) -> dict[str, Any]:
    """Нові відповіді відділу турботи: після останнього повідомлення самого пацієнта і після побаченого в кабінеті."""
    dialog = await dialog_of(session, tg_user_id)
    if dialog is None:
        return {"unread": 0, "replyAt": None}
    own = await session.scalar(select(func.max(SupportMessage.id)).where(
        SupportMessage.dialog_id == dialog.id, SupportMessage.direction == "in")) or 0
    where = [*visible(dialog.id), SupportMessage.direction == "out", SupportMessage.id > max(own, dialog.cabinet_seen_id or 0)]
    if dialog.cabinet_seen_id is None:
        where.append(SupportMessage.created_at >= now_utc() - NEW_FOR)
    count, last = (await session.execute(select(func.count(), func.max(SupportMessage.created_at)).where(*where))).one()
    return {"unread": count, "replyAt": ms(last)}


async def mark_seen(session: AsyncSession, tg_user_id: int, message_id: int) -> None:
    dialog = await dialog_of(session, tg_user_id)
    if dialog is None:
        return
    top = await session.scalar(select(func.max(SupportMessage.id)).where(*visible(dialog.id), SupportMessage.id <= message_id)) or 0
    if top > (dialog.cabinet_seen_id or 0):
        dialog.cabinet_seen_id = top


# ---------------------------------------------------------------- усе разом
async def updated_at(session: AsyncSession) -> datetime | None:
    return await session.scalar(select(func.max(SyncRun.finished_at)).where(
        SyncRun.ok.is_(True), SyncRun.kind.in_(("visits", "ahead", "horizon"))))


async def overview(session: AsyncSession, tg_user_id: int) -> dict[str, Any]:
    """Усе, що потрібно головній, майбутнім візитам і меню: одна відповідь на весь кабінет."""
    cards = await cabinet.cards(session, tg_user_id)
    user = await session.get(TgUser, tg_user_id)
    synced = await updated_at(session)
    return {
        "cards": [card_json(c) for c in cards],
        "visits": await upcoming(session, [c for c in cards if not c.closed], tg_user_id),
        "linkPending": not cards and await linking.open_request(session, tg_user_id) is not None,
        "phoneKnown": bool(user and user.phone_verified),
        "callPhone": phone_text(await booking.known_phone(session, user)) if user else None,
        "updatedAt": ms(synced), "stale": synced is None or now_utc() - synced > STALE_AFTER,
        "clinic": clinic_json(), **await unread(session, tg_user_id)}


# ---------------------------------------------------------------- файл календаря
def ics(visit: CcVisit, uid: str) -> str:
    """Без лікаря й імені: календарем часто діляться з родиною та колегами."""
    def esc(text: str) -> str:
        return re.sub(r"([\\;,])", r"\\\1", text).replace("\n", "\\n")

    def at(value: datetime) -> str:
        return to_local(value).astimezone(now_utc().tzinfo).strftime("%Y%m%dT%H%M%SZ")

    c = clinic_json()
    return "\r\n".join(["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Bright Dentistry//Cabinet//UK", "METHOD:PUBLISH", "BEGIN:VEVENT",
                        f"UID:{uid}@bright-dentistry.com", f"DTSTAMP:{at(now_utc())}", f"DTSTART:{at(visit.start_at)}",
                        f"DTEND:{at(visit.end_at)}", "SUMMARY:Візит у Bright", f"LOCATION:{esc(c['address'])}",
                        "END:VEVENT", "END:VCALENDAR", ""])

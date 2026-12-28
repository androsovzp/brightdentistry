"""Розділ «Пацієнти» вебпанелі: пошук, картка, запити на прив'язку.

Правила ті самі, що в боті (tg/routers/admin/patients.py): той самий пошук по дзеркалу ClinicCards, ті самі нотатки,
теги, зручний зв'язок і запрошення, ті самі повідомлення пацієнтові після прив'язки чи відмови.
"""
from __future__ import annotations

from collections import defaultdict
from typing import Any

from aiogram import Bot
from sqlalchemy import and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc
from app.db.models import (
    CcPatient,
    CcVisit,
    LinkRequest,
    PatientLink,
    PatientNote,
    PatientProfileExt,
    PatientTag,
    Reminder,
    Staff,
    SupportDialog,
    Survey,
    Tag,
    TgUser,
)
from app.services import app_settings, consents, linking, panel_cabinet, patients, plans, surveys, visits
from app.services.cliniccards.schemas import STATUS_LABELS
from app.services.notify import pilot_blocked, send_to_patient
from app.services.panel_state import _ms, _phone
from app.services.support import esc
from app.tg import texts

PAGE = 25
NOTE_MAX = 1000  # як у боті
TAG_MAX = 48
TIME_MAX = 64
CHANNELS = ("telegram", "call", "sms")


class Refused(Exception):
    """Дію не виконано: причина — для панелі (detail). message — готове пояснення, коли коду замало (відповідь Telegram)."""

    def __init__(self, code: str, message: str | None = None) -> None:
        super().__init__(code)
        self.detail = {"code": code, "message": message} if message else code


def _phones(*raw: str | None) -> list[str]:
    return [_phone(x) for x in dict.fromkeys(raw) if x]


def _date(raw: str | None) -> str | None:
    """ClinicCards дає дату як 1990-05-17 — панель показує її сама."""
    return raw or None


# ---------------------------------------------------------------- пошук
async def _flags(session: AsyncSession, pids: list[str]) -> dict[str, dict]:
    """Ознаки для рядків списку одним запитом: є Telegram, картку прив'язано, можна написати."""
    out = {pid: {"telegram": False, "linked": False, "canWrite": False} for pid in pids}
    rows = await session.execute(
        select(PatientLink.patient_id, TgUser.blocked_at)
        .join(TgUser, TgUser.tg_user_id == PatientLink.tg_user_id, isouter=True)
        .where(PatientLink.patient_id.in_(pids), PatientLink.status == "confirmed"))
    for pid, blocked in rows.tuples():
        f = out[pid]
        f["telegram"] = f["linked"] = True
        f["canWrite"] = f["canWrite"] or blocked is None
    return out


async def search(session: AsyncSession, q: str, tag_id: int | None, page: int) -> dict[str, Any]:
    conds = [CcPatient.missing_since.is_(None)]
    conds += [CcPatient.search_text.contains(t) for t in patients._terms(q)]
    if tag_id:
        conds.append(CcPatient.patient_id.in_(select(PatientTag.patient_id).where(PatientTag.tag_id == tag_id)))
    where = and_(*conds)
    total = await session.scalar(select(func.count()).select_from(CcPatient).where(where)) or 0
    found = list(await session.scalars(select(CcPatient).where(where).order_by(CcPatient.lastname, CcPatient.firstname)
                                       .offset(page * PAGE).limit(PAGE)))
    flags = await _flags(session, [p.patient_id for p in found])
    tags = await _tags_of(session, [p.patient_id for p in found])
    rows = [{"id": p.patient_id, "name": p.full_name, "code": p.code, "phones": _phones(p.phone, p.phone2),
             "birthday": _date(p.birthday), "tags": tags[p.patient_id], **flags[p.patient_id]} for p in found]
    # Люди з Telegram без картки — лише під час пошуку й на першій сторінці, як у боті
    tg_only = await patients.search_tg_users(session, q) if q.strip() and page == 0 and not tag_id else []
    return {
        "q": q, "tag": tag_id, "page": page, "pageSize": PAGE, "total": total, "rows": rows,
        "tgOnly": [{"id": f"t{u.tg_user_id}", "name": u.display_name, "username": f"@{u.username}" if u.username else None,
                    "phone": _phone(u.phone_verified) if u.phone_verified else None, "canWrite": u.blocked_at is None}
                   for u in tg_only],
    }


async def all_tags(session: AsyncSession) -> list[dict]:
    return [{"id": t.id, "name": t.name} for t in await session.scalars(select(Tag).where(Tag.active.is_(True)).order_by(Tag.name))]


async def _tags_of(session: AsyncSession, pids: list[str]) -> dict[str, list[dict]]:
    out: dict[str, list[dict]] = defaultdict(list)
    for pid, tid, name in (await session.execute(
            select(PatientTag.patient_id, Tag.id, Tag.name).join(Tag, Tag.id == PatientTag.tag_id)
            .where(PatientTag.patient_id.in_(pids), Tag.active.is_(True)).order_by(Tag.name))).tuples():
        out[pid].append({"id": tid, "name": name})
    return out


# ---------------------------------------------------------------- картка
async def _dialogs(session: AsyncSession, tg_ids: list[int]) -> dict[int, int]:
    return dict((await session.execute(select(SupportDialog.tg_user_id, SupportDialog.id)
                                       .where(SupportDialog.tg_user_id.in_(tg_ids)))).tuples().all())


async def card(session: AsyncSession, pid: str, me: Staff) -> dict[str, Any]:
    if pid.startswith("t"):
        return await _tg_card(session, pid)
    p = await session.get(CcPatient, pid)
    if p is None:
        raise Refused("patient")
    links = (await session.execute(
        select(PatientLink, TgUser).join(TgUser, TgUser.tg_user_id == PatientLink.tg_user_id, isouter=True)
        .where(PatientLink.patient_id == pid, PatientLink.status == "confirmed").order_by(PatientLink.id))).tuples().all()
    dialogs = await _dialogs(session, [link.tg_user_id for link, _ in links])
    seen = await panel_cabinet.access(session, p, [link for link, _ in links])
    chats = [{"name": u.display_name if u else "Без імені",
              "username": f"@{u.username}" if u and u.username else None, "relation": link.relation,
              "blocked": bool(u and u.blocked_at), "dialogId": dialogs.get(link.tg_user_id), "cabinet": seen.get(link.id)} for link, u in links]
    service = marketing = False
    for link, _ in links:
        service = service or await consents.has(session, link.tg_user_id, "service")
        marketing = marketing or await consents.has(session, link.tg_user_id, "marketing")
    pref = await session.get(PatientProfileExt, pid)
    return {
        "id": pid, "kind": "card", "name": p.full_name, "code": p.code, "phones": _phones(p.phone, p.phone2),
        "birthday": _date(p.birthday), "missing": p.missing_since is not None,
        "telegram": bool(chats), "linked": bool(chats), "canWrite": any(not c["blocked"] for c in chats),
        "chats": chats, "consents": {"service": service, "marketing": marketing},
        "tags": (await _tags_of(session, [pid]))[pid],
        "preferred": {"channel": pref.preferred_channel if pref else None, "time": pref.preferred_time if pref else None},
        "notes": await _notes(session, pid, me),
        "visits": await _visits(session, pid),
        "plans": await plans.for_panel(session, pid) if plans.enabled() else None,
        **await _reach(session, [link.tg_user_id for link, _ in links], linked=bool(links)),
    }


async def _tg_card(session: AsyncSession, pid: str) -> dict[str, Any]:
    tg_id = int(pid[1:]) if pid[1:].isdigit() else 0
    u = await session.get(TgUser, tg_id)
    if u is None:
        raise Refused("patient")
    dialog = (await _dialogs(session, [tg_id])).get(tg_id)
    return {
        "id": pid, "kind": "tg", "name": u.display_name, "username": f"@{u.username}" if u.username else None,
        "phones": _phones(u.phone_verified), "telegram": True, "linked": False, "canWrite": u.blocked_at is None,
        "chats": [{"name": u.display_name, "username": f"@{u.username}" if u.username else None,
                   "relation": None, "blocked": u.blocked_at is not None, "dialogId": dialog}],
        "openRequest": (req.id if (req := await linking.open_request(session, tg_id)) else None),
        **await _reach(session, [tg_id], linked=False),
    }


async def _reach(session: AsyncSession, tg_ids: list[int], linked: bool) -> dict[str, Any]:
    """Чому не прийде автоматичне нагадування і чи людина в тесті."""
    r = await app_settings.reach(session, tg_ids, linked)
    return {"reminders": r.reasons, "tester": r.tester}


async def _notes(session: AsyncSession, pid: str, me: Staff) -> list[dict]:
    rows = (await session.execute(
        select(PatientNote, Staff).join(Staff, Staff.tg_user_id == PatientNote.author_tg_id, isouter=True)
        .where(PatientNote.patient_id == pid, PatientNote.deleted_at.is_(None)).order_by(PatientNote.id.desc()).limit(50))).tuples()
    return [{"id": n.id, "text": n.text, "at": _ms(n.created_at), "author": s.signature if s else None,
             "mine": n.author_tg_id == me.tg_user_id} for n, s in rows]


async def _visits(session: AsyncSession, pid: str) -> list[dict]:
    ahead, past = await visits.for_patient(session, pid)
    items = ahead + past
    answers: dict[str, Reminder] = {}
    for r in await session.scalars(select(Reminder).where(Reminder.visit_id.in_([v.visit_id for v in items])).order_by(Reminder.id)):
        answers[r.visit_id] = r  # останнє нагадування візиту
    asked = {s.visit_id: s for s in await session.scalars(select(Survey).where(Survey.visit_id.in_([v.visit_id for v in items])))}
    out = []
    for v in items:
        r = answers.get(v.visit_id)
        out.append({"id": v.visit_id, "at": _ms(v.start_at), "ahead": v in ahead, "doctor": v.doctor_name, "status": v.status,
                    "statusLabel": STATUS_LABELS.get(v.status, v.status), "missing": v.missing_since is not None,
                    "reminder": (r.response or r.status) if r and r.status != "sending" else None,
                    "survey": _survey_state(asked.get(v.visit_id))})
    return out


def _survey_state(s: Survey | None) -> str | None:
    if s is None:
        return None
    return "done" if s.completed_at else "sent" if s.invited_at else "failed"


async def send_survey(session: AsyncSession, bot: Bot | None, pid: str, visit_id: str) -> None:
    """Анкета вручну: для завершеного візиту, на який її ще не надсилали. Те саме, що «⭐ Надіслати анкету» в боті."""
    v = await session.get(CcVisit, visit_id)
    if v is None or v.patient_id != pid or v.missing_since is not None:
        raise Refused("visit")
    if v.status != "VISITED":
        raise Refused("unfinished")
    if bot is None:  # BOT_RUN_MODE=off
        raise Refused("telegram")
    tg_id = await surveys.recipient(session, pid)
    if tg_id is None:
        raise Refused("not_linked")
    if pilot_blocked(tg_id):
        raise Refused("pilot")
    survey, error = await surveys.invite(session, bot, v)
    if error:
        raise Refused("asked") if survey is None else Refused("survey", error)


async def _patient(session: AsyncSession, pid: str) -> CcPatient:
    p = await session.get(CcPatient, pid)
    if p is None:
        raise Refused("patient")
    return p


async def add_note(session: AsyncSession, pid: str, text: str, me: Staff) -> int:
    await _patient(session, pid)
    note = PatientNote(patient_id=pid, author_tg_id=me.tg_user_id, text=text[:NOTE_MAX])
    session.add(note)
    await session.flush()
    return note.id


async def delete_note(session: AsyncSession, pid: str, note_id: int, me: Staff) -> None:
    note = await session.get(PatientNote, note_id, with_for_update=True)
    if note is None or note.patient_id != pid:
        raise Refused("note")
    if note.deleted_at is None:  # повторне натискання нічого не змінює
        note.deleted_at, note.deleted_by = now_utc(), me.tg_user_id


async def set_tag(session: AsyncSession, pid: str, me: Staff, *, tag_id: int | None, name: str | None, on: bool) -> None:
    await _patient(session, pid)
    if name is not None:
        if not me.is_head:
            raise Refused("head")
        # Порівнюємо в Python: lower() SQLite не знає кирилиці. Тегів — десятки
        tag = next((t for t in await session.scalars(select(Tag)) if t.name.casefold() == name.casefold()), None)
        if tag is None:
            tag = Tag(name=name[:TAG_MAX], created_by=me.tg_user_id)
            session.add(tag)
            await session.flush()
        tag.active = True
    else:
        tag = await session.get(Tag, tag_id)
        if tag is None or not tag.active:
            raise Refused("tag")
    existing = await session.get(PatientTag, (pid, tag.id))
    if on and existing is None:
        session.add(PatientTag(patient_id=pid, tag_id=tag.id, assigned_by=me.tg_user_id))
    elif not on and existing is not None:
        await session.delete(existing)
    await session.flush()


async def set_contact(session: AsyncSession, pid: str, me: Staff, *, channel: str | None, time: str | None) -> None:
    await _patient(session, pid)
    row = await session.get(PatientProfileExt, pid)
    if row is None:
        row = PatientProfileExt(patient_id=pid)
        session.add(row)
    row.preferred_channel, row.preferred_time = channel, (time or None)
    row.updated_by, row.updated_at = me.tg_user_id, now_utc()
    await session.flush()


async def invite(session: AsyncSession, pid: str, me: Staff) -> str:
    """Сирий токен одноразового посилання. Зберігається лише його хеш."""
    await _patient(session, pid)
    return await linking.create_invite(session, pid, me.tg_user_id)


# ---------------------------------------------------------------- запити на прив'язку
async def requests(session: AsyncSession) -> list[dict]:
    out = []
    for req in await linking.list_open_requests(session):
        out.append(await _request(session, req))
    return out


async def _request(session: AsyncSession, req: LinkRequest) -> dict:
    u = await session.get(TgUser, req.tg_user_id)
    cands = await linking.candidates(session, req)
    linked = set(await session.scalars(select(PatientLink.patient_id).where(
        PatientLink.tg_user_id == req.tg_user_id, PatientLink.status == "confirmed")))
    order = [str(c) for c in req.candidates]
    cands.sort(key=lambda c: order.index(c.patient_id) if c.patient_id in order else len(order))
    return {
        "id": req.id, "name": u.display_name if u else "Без імені",
        "username": f"@{u.username}" if u and u.username else None, "phone": _phone(req.phone),
        "createdAt": _ms(req.created_at), "dialogId": (await _dialogs(session, [req.tg_user_id])).get(req.tg_user_id),
        "candidates": [{"id": c.patient_id, "name": c.full_name, "code": c.code, "birthday": _date(c.birthday),
                        "phones": _phones(c.phone, c.phone2), "missing": c.missing_since is not None,
                        "linked": c.patient_id in linked} for c in cands],
    }



async def confirm(session: AsyncSession, bot: Bot | None, request_id: int, pid: str, relation: str, me: Staff) -> bool:
    """Підтверджує картку із запиту. Повертає True, якщо запит закрито (картка була одна)."""
    req = await linking.lock_request(session, request_id)
    if req is None:
        raise Refused("request")
    if req.status != "open":
        raise Refused("closed")
    if pid not in [str(c) for c in req.candidates]:
        raise Refused("patient")
    if not await linking.is_linked(session, pid, req.tg_user_id):  # подвійне натискання: пацієнта вже сповіщено
        await linking.confirm_link(session, pid, req.tg_user_id, relation=relation, source="phone",
                                   staff_tg_id=me.tg_user_id, request_id=req.id)
        p = await session.get(CcPatient, pid)
        if bot is not None:
            await send_to_patient(bot, session, req.tg_user_id, texts.LINK_CONFIRMED.format(name=esc(p.short_name if p else "картка")))
    if len(req.candidates) <= 1:
        req.status, req.handled_by, req.handled_at = "done", me.tg_user_id, now_utc()
        return True
    return False


async def close(session: AsyncSession, bot: Bot | None, request_id: int, result: str, me: Staff) -> None:
    req = await linking.lock_request(session, request_id)
    if req is None:
        raise Refused("request")
    if req.status != "open":
        raise Refused("closed")
    if result == "rejected" and await linking.linked_by_request(session, req.id):
        raise Refused("linked")
    req.status, req.handled_by, req.handled_at = result, me.tg_user_id, now_utc()
    if result == "rejected" and bot is not None:
        await send_to_patient(bot, session, req.tg_user_id, texts.LINK_REJECTED)

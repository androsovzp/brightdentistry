"""Вигадані розмови для локальної панелі й родина для кабінету, без бота (викликає app.dev_login)."""
from __future__ import annotations

from datetime import datetime, timedelta

from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_local, now_utc
from app.db.models import (
    CcPatient,
    CcVisit,
    PatientLink,
    PatientProfileExt,
    Reminder,
    Staff,
    SupportDialog,
    SupportEvent,
    SupportMessage,
    SyncRun,
    TgUser,
)
from app.services import patients, visits
from app.services.cliniccards import get_cc
from app.services.cliniccards.demo import DEMO_PATIENT_ID


def _ago(minutes: int) -> datetime:
    return now_utc() - timedelta(minutes=minutes)


async def _person(session: AsyncSession, n: int, first: str, last: str, *, card: bool = True, blocked: bool = False) -> int:
    tg_id = 900_000 + n
    session.add(TgUser(tg_user_id=tg_id, first_name=first, last_name=last, username=f"test_user_{n}",
                       blocked_at=_ago(5) if blocked else None))
    if card:
        session.add(CcPatient(patient_id=f"dev-{n}", firstname=first, lastname=last, phone=f"38000000000{n}", code=str(10200 + n),
                              birthday="1988-05-14"))
        session.add(PatientLink(patient_id=f"dev-{n}", tg_user_id=tg_id, status="confirmed", source="manual"))
    await session.flush()
    return tg_id


async def _dialog(session: AsyncSession, tg_id: int, messages: list[tuple], *, owner: Staff | None = None, closed: bool = False) -> None:
    """messages: (скільки хвилин тому, in | out, текст[, вид вкладення]) — від старих до нових."""
    first, last = messages[0][0], messages[-1]
    owner_id = owner.id if owner else None
    d = SupportDialog(
        tg_user_id=tg_id, status="closed" if closed else "in_work" if owner else "new", assignee_staff_id=owner_id,
        awaiting_reply=not closed and last[1] == "in", topic=messages[0][2][:60], episode_opened_at=_ago(first), created_at=_ago(first),
        last_in_at=_ago(min(m[0] for m in messages if m[1] == "in")), closed_at=_ago(last[0] - 1) if closed else None)
    session.add(d)
    await session.flush()
    session.add(SupportEvent(dialog_id=d.id, kind="opened", created_at=_ago(first)))
    if owner:
        session.add(SupportEvent(dialog_id=d.id, kind="taken", actor_staff_id=owner_id, to_staff_id=owner_id, created_at=_ago(first - 1)))
    for i, (minutes, direction, text, *media) in enumerate(messages):
        session.add(SupportMessage(dialog_id=d.id, direction=direction, text=text, media_type=media[0] if media else None,
                                   staff_id=owner_id if direction == "out" else None, tg_message_id=i + 1, created_at=_ago(minutes)))
    if closed:
        session.add(SupportEvent(dialog_id=d.id, kind="closed", actor_staff_id=owner_id, created_at=_ago(last[0] - 1)))
    await session.flush()


async def seed(session: AsyncSession, me: Staff) -> None:
    colleague = Staff(tg_user_id=2, signature="Ганна Тестова", role="admin", active=True, is_duty=True)
    session.add(colleague)
    await session.flush()

    maria = await _person(session, 1, "Марія", "Вигадана")
    start = (now_local() + timedelta(days=1)).replace(hour=9, minute=0, second=0, microsecond=0)
    session.add(CcVisit(visit_id="dev-v1", patient_id="dev-1", doctor_name="Тестова Ірина Петрівна", status="PLANNED", start_at=start,
                        end_at=start + timedelta(minutes=45), title="Консультація", fingerprint="dev"))
    session.add(Reminder(visit_id="dev-v1", patient_id="dev-1", tg_user_id=maria, kind="manual", fingerprint="dev",
                         visit_start_at=start, status="sent", response="reschedule"))
    session.add(PatientProfileExt(patient_id="dev-1", preferred_channel="telegram", preferred_time="після 17:00"))
    await _dialog(session, maria, [
        (26, "in", "Добрий день. У мене візит завтра о 09:00."), (25, "in", "Чи можна перенести візит на четвер після 16:00?")])
    await _dialog(session, await _person(session, 2, "Олег", "Зразковий", card=False), [
        (8, "in", "Добрий день, де можна припаркуватися біля клініки?")])
    await _dialog(session, await _person(session, 3, "Богдан", "Умовний"), [
        (44, "in", "Чи потрібно щось брати з собою?"), (40, "out", "Лише документ, що посвідчує особу."), (12, "in", "", "photo")], owner=me)
    await _dialog(session, await _person(session, 4, "Катерина", "Взірцева", blocked=True), [
        (90, "in", "Нагадайте, будь ласка, адресу"), (85, "out", "Вул. Вигадана, 1. Вхід з двору.")], owner=me)
    await _dialog(session, await _person(session, 5, "Роман", "Шаблонний"), [
        (60, "in", "Чи потрібна довідка для басейну?"), (55, "out", "Так, зробимо на візиті."), (15, "in", "Дякую!")], owner=colleague)
    await _dialog(session, await _person(session, 6, "Юрій", "Зразок"), [
        (1500, "in", "Дякую за допомогу"), (1490, "out", "Гарного дня.")], owner=me, closed=True)


CABINET_USER = 900_100


async def seed_cabinet(session: AsyncSession) -> int:
    """Людина з двома картками для локального кабінету. Своя картка — з демо-ClinicCards: її візит можна підтвердити."""
    if await session.get(TgUser, CABINET_USER) is None:
        session.add(TgUser(tg_user_id=CABINET_USER, first_name="Марія", last_name="Вигадана", phone_verified="380000000101"))
        born = now_local().date().replace(day=1) - timedelta(days=9 * 366)
        session.add(CcPatient(patient_id="dev-child", firstname="Софія", lastname="Вигадана", phone="380000000101", code="10299",
                              birthday=born.isoformat()))
        await session.flush()
        for card, relation in ((DEMO_PATIENT_ID, "self"), ("dev-child", "guardian")):
            session.add(PatientLink(patient_id=card, tg_user_id=CABINET_USER, status="confirmed", source="manual", relation=relation))
        start = (now_local() + timedelta(days=16)).replace(hour=10, minute=0, second=0, microsecond=0)
        session.add(CcVisit(visit_id="dev-child-v", patient_id="dev-child", doctor_name="Макетна Ірина Павлівна", status="PLANNED",
                            start_at=start, end_at=start + timedelta(minutes=40), title="Огляд", fingerprint="dev"))
        await _dialog(session, CABINET_USER, [
            (1500, "in", "Доброго дня. Чи можна прийти на 15 хвилин раніше?"), (35, "out", "Доброго дня. Так, чекаємо на вас.")])
    cc, today = get_cc(), now_local().date()
    session.add(SyncRun(kind="visits", mode="demo", ok=True, finished_at=now_utc()))
    await patients.upsert_patients(session, await cc.get_patients_by_ids([DEMO_PATIENT_ID]))
    await visits.sync_range(session, cc, today, today + timedelta(days=2))
    return CABINET_USER

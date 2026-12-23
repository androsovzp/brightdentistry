"""Запит на запис: до лікаря або консультація. Йде у відділ турботи звичайною розмовою — і з бота, і з кабінету."""
from __future__ import annotations

from dataclasses import dataclass

from aiogram import Bot
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import CcPatient, PatientLink, TgUser
from app.services import catalog, events, support
from app.services.catalog import Doctor


def bookable_doctors() -> list[Doctor]:
    """До анестезіологів окремо не записуються — у списку запису їх немає."""
    return [d for d in catalog.doctors() if d.group != "anesthesiologist"]


def doctor(i: int | None) -> Doctor | None:
    return next((d for d in bookable_doctors() if d.idx == i), None)


async def known_phone(session: AsyncSession, tg_user: TgUser) -> str | None:
    if tg_user.phone_verified:
        return tg_user.phone_verified
    return await session.scalar(
        select(CcPatient.phone).join(PatientLink, PatientLink.patient_id == CcPatient.patient_id)
        .where(PatientLink.tg_user_id == tg_user.tg_user_id, PatientLink.status == "confirmed",
               CcPatient.phone.is_not(None)).limit(1))


@dataclass
class Booking:
    doctor: Doctor | None  # None — допомогти обрати лікаря
    kind: str  # c — консультація | v — запис до лікаря
    via: str  # call | chat
    phone: str | None = None
    extra: tuple[str, ...] = ()  # рядки з кабінету: для кого, коли зручно, коментар
    place: str = "bot"  # bot | cabinet
    request_id: str | None = None

    @property
    def consult(self) -> bool:
        return self.doctor is None or self.kind == "c"


async def submit(session: AsyncSession, bot: Bot | None, user: TgUser, b: Booking) -> support.Intake:
    d = b.doctor
    if d is None:
        head, topic = "🗓 Запит на консультацію (допомогти обрати лікаря)", "Консультація: обрати лікаря"
    elif b.consult:
        head, topic = f"🗓 Запит на консультацію у лікаря: {d.name} ({d.specialty})", f"Консультація: {d.name}"
    else:
        head, topic = f"🗓 Запис до лікаря: {d.name} ({d.specialty})", f"Запис до лікаря: {d.name}"
    chat = "💬 Написати в кабінеті або Telegram" if b.place == "cabinet" else "💬 Написати в цьому чаті"
    how = f"📞 Зателефонувати: +{b.phone}" if b.via == "call" and b.phone else chat
    text = "\n".join([head, *b.extra, f"Як зручніше продовжити спілкування: {how}"])
    intake = await support.patient_message(session, bot, user, text, topic_hint=topic, request_id=b.request_id)
    if intake.message_id is not None or b.place == "bot":
        events.track(session, "booking.request", tg_user_id=user.tg_user_id, kind="consult" if b.consult else "doctor",
                     doctor=d.name if d else None, via=b.via, place=b.place if b.place != "bot" else None)
    return intake

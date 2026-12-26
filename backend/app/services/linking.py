"""Прив'язка patient_id ↔ Telegram: вручну рецепцією, персональним посиланням або за номером телефону."""
from __future__ import annotations

import hashlib
import secrets
from datetime import timedelta

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc
from app.config import get_settings
from app.db.models import CcPatient, DeepLinkToken, LinkRequest, PatientLink
from app.services import consents
from app.services.cliniccards import ClinicCardsPort
from app.services.cliniccards.schemas import normalize_phone
from app.services.patients import find_by_phone_local, upsert_patients

INVITE_PREFIX = "inv_"


def _hash(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


async def create_invite(session: AsyncSession, patient_id: str, staff_tg_id: int) -> str:
    """Одноразовий токен для t.me/<bot>?start=inv_… (≤64 символів [A-Za-z0-9_-]). Зберігаємо лише sha256."""
    raw = INVITE_PREFIX + secrets.token_urlsafe(24)
    session.add(DeepLinkToken(
        kind="invite", token_sha256=_hash(raw), payload={"patient_id": patient_id}, created_by=staff_tg_id,
        expires_at=now_utc() + timedelta(hours=get_settings().invite_ttl_hours)))
    await session.flush()
    return raw


async def consume_invite(session: AsyncSession, raw: str, tg_user_id: int) -> PatientLink | None:
    now = now_utc()
    token = await session.scalar(select(DeepLinkToken).where(DeepLinkToken.token_sha256 == _hash(raw)))
    if token is None:
        return None
    result = await session.execute(
        update(DeepLinkToken)
        .where(DeepLinkToken.id == token.id, DeepLinkToken.used_at.is_(None), DeepLinkToken.expires_at > now)
        .values(used_at=now, used_by=tg_user_id))
    if result.rowcount != 1:
        return None
    return await confirm_link(session, token.payload["patient_id"], tg_user_id, relation="self", source="invite",
                              staff_tg_id=token.created_by)


async def confirm_link(session: AsyncSession, patient_id: str, tg_user_id: int, *, relation: str, source: str,
                       staff_tg_id: int | None, request_id: int | None = None) -> PatientLink:
    link = await session.scalar(
        select(PatientLink).where(PatientLink.patient_id == patient_id, PatientLink.tg_user_id == tg_user_id))
    if link is None:
        link = PatientLink(patient_id=patient_id, tg_user_id=tg_user_id, source=source)
        session.add(link)
    if link.status != "confirmed":
        link.history_at = None  # давні візити для кабінету дібрати знову
        link.care_at = link.care_by = None  # лікування в кабінеті — лише після нової перевірки особи
    link.relation = relation
    link.status = "confirmed"
    link.source = source
    link.request_id = request_id or link.request_id
    link.confirmed_by = staff_tg_id
    link.confirmed_at = now_utc()
    link.revoked_at = None
    await session.flush()
    # Згода на сервісні повідомлення: дія пацієнта (номер, посилання) або підтвердження рецепцією
    await consents.record(session, tg_user_id, "service", True, "reception" if source == "manual" else "bot",
                          actor_tg_id=staff_tg_id if source == "manual" else tg_user_id, patient_id=patient_id)
    return link


async def is_linked(session: AsyncSession, patient_id: str, tg_user_id: int) -> bool:
    return await session.scalar(select(PatientLink.id).where(
        PatientLink.patient_id == patient_id, PatientLink.tg_user_id == tg_user_id, PatientLink.status == "confirmed")) is not None


async def lock_request(session: AsyncSession, request_id: int) -> LinkRequest | None:
    """Запит під блокуванням: двоє, що відкрили його одночасно, не надішлють пацієнтові двох повідомлень."""
    return await session.get(LinkRequest, request_id, with_for_update=True, populate_existing=True)


async def linked_by_request(session: AsyncSession, request_id: int) -> bool:
    return await session.scalar(select(PatientLink.id).where(
        PatientLink.request_id == request_id, PatientLink.status == "confirmed").limit(1)) is not None


async def revoke_link(session: AsyncSession, link: PatientLink, by_tg_id: int) -> None:
    link.status = "revoked"
    link.revoked_at = now_utc()
    await session.flush()


async def open_request(session: AsyncSession, tg_user_id: int) -> LinkRequest | None:
    return await session.scalar(
        select(LinkRequest).where(LinkRequest.tg_user_id == tg_user_id, LinkRequest.status == "open").order_by(LinkRequest.id.desc()))


async def request_by_phone(session: AsyncSession, cc: ClinicCardsPort, tg_user_id: int, phone: str) -> LinkRequest:
    """Шукає картки за номером (у CC — перший телефон, у дзеркалі — обидва) і створює запит для рецепції."""
    norm = normalize_phone(phone) or phone
    found = await cc.find_patients_by_phone(norm)
    await upsert_patients(session, found)
    ids = [p.patient_id for p in found]
    for local in await find_by_phone_local(session, norm):
        if local.patient_id not in ids:
            ids.append(local.patient_id)
    req = await open_request(session, tg_user_id)
    if req is None:
        req = LinkRequest(tg_user_id=tg_user_id, phone=norm, candidates=ids)
        session.add(req)
    else:
        req.phone, req.candidates = norm, ids
    await session.flush()
    return req


async def candidates(session: AsyncSession, req: LinkRequest) -> list[CcPatient]:
    if not req.candidates:
        return []
    rows = await session.scalars(select(CcPatient).where(CcPatient.patient_id.in_([str(c) for c in req.candidates])))
    return list(rows)


async def list_open_requests(session: AsyncSession) -> list[LinkRequest]:
    return list(await session.scalars(select(LinkRequest).where(LinkRequest.status == "open").order_by(LinkRequest.id)))

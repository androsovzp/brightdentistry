"""Прив'язка картки, клієнт ClinicCards (лише читання), дзеркало й шар розширення, згоди."""
from __future__ import annotations

from datetime import date

import httpx
import pytest
import respx
from sqlalchemy import func, select

from app.db.models import CcPatient, Consent, LinkRequest, PatientLink, PatientNote, PatientTag, Tag
from app.db.session import session_scope
from app.services import consents, linking, patients, sync
from app.services.cliniccards import set_cc
from app.services.cliniccards.client import ClinicCardsClient, ClinicCardsError, ReadOnlyViolation
from app.services.cliniccards.schemas import CcPatientIn
from app.services.notify import may_message
from app.tg import texts
from app.tg.callbacks import LinkReqCb
from tests.conftest import ADMIN, PATIENT, PATIENT2, cb_update, feed, msg_update

BASE = "https://cliniccards.test/api"


def contact_update(uid: int, contact_user_id: int, phone: str = "+380501112233") -> dict:
    return msg_update(uid, None, contact={"phone_number": phone, "first_name": "Анна", "user_id": contact_user_id})


async def test_foreign_contact_is_rejected(env):
    await feed(env, contact_update(PATIENT, contact_user_id=999))
    assert texts.CONTACT_NOT_OWN in env["tg"].texts(PATIENT)
    async with session_scope() as s:
        assert await s.scalar(select(func.count()).select_from(LinkRequest)) == 0


async def test_phone_request_then_reception_confirms(env):
    await feed(env, contact_update(PATIENT, contact_user_id=PATIENT))
    async with session_scope() as s:
        req = await s.scalar(select(LinkRequest))
    assert req.candidates == ["demo-1"] and req.phone == "380501112233"
    assert texts.CONNECT_REQUEST_SENT in env["tg"].texts(PATIENT)
    assert any("Запит на підключення профілю" in t for t in env["tg"].texts(ADMIN))
    # пацієнт не бачить імен кандидатів
    assert not any("Демо" in t for t in env["tg"].texts(PATIENT))
    env["tg"].clear()
    await feed(env, cb_update(ADMIN, LinkReqCb(a="self", r=req.id, p="demo-1").pack()))
    async with session_scope() as s:
        link = await s.scalar(select(PatientLink))
        assert link.status == "confirmed" and link.confirmed_by == ADMIN and link.source == "phone"
        assert await consents.has(s, PATIENT, "service")
        assert (await s.get(LinkRequest, req.id)).status == "done"
    assert any("Профіль підключено" in t for t in env["tg"].texts(PATIENT))


async def test_invite_link_is_single_use(env):
    async with session_scope() as s:
        await patients.upsert_patients(s, [CcPatientIn(patient_id="demo-1", lastname="Демо", firstname="Пацієнт")])
        raw = await linking.create_invite(s, "demo-1", ADMIN)
    assert raw.startswith("inv_") and len(raw) <= 64
    await feed(env, msg_update(PATIENT, f"/start {raw}"))
    await feed(env, msg_update(PATIENT2, f"/start {raw}"))
    assert texts.INVITE_INVALID in env["tg"].texts(PATIENT2)
    async with session_scope() as s:
        links = (await s.scalars(select(PatientLink))).all()
    assert [(link.tg_user_id, link.status) for link in links] == [(PATIENT, "confirmed")]


async def test_not_me_revokes_link(env):
    from app.tg.callbacks import ProfileCb

    async with session_scope() as s:
        raw = await linking.create_invite(s, "demo-1", ADMIN)
    await feed(env, msg_update(PATIENT, f"/start {raw}"))
    await feed(env, cb_update(PATIENT, ProfileCb(a="notme", v="demo-1").pack()))
    async with session_scope() as s:
        assert (await s.scalar(select(PatientLink))).status == "revoked"
    assert any("Це не я" in t for t in env["tg"].texts(ADMIN))


async def test_marketing_needs_separate_consent(env):
    async with session_scope() as s:
        assert "Немає згоди" in (await may_message(s, PATIENT, "marketing"))
        await consents.record(s, PATIENT, "marketing", True, "bot", PATIENT)
        from aiogram.types import User

        from app.services.users import upsert_tg_user

        await upsert_tg_user(s, User(id=PATIENT, is_bot=False, first_name="A"))
        assert await may_message(s, PATIENT, "marketing") is None
        await consents.record(s, PATIENT, "marketing", False, "bot", PATIENT)
        assert "Немає згоди" in (await may_message(s, PATIENT, "marketing"))
        assert await s.scalar(select(func.count()).select_from(Consent)) == 2  # історія не перезаписується


async def test_search_finds_patient_by_second_phone(env):
    async with session_scope() as s:
        await patients.upsert_patients(s, [
            CcPatientIn(patient_id="p1", lastname="Іваненко", firstname="Марія", phone="380671111111", phone2="0502223344"),
            CcPatientIn(patient_id="p2", lastname="Петренко", firstname="Олег", phone="380679999999"),
        ])
        by_phone2, _ = await patients.search(s, "050 222 33 44")
        by_name, _ = await patients.search(s, "іваненко")
        local = await patients.find_by_phone_local(s, "+380502223344")
    assert [p.patient_id for p in by_phone2] == ["p1"]
    assert [p.patient_id for p in by_name] == ["p1"]  # кирилиця без урахування регістру
    assert [p.patient_id for p in local] == ["p1"]


class _FakeCC:
    mode = "live"

    def __init__(self, patients_list):
        self._p = patients_list

    async def get_patients_page(self, limit, offset):
        return self._p if offset == 0 else []

    async def get_staff(self):
        return []

    async def aclose(self):
        return None


async def test_mirror_sync_keeps_extension_and_marks_missing(env):
    async with session_scope() as s:
        await patients.upsert_patients(s, [CcPatientIn(patient_id="p1", lastname="Старе", firstname="Імʼя"),
                                           CcPatientIn(patient_id="p2", lastname="Архів", firstname="Пацієнт")])
        s.add(PatientNote(patient_id="p1", author_tg_id=ADMIN, text="Дзвонити після 18:00"))
        tag = Tag(name="VIP")
        s.add(tag)
        await s.flush()
        s.add(PatientTag(patient_id="p1", tag_id=tag.id))
    set_cc(_FakeCC([CcPatientIn(patient_id="p1", lastname="Нове", firstname="Імʼя", phone="380501234567")]))
    run = await sync.sync_patients_full()
    assert run.ok and run.fetched == 1
    async with session_scope() as s:
        p1, p2 = await s.get(CcPatient, "p1"), await s.get(CcPatient, "p2")
        assert p1.lastname == "Нове" and p1.missing_since is None
        assert p2.missing_since is not None  # архівний: не пишемо, але не видаляємо
        assert await s.scalar(select(func.count()).select_from(PatientNote)) == 1
        assert await s.scalar(select(func.count()).select_from(PatientTag)) == 1


# ---------------------------------------------------------------- HTTP-клієнт
VISIT = {"visit_id": "77777777", "patient_id": "1111111", "status": "PLANNED", "doctor": "Окружко Анна Сергіївна",
         "doctor_id": "12345", "date_created": "2026-12-01 11:11:13", "date_edited": "2026-12-01 11:11:13",
         "visit_start": "2026-12-08 10:00:00", "visit_end": "2026-12-08 10:45:00", "note": "Visit is created by API",
         "cabinet": "Office 1", "cabinet_id": "15000",
         "price_items": [{"price_item_id": 101, "price_item_name": "Ортодонтична консультація", "price_item_code": None, "price": 500}]}


@respx.mock
async def test_client_reads_visits_with_token_header():
    route = respx.get(f"{BASE}/visits").mock(return_value=httpx.Response(200, json={"data": [VISIT], "result": "success", "error": None}))
    client = ClinicCardsClient(BASE, "secret-token")
    items = await client.get_visits(date(2026, 12, 8), date(2026, 12, 8))
    req = route.calls.last.request
    assert req.headers["Token"] == "secret-token" and req.url.params["from"] == "2026-12-08"
    v = items[0]
    assert v.title() == "Ортодонтична консультація"
    assert v.start_utc.hour == 8  # 10:00 за Києвом = 08:00 UTC узимку
    await client.aclose()


@respx.mock
async def test_client_errors_are_clear():
    respx.get(f"{BASE}/visits").mock(return_value=httpx.Response(200, json={"data": None, "result": "fail", "error": "Invalid token"}))
    client = ClinicCardsClient(BASE, "t")
    with pytest.raises(ClinicCardsError, match="Invalid token"):
        await client.get_visits(date(2026, 12, 8), date(2026, 12, 8))
    respx.get(f"{BASE}/staff").mock(side_effect=httpx.ReadTimeout("slow"))
    with pytest.raises(ClinicCardsError, match="вчасно"):
        await client.get_staff()
    await client.aclose()


async def test_client_is_read_only():
    client = ClinicCardsClient(BASE, "t")
    for method in ("POST", "PUT", "DELETE"):
        with pytest.raises(ReadOnlyViolation):
            await client._request(method, "visits")
    with pytest.raises(ReadOnlyViolation):  # без дозволу на запис — навіть зміна статусу
        await client._request("PUT", "visits", json={})
    await client.aclose()


async def test_client_with_writes_allows_only_visit_status_update():
    client = ClinicCardsClient(BASE, "t", allow_writes=True)
    for method, path in (("POST", "visits"), ("DELETE", "visits"), ("PUT", "patients/1"), ("POST", "stages/1"),
                         ("POST", "plans"), ("PUT", "plans"), ("PUT", "planItems/NEW"), ("DELETE", "planItems/1"), ("POST", "invoices")):
        with pytest.raises(ReadOnlyViolation):
            await client._request(method, path)
    await client.aclose()


@respx.mock
async def test_set_visit_status_keeps_all_other_fields():
    raw = {**VISIT, "cabinet_id": "15000", "note": "Пацієнт просить ранковий час"}
    respx.get(f"{BASE}/visits").mock(return_value=httpx.Response(200, json={"data": [raw], "result": "success", "error": None}))
    put = respx.put(f"{BASE}/visits").mock(return_value=httpx.Response(
        200, json={"data": {**raw, "status": "CONFIRMED"}, "result": "success", "error": None}))
    client = ClinicCardsClient(BASE, "t", allow_writes=True)
    updated = await client.set_visit_status(str(VISIT["visit_id"]), date(2026, 12, 8), "CONFIRMED")
    import json
    body = json.loads(put.calls.last.request.content)
    assert body == {"visit_id": str(VISIT["visit_id"]), "status": "CONFIRMED", "patient_id": str(VISIT["patient_id"]),
                    "cabinet_id": "15000", "doctor_id": str(VISIT["doctor_id"]), "note": "Пацієнт просить ранковий час",
                    "date": "2026-12-08", "time_start": "10:00", "time_end": "10:45"}
    assert "price_items_ids" not in body  # послуги візиту не чіпаємо
    assert updated.status == "CONFIRMED"
    await client.aclose()


@respx.mock
async def test_set_visit_status_refuses_empty_note_without_placeholder():
    from app.services.cliniccards import VisitNoteRequired

    raw = {**VISIT, "cabinet_id": "15000", "note": ""}
    respx.get(f"{BASE}/visits").mock(return_value=httpx.Response(200, json={"data": [raw], "result": "success", "error": None}))
    put = respx.put(f"{BASE}/visits").mock(return_value=httpx.Response(200, json={"data": raw, "result": "success", "error": None}))
    client = ClinicCardsClient(BASE, "t", allow_writes=True)
    with pytest.raises(VisitNoteRequired):
        await client.set_visit_status(str(VISIT["visit_id"]), date(2026, 12, 8), "CONFIRMED")
    assert not put.called
    await client.set_visit_status(str(VISIT["visit_id"]), date(2026, 12, 8), "CONFIRMED", empty_note_text="Bright Bot")
    import json
    assert json.loads(put.calls.last.request.content)["note"] == "Bright Bot"
    await client.aclose()


def test_title_fallbacks():
    from app.services.cliniccards.schemas import CcVisitIn

    base = {k: VISIT[k] for k in ("visit_id", "patient_id", "status", "visit_start", "visit_end")}
    assert CcVisitIn(**base, note="Visit is created by API").title() == "Прийом"
    assert CcVisitIn(**base, note="Консультація").title() == "Консультація"
    assert CcVisitIn(**base).title() == "Прийом"


def test_html_entities_from_cliniccards_are_decoded():
    from app.services.cliniccards.schemas import CcStaffIn, CcVisitIn

    p = CcPatientIn(patient_id=1, lastname="Тестова", firstname="Дар&#39;я")
    assert p.firstname == "Дар'я"
    assert CcStaffIn(doctor_id=1, lastname="О&#039;Нілл", firstname="Анна").lastname == "О'Нілл"
    base = {k: VISIT[k] for k in ("visit_id", "patient_id", "status", "visit_start", "visit_end")}
    v = CcVisitIn(**base, doctor="Лікар &quot;Тест&quot;", price_items=[{"price_item_name": "Чистка &amp; полірування"}])
    assert v.doctor == 'Лікар "Тест"' and v.title() == "Чистка & полірування"


def test_phone_field_with_several_numbers_takes_first():
    from app.services.cliniccards.schemas import normalize_phone

    assert normalize_phone("067 123 45 67, 050 765 43 21") == "380671234567"
    assert normalize_phone("+380671234567; +380507654321") == "380671234567"
    assert normalize_phone("+38 (067) 123-45-67") == "380671234567"
    p = CcPatientIn(patient_id=1, phone2="0671234567 0507654321 0931112233")
    assert p.phone2 == "380671234567" and len(p.phone2) <= 20

# ruff: noqa: F811 — фікстури admin і head спільні з test_panel_dialogs
"""«Пацієнти» у вебпанелі: пошук, картка, нотатки, теги, зв'язок, запрошення, запити на прив'язку — за правилами бота."""
from __future__ import annotations

from datetime import timedelta

from sqlalchemy import select

from app.clock import now_utc
from app.db.models import CcVisit, Event, LinkRequest, PatientLink, PatientNote, PatientTag, Survey, Tag, TgUser
from app.db.session import session_scope
from app.services import consents, linking, patients
from app.services.cliniccards.schemas import CcPatientIn
from app.tg import texts
from tests.conftest import PATIENT, PATIENT2
from tests.test_panel_dialogs import admin, head  # noqa: F401


async def seed() -> None:
    """Вигадані люди: Іваненко з прив'язаним ботом, Петренко без, дві картки з одним номером, людина з Telegram без картки."""
    async with session_scope() as s:
        await patients.upsert_patients(s, [
            CcPatientIn(patient_id="p1", lastname="Іваненко", firstname="Марія", phone="380671111111", phone2="380502223344",
                        birthday="1990-05-17", code="A-1"),
            CcPatientIn(patient_id="p2", lastname="Петренко", firstname="Олег", phone="380679999999", code="A-2"),
            CcPatientIn(patient_id="p3", lastname="Сидоренко", firstname="Ліна", phone="380631234567", code="A-3"),
            CcPatientIn(patient_id="p4", lastname="Сидоренко", firstname="Тарас", phone="380631234567", code="A-4"),
        ])
        s.add_all([TgUser(tg_user_id=PATIENT, first_name="Марія", search_text="марія"),
                   TgUser(tg_user_id=PATIENT2, first_name="Ліна", username="lina_test", phone_verified="380631234567",
                          search_text="ліна lina_test")])
        await s.flush()
        await linking.confirm_link(s, "p1", PATIENT, relation="self", source="manual", staff_tg_id=None)


async def get(client, path: str = "", **params) -> dict:
    res = await client.get(f"patients{path}", params=params)
    assert res.status_code == 200, res.text
    return res.json()


async def test_search_like_the_bot(env, admin):
    await seed()
    data = await get(admin, q="іваненко")
    [row] = data["rows"]
    assert (row["id"], row["code"], row["telegram"], row["linked"], row["canWrite"]) == ("p1", "A-1", True, True, True)
    assert row["phones"] == ["+380 67 111 11 11", "+380 50 222 33 44"]
    assert [r["id"] for r in (await get(admin, q="050 222 33 44"))["rows"]] == ["p1"]  # другий номер
    assert [r["id"] for r in (await get(admin, q="сидоренко"))["rows"]] == ["p3", "p4"]
    assert (await get(admin))["total"] == 4  # усі пацієнти
    # людина з Telegram без картки — лише під час пошуку
    assert [u["id"] for u in (await get(admin, q="ліна"))["tgOnly"]] == [f"t{PATIENT2}"]
    assert (await get(admin))["tgOnly"] == []


async def test_card_shows_what_the_bot_shows(env, admin):
    await seed()
    async with session_scope() as s:
        await consents.record(s, PATIENT, "marketing", True, "bot", actor_tg_id=PATIENT)
    card = await get(admin, "/p1")
    assert (card["name"], card["code"], card["birthday"], card["missing"]) == ("Іваненко Марія", "A-1", "1990-05-17", False)
    assert card["consents"] == {"service": True, "marketing": True}
    [chat] = card["chats"]
    assert (chat["relation"], chat["blocked"], chat["dialogId"]) == ("self", False, None)
    assert "tgId" not in chat  # Telegram ID панелі не потрібен
    assert (await get(admin, "/p2"))["chats"] == []

    tg = await get(admin, f"/t{PATIENT2}")
    assert (tg["kind"], tg["username"], tg["phones"], tg["linked"]) == ("tg", "@lina_test", ["+380 63 123 45 67"], False)
    for missing in ("/nobody", "/t999"):
        res = await admin.get(f"patients{missing}")
        assert (res.status_code, res.json()["detail"]) == (404, "patient")


async def test_notes_add_and_delete(env, admin, head):
    await seed()
    res = await admin.post("patients/p2/notes", json={"text": "  Зручно після 18:00  "})
    note_id = res.json()["id"]
    [note] = (await get(admin, "/p2"))["notes"]
    assert (note["text"], note["mine"], note["author"]) == ("Зручно після 18:00", True, "Адміністратор Bright 1")
    assert (await get(head, "/p2"))["notes"][0]["mine"] is False
    assert (await admin.post("patients/p2/notes", json={"text": "   "})).status_code == 422
    assert (await admin.post("patients/p2/notes", json={"text": "х" * 1001})).status_code == 422
    assert (await admin.post(f"patients/p1/notes/{note_id}/delete")).status_code == 404  # чужа картка
    for _ in range(2):  # повторне натискання нічого не ламає
        assert (await head.post(f"patients/p2/notes/{note_id}/delete")).status_code == 200
    assert (await get(admin, "/p2"))["notes"] == []
    async with session_scope() as s:
        assert (await s.get(PatientNote, note_id)).deleted_at is not None  # не стираємо, лише ховаємо
    assert (await admin.post("patients/nobody/notes", json={"text": "…"})).status_code == 404


async def test_tags_only_head_creates_new(env, admin, head):
    await seed()
    res = await admin.post("patients/p2/tags", json={"name": "Дитина"})
    assert (res.status_code, res.json()["detail"]) == (403, "head")
    assert (await head.post("patients/p2/tags", json={"name": "Дитина"})).status_code == 200
    assert (await head.post("patients/p3/tags", json={"name": "дитина"})).status_code == 200  # той самий тег
    async with session_scope() as s:
        [tag] = (await s.scalars(select(Tag))).all()
    assert (await get(admin, "/p2"))["tags"] == [{"id": tag.id, "name": "Дитина"}]
    assert [r["id"] for r in (await get(admin, tag=tag.id))["rows"]] == ["p2", "p3"]

    assert (await admin.post("patients/p2/tags", json={"tag": tag.id, "on": False})).status_code == 200
    assert (await admin.post("patients/p2/tags", json={"tag": tag.id, "on": False})).status_code == 200
    assert (await admin.post("patients/p4/tags", json={"tag": tag.id})).status_code == 200
    async with session_scope() as s:
        assert sorted(await s.scalars(select(PatientTag.patient_id))) == ["p3", "p4"]
    assert (await admin.post("patients/p2/tags", json={"tag": 999})).status_code == 404
    assert (await admin.post("patients/p2/tags", json={})).status_code == 422


async def test_preferred_contact(env, admin):
    await seed()
    assert (await admin.post("patients/p2/contact", json={"channel": "call", "time": " будні після 18:00 "})).status_code == 200
    assert (await get(admin, "/p2"))["preferred"] == {"channel": "call", "time": "будні після 18:00"}
    assert (await admin.post("patients/p2/contact", json={"channel": None, "time": ""})).status_code == 200
    assert (await get(admin, "/p2"))["preferred"] == {"channel": None, "time": None}
    assert (await admin.post("patients/p2/contact", json={"channel": "pigeon"})).status_code == 422


async def test_invite_link_links_the_card(env, admin):
    await seed()
    res = await admin.post("patients/p2/invite")
    body = res.json()
    assert body["link"].startswith("https://t.me/bright_test_bot?start=inv_") and body["hours"] == 72
    async with session_scope() as s:
        link = await linking.consume_invite(s, body["link"].split("start=")[1], PATIENT2)
    assert link.patient_id == "p2"
    assert (await admin.post("patients/p2/invite", headers={"X-Panel": ""})).status_code == 403


async def _request(phone: str, candidates: list[str], tg_id: int = PATIENT2) -> int:
    async with session_scope() as s:
        req = LinkRequest(tg_user_id=tg_id, phone=phone, candidates=candidates)
        s.add(req)
        await s.flush()
        return req.id


async def test_link_request_with_one_card(env, admin, head):
    await seed()
    rid = await _request("380679999999", ["p2"])
    [req] = (await get(admin, "/requests"))["requests"]
    assert (req["id"], req["name"], req["phone"]) == (rid, "Ліна", "+380 67 999 99 99")
    assert [(c["id"], c["linked"]) for c in req["candidates"]] == [("p2", False)]
    assert (await admin.get("state")).json()["linkRequests"] == 1

    env["tg"].clear()
    res = await admin.post(f"patients/requests/{rid}/link", json={"patient": "p2", "relation": "self"})
    assert res.json() == {"done": True}
    assert any("Профіль підключено" in t and "Олег" in t for t in env["tg"].texts(PATIENT2))
    async with session_scope() as s:
        link = await s.scalar(select(PatientLink).where(PatientLink.patient_id == "p2"))
        assert (link.status, link.source, link.request_id) == ("confirmed", "phone", rid)
        assert (await s.get(LinkRequest, rid)).status == "done"
    # колега натиснув одночасно: повідомлення вдруге не піде
    res = await head.post(f"patients/requests/{rid}/link", json={"patient": "p2", "relation": "self"})
    assert (res.status_code, res.json()["detail"]) == (409, "closed")
    assert (await get(admin, "/requests"))["requests"] == []
    assert (await admin.get("state")).json()["linkRequests"] == 0


async def test_link_request_with_two_cards_parent_and_child(env, admin):
    await seed()
    rid = await _request("380631234567", ["p3", "p4"])
    res = await admin.post(f"patients/requests/{rid}/link", json={"patient": "p2", "relation": "self"})
    assert (res.status_code, res.json()["detail"]) == (404, "patient")  # не з цього запиту
    assert (await admin.post(f"patients/requests/{rid}/link", json={"patient": "p3", "relation": "self"})).json() == {"done": False}
    assert (await admin.post(f"patients/requests/{rid}/link", json={"patient": "p4", "relation": "guardian"})).json() == {"done": False}
    [req] = (await get(admin, "/requests"))["requests"]
    assert [c["linked"] for c in req["candidates"]] == [True, True]
    res = await admin.post(f"patients/requests/{rid}/close", json={"result": "rejected"})
    assert (res.status_code, res.json()["detail"]) == (409, "linked")  # картку вже підключено — лише «Готово»
    assert (await admin.post(f"patients/requests/{rid}/close", json={"result": "done"})).status_code == 200
    card = await get(admin, "/p4")
    assert [c["relation"] for c in card["chats"]] == ["guardian"]


async def test_link_request_not_found(env, admin):
    await seed()
    rid = await _request("380000000001", [])
    env["tg"].clear()
    assert (await admin.post(f"patients/requests/{rid}/close", json={"result": "rejected"})).status_code == 200
    assert texts.LINK_REJECTED in env["tg"].texts(PATIENT2)
    res = await admin.post(f"patients/requests/{rid}/close", json={"result": "done"})
    assert (res.status_code, res.json()["detail"]) == (409, "closed")
    res = await admin.post("patients/requests/999/close", json={"result": "done"})
    assert (res.status_code, res.json()["detail"]) == (404, "request")


async def test_visits_nearest_first_then_latest_past(env, admin):
    await seed()
    now = now_utc().replace(microsecond=0)
    hours = {"far": 24 * 140, "next": 24 * 3, "now": -1, "today": -5, "old": -24 * 10, "gone": -24 * 61}
    async with session_scope() as s:
        for vid, h in hours.items():
            start = now + timedelta(hours=h)
            s.add(CcVisit(visit_id=vid, patient_id="p1", doctor_id="d1", doctor_name="Вигаданий Лікар", status="PLANNED",
                          start_at=start, end_at=start + timedelta(minutes=30), title="Консультація", fingerprint=f"f-{vid}"))
    items = (await get(admin, "/p1"))["visits"]
    # попереду — від найближчого (і той, що йде зараз), далі минулі — від останнього; старші за 60 днів не показуємо
    assert [(v["id"], v["ahead"]) for v in items] == [
        ("now", True), ("next", True), ("far", True), ("today", False), ("old", False)]


async def test_survey_by_hand_once_per_finished_visit(env, admin):
    """Анкета з картки: лише завершений візит цієї картки, один раз, з записом у журналі доступу."""
    await seed()
    start = now_utc() - timedelta(days=2)
    async with session_scope() as s:
        for vid, pid, status in (("done", "p1", "VISITED"), ("plan", "p1", "PLANNED"), ("alien", "p2", "VISITED")):
            s.add(CcVisit(visit_id=vid, patient_id=pid, doctor_name="Тестова Ірина", status=status, start_at=start,
                          end_at=start + timedelta(hours=1), fingerprint=f"f-{vid}"))

    async def send(pid: str, vid: str):
        res = await admin.post(f"patients/{pid}/visits/{vid}/survey")
        return res.status_code, res.json().get("detail")

    assert await send("p1", "plan") == (409, "unfinished")
    assert await send("p1", "alien") == (404, "visit")  # візит іншої картки
    assert await send("p1", "nope") == (404, "visit")
    assert await send("p2", "alien") == (409, "not_linked")
    assert env["tg"].sent(PATIENT) == []

    assert await send("p1", "done") == (200, None)
    [msg] = env["tg"].sent(PATIENT)
    assert msg.reply_markup.inline_keyboard[0][0].text == texts.BTN_SURVEY
    assert {v["id"]: v["survey"] for v in (await get(admin, "/p1"))["visits"]} == {"done": "sent", "plan": None}
    assert await send("p1", "done") == (409, "asked")
    assert len(env["tg"].sent(PATIENT)) == 1
    async with session_scope() as s:
        marks = [e.props["action"] for e in await s.scalars(select(Event).where(Event.name == "panel.patient"))]
        assert marks.count("survey") == 1
        (await s.scalar(select(Survey))).completed_at = now_utc()
    assert next(v for v in (await get(admin, "/p1"))["visits"] if v["id"] == "done")["survey"] == "done"


async def test_survey_by_hand_when_patient_blocked_the_bot(env, admin):
    await seed()
    start = now_utc() - timedelta(days=1)
    async with session_scope() as s:
        s.add(CcVisit(visit_id="done", patient_id="p1", doctor_name="Тестова Ірина", status="VISITED", start_at=start,
                      end_at=start + timedelta(hours=1), fingerprint="f-done"))
        (await s.get(TgUser, PATIENT)).blocked_at = now_utc()
    res = await admin.post("patients/p1/visits/done/survey")
    assert (res.status_code, res.json()["detail"]) == (409, {"code": "survey", "message": "Пацієнт заблокував бота"})
    assert (await get(admin, "/p1"))["visits"][0]["survey"] == "failed"

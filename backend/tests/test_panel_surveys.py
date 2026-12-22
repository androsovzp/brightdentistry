# ruff: noqa: F811 — фікстури admin і head спільні з test_panel_dialogs
"""«Анкети» у вебпанелі: ті самі CSAT і NPS, що в боті, плюс відповіді з посиланнями на картку й розмову."""
from __future__ import annotations

from datetime import timedelta

from app.clock import now_utc
from app.db.models import GeneralFeedback, SupportDialog, Survey, TgUser
from app.db.session import session_scope
from app.services import patients
from app.services.cliniccards.schemas import CcPatientIn
from tests.conftest import PATIENT, PATIENT2
from tests.test_panel_dialogs import admin, head  # noqa: F401

DOC_A = "Вигаданий Максим Юрійович"
DOC_B = "Тестова Ірина Петрівна"


async def seed() -> None:
    """Вигадані анкети: три до лікаря А за тиждень (одна низька), одна до лікаря Б, одна давня, одна без відповіді."""
    now = now_utc()
    async with session_scope() as s:
        await patients.upsert_patients(s, [
            CcPatientIn(patient_id="p1", lastname="Іваненко", firstname="Марія", phone="380671111111"),
            CcPatientIn(patient_id="p2", lastname="Петренко", firstname="Олег", phone="380679999999"),
        ])
        s.add_all([TgUser(tg_user_id=PATIENT, first_name="Марія", username="maria_test", search_text="марія"),
                   TgUser(tg_user_id=PATIENT2, first_name="Олег", search_text="олег"),
                   SupportDialog(tg_user_id=PATIENT)])

        def survey(vid, pid, tg, doctor, days_ago, csat, nps, done=True, **extra):
            at = now - timedelta(days=days_ago, hours=3)
            return Survey(visit_id=vid, patient_id=pid, tg_user_id=tg, doctor_name=doctor, visit_start_at=at,
                          invited_at=at + timedelta(hours=2), csat=csat, nps=nps,
                          completed_at=at + timedelta(hours=2, minutes=10) if done else None, **extra)

        s.add_all([
            survey("v1", "p1", PATIENT, DOC_A, 1, 5, 10),
            survey("v2", "p2", PATIENT2, DOC_A, 2, 4, 9, csat_comment="Усе пояснили"),
            survey("v3", "p1", PATIENT, DOC_A, 3, 2, 3, nps_comment="Довго чекала"),
            survey("v4", "p2", PATIENT2, DOC_B, 4, 5, 8),
            survey("v5", "p1", PATIENT, DOC_B, 45, 1, 0),  # давня — лише за «Увесь час»
            survey("v6", "p2", PATIENT2, DOC_A, 1, None, None, done=False),  # запрошення без відповіді
        ])
        s.add_all([GeneralFeedback(tg_user_id=PATIENT, patient_ids=["p1"], text="Дякую за турботу!"),
                   GeneralFeedback(tg_user_id=PATIENT2, patient_ids=[], text="Зручний бот")])


async def get(client, path: str = "", **params) -> dict:
    res = await client.get(f"surveys{path}", params=params)
    assert res.status_code == 200, res.text
    return res.json()


async def test_summary_and_doctors_like_the_bot(env, admin):
    await seed()
    data = await get(admin, days=7)
    # CSAT — частка 4–5; NPS — частка 9–10 мінус частка 0–6
    assert data["summary"] == {"n": 4, "csat": 75.0, "csatAvg": 4.0, "nps": 25.0, "invited": 5, "low": 1}
    assert data["doctors"] == [DOC_A, DOC_B]
    assert data["byDoctor"][0] == {"name": DOC_A, "n": 3, "csat": 66.7, "csatAvg": 3.67, "nps": 33.3}
    assert [r["id"] for r in data["rows"]] == [r["id"] for r in sorted(data["rows"], key=lambda r: -r["answeredAt"])]
    assert (await get(admin, days=0))["summary"]["n"] == 5
    assert (await admin.get("surveys", params={"days": 365})).json()["detail"] == "period"


async def test_filters_narrow_only_the_list(env, admin):
    await seed()
    data = await get(admin, days=7, doctor=DOC_A, only="low")
    assert data["summary"]["n"] == 3  # числа — за лікарем, без фільтра списку
    [row] = data["rows"]
    assert (row["csat"], row["nps"], row["low"], row["npsComment"]) == (2, 3, True, "Довго чекала")
    assert (row["patientId"], row["patient"], row["doctor"]) == ("p1", "Іваненко Марія", DOC_A)
    assert row["dialogId"] is not None  # у Марії є розмова
    assert all(r["csatComment"] or r["npsComment"] for r in (await get(admin, days=7, only="comments"))["rows"])
    assert (await get(admin, days=7, only="comments"))["total"] == 2
    assert (await get(admin, days=7, doctor="Невідомий"))["summary"]["n"] == 0
    assert (await admin.get("surveys", params={"only": "bad"})).status_code == 422


async def test_general_feedback_without_telegram_ids(env, admin):
    await seed()
    data = await get(admin, "/feedback")
    assert data["total"] == 2
    first, second = data["rows"]
    assert (second["text"], second["name"], second["username"]) == ("Дякую за турботу!", "Марія", "@maria_test")
    assert second["patients"] == [{"id": "p1", "name": "Іваненко Марія"}] and second["dialogId"] is not None
    assert (first["patients"], first["dialogId"]) == ([], None)
    assert all("tg" not in key.lower() for row in data["rows"] for key in row)  # Telegram ID панелі не потрібен
    assert all("tg" not in key.lower() for row in (await get(admin))["rows"] for key in row)


async def test_needs_session(env, admin):
    admin.cookies.clear()
    assert (await admin.get("surveys")).status_code == 401

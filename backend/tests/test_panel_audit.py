# ruff: noqa: F811 — фікстури admin і head спільні з test_panel_dialogs
"""«Журнал доступу»: входи з пристроєм, сеанси, хто відкривав і змінював картки. Лише для головного."""
from __future__ import annotations

from sqlalchemy import select

from app.db.models import Event, PanelSession
from app.db.session import session_scope
from app.services.panel import device_label
from tests.conftest import PATIENT2
from tests.test_panel_dialogs import admin, head  # noqa: F401
from tests.test_panel_patients import seed


def test_device_label_is_browser_and_system_only():
    win = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
    assert device_label(win) == "Chrome · Windows"
    assert device_label(win + " Edg/131.0") == "Edge · Windows"
    assert device_label("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605 Version/18.1 Mobile Safari/604.1") \
        == "Safari · iPhone"
    assert device_label("Mozilla/5.0 (Linux; Android 14) Firefox/133.0") == "Firefox · Android"
    assert device_label("") == "Невідомий пристрій"


async def get(client, **params) -> dict:
    res = await client.get("audit", params=params)
    assert res.status_code == 200, res.text
    return res.json()


async def test_only_head_sees_the_journal(env, admin, head):
    assert (await admin.get("audit")).status_code == 403
    data = await get(head)
    assert {s["staffId"] for s in data["sessions"]} == {admin.staff_id, head.staff_id}
    assert [s["mine"] for s in data["sessions"] if s["staffId"] == head.staff_id] == [True]
    assert all(s["device"] and s["lastSeenAt"] for s in data["sessions"])
    logins = [r for r in data["rows"] if r["event"] == "login"]
    assert {r["staffId"] for r in logins} == {admin.staff_id, head.staff_id}
    assert (await head.get("audit", params={"days": 365})).json()["detail"] == "period"


async def test_patient_cards_are_logged_without_content(env, admin, head):
    await seed()
    for _ in range(3):  # картку перечитують після кожної дії — одне відкриття
        assert (await admin.get("patients/p1")).status_code == 200
    assert (await admin.post("patients/p1/notes", json={"text": "Таємний текст нотатки"})).status_code == 200
    assert (await admin.get(f"patients/t{PATIENT2}")).status_code == 200
    assert (await admin.post("patients/p999/notes", json={"text": "х"})).status_code == 404  # невдала дія — без запису

    rows = (await get(head, kind="patients", staff=admin.staff_id))["rows"]
    assert [(r["action"], r["patientId"], r["patient"], r["tgOnly"]) for r in rows] == [
        ("open", None, None, True), ("note", "p1", "Іваненко Марія", False), ("open", "p1", "Іваненко Марія", False)]
    async with session_scope() as s:
        stored = [e.props | {"pid": e.patient_id} for e in await s.scalars(select(Event).where(Event.name == "panel.patient"))]
    assert "Таємний" not in str(stored) and str(PATIENT2) not in str(stored)  # ні змісту, ні Telegram ID


async def test_head_ends_someone_elses_session(env, admin, head):
    async with session_scope() as s:
        theirs = await s.scalar(select(PanelSession.id).where(PanelSession.staff_id == admin.staff_id))
        mine = await s.scalar(select(PanelSession.id).where(PanelSession.staff_id == head.staff_id))
    assert (await head.post(f"audit/sessions/{mine}/end")).json()["detail"] == "own"
    assert (await admin.post(f"audit/sessions/{theirs}/end")).status_code == 403
    assert (await head.post(f"audit/sessions/{theirs}/end")).status_code == 200
    assert (await admin.get("state")).status_code == 401  # вийшло одразу
    assert (await head.post(f"audit/sessions/{theirs}/end")).json()["detail"] == "ended"
    [row] = (await get(head, kind="access", staff=head.staff_id))["rows"][:1]
    assert (row["event"], row["target"]) == ("revoke", "Адміністратор Bright 1")


async def test_logout_is_logged(env, admin, head):
    assert (await admin.post("logout")).status_code == 200
    rows = (await get(head, kind="access", staff=admin.staff_id))["rows"]
    assert [r["event"] for r in rows] == ["logout", "login"]
    assert admin.staff_id not in {s["staffId"] for s in (await get(head))["sessions"]}

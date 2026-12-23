# ruff: noqa: F811 — фікстури admin і head спільні з test_panel_dialogs
"""«Статистика» у вебпанелі: лише для головного, період і порівняння, кожен показник на вигаданих даних."""
from __future__ import annotations

from datetime import datetime

from sqlalchemy import select

from app.config import get_settings
from app.db.models import (
    CancelReason,
    CcVisit,
    Event,
    Order,
    PatientLink,
    Reminder,
    Staff,
    SupportDialog,
    SupportEvent,
    SupportMessage,
    Survey,
    TgUser,
    TrafficSource,
)
from app.db.session import session_scope
from tests.conftest import ADMIN, HEAD, PATIENT, cb_update, feed
from tests.test_panel_dialogs import admin, head  # noqa: F401

DOCTOR = "Вигаданий Лікар Іванович"


def kyiv(month: int, day: int, hour: int = 10, minute: int = 0) -> datetime:
    return datetime(2026, month, day, hour, minute, tzinfo=get_settings().tz)


async def stats(client, **params) -> dict:
    res = await client.get("stats", params=params)
    assert res.status_code == 200, res.text
    return res.json()


async def seed() -> None:
    """Сьогодні 07.12.2026; типовий період — 08.11…07.12, попередній — 09.10…07.11."""
    async with session_scope() as s:
        admin_id = await s.scalar(select(Staff.id).where(Staff.tg_user_id == ADMIN))
        src = TrafficSource(code="t_ig", category="organic", label="Instagram (тест)")
        s.add(src)
        await s.flush()
        s.add_all([
            TgUser(tg_user_id=3001, first_name="А", started_at=kyiv(12, 1), source_id=src.id),
            TgUser(tg_user_id=3002, first_name="Б", started_at=kyiv(12, 5)),
            TgUser(tg_user_id=3003, first_name="В", started_at=kyiv(11, 1)),
            TgUser(tg_user_id=3004, first_name="Г", started_at=kyiv(10, 20), blocked_at=kyiv(12, 3)),
            TgUser(tg_user_id=HEAD, first_name="Головна", started_at=kyiv(12, 2)),  # працівник: не пацієнт
            PatientLink(patient_id="p1", tg_user_id=3001, status="confirmed", source="phone"),
        ])
        s.add_all([
            Event(name="bot.tap", at=kyiv(12, 1), tg_user_id=3001, props={"btn": "m", "a": "book"}),
            Event(name="bot.tap", at=kyiv(12, 2), tg_user_id=3001, props={"btn": "m", "a": "visits"}),
            Event(name="bot.msg", at=kyiv(12, 5), tg_user_id=3002, props={"kind": "text"}),
            Event(name="bot.tap", at=kyiv(12, 2), tg_user_id=HEAD, props={"btn": "m", "a": "about"}),
            Event(name="booking.request", at=kyiv(12, 1), tg_user_id=3001, props={"kind": "doctor", "doctor": DOCTOR, "via": "call"}),
            Event(name="booking.request", at=kyiv(12, 5), tg_user_id=3002, props={"kind": "consult", "via": "chat"}),
            Event(name="call.mark", at=kyiv(12, 2), staff_id=admin_id, visit_id="v1", props={"result": "ok", "prev": "none"}),
            Event(name="call.mark", at=kyiv(12, 3), staff_id=admin_id, visit_id="v2", props={"result": "miss", "prev": "none"}),
            Event(name="task.action", at=kyiv(12, 3), staff_id=admin_id, props={"action": "done", "reason": "no_response", "via": "bot"}),
        ])

        def visit(vid: str, pid: str, when: datetime, status: str) -> CcVisit:
            return CcVisit(visit_id=vid, patient_id=pid, doctor_name=DOCTOR, status=status, start_at=when,
                           end_at=when, fingerprint=f"f-{vid}")
        s.add_all([
            visit("v1", "p1", kyiv(12, 3), "VISITED"),
            visit("v2", "p2", kyiv(12, 4), "DID_NOT_COME"),
            visit("v3", "p1", kyiv(12, 6), "CANCELLED"),
            visit("v4", "p3", kyiv(11, 1), "VISITED"),
            CancelReason(visit_id="v3", reason="price", version=1),
        ])

        def reminder(vid: str, tg: int, created: datetime, status: str, response: str | None = None,
                     responded: datetime | None = None) -> Reminder:
            return Reminder(visit_id=vid, patient_id="p", tg_user_id=tg, kind="auto", fingerprint="f", visit_start_at=created,
                            status=status, response=response, responded_at=responded, created_at=created)
        s.add_all([
            reminder("v1", 3001, kyiv(12, 1, 10), "sent", "confirm", kyiv(12, 1, 12)),
            reminder("v2", 3002, kyiv(12, 2, 10), "no_response"),
            Survey(visit_id="v1", patient_id="p1", doctor_name=DOCTOR, visit_start_at=kyiv(12, 3), tg_user_id=3001,
                   invited_at=kyiv(12, 3, 14), csat=5, nps=10, completed_at=kyiv(12, 3, 15)),
            Survey(visit_id="v5", patient_id="p2", doctor_name=DOCTOR, visit_start_at=kyiv(12, 4), tg_user_id=3002,
                   invited_at=kyiv(12, 4, 14)),
            Order(number="BD-1", request_id="r1", first_name="Тест", phone="+380000000000", delivery="nova_poshta",
                  payment="prepayment", items=[{"code": "000076", "title": "Паста", "price_kop": 25000, "quantity": 2}],
                  total_kop=50000, created_at=kyiv(12, 2)),
        ])
        dialog = SupportDialog(tg_user_id=3001)
        s.add(dialog)
        await s.flush()
        s.add_all([
            SupportEvent(dialog_id=dialog.id, kind="opened", created_at=kyiv(12, 1, 10)),
            SupportEvent(dialog_id=dialog.id, kind="first_response", created_at=kyiv(12, 1, 10, 10), meta={"seconds": 600}),
            SupportEvent(dialog_id=dialog.id, kind="first_response", created_at=kyiv(12, 2, 10, 30), meta={"seconds": 1800}),
            # Субота 20:00 — клініка вже не працює: окрема медіана
            SupportEvent(dialog_id=dialog.id, kind="reopened", created_at=kyiv(12, 5, 20)),
            SupportEvent(dialog_id=dialog.id, kind="first_response", created_at=kyiv(12, 5, 21), meta={"seconds": 3600}),
            SupportMessage(dialog_id=dialog.id, direction="out", staff_id=admin_id, text="…", request_id="k1", created_at=kyiv(12, 1, 10, 10)),
            SupportMessage(dialog_id=dialog.id, direction="out", staff_id=admin_id, text="…", created_at=kyiv(12, 2, 10, 30)),
            # з групи з гілками — не панель
            SupportMessage(dialog_id=dialog.id, direction="out", staff_id=admin_id, text="…", request_id="tg:-100:5",
                           created_at=kyiv(12, 2, 11)),
        ])


async def test_only_head_sees_statistics(env, admin, head):
    assert (await admin.get("stats")).status_code == 403
    assert (await head.get("stats")).status_code == 200


async def test_period_is_checked(env, head):
    for params in ({"from": "2026-12-05", "to": "2026-12-01"}, {"to": "2026-12-08"},
                   {"from": "2025-01-01", "to": "2026-12-07"}):
        res = await head.get("stats", params=params)
        assert (res.status_code, res.json()["detail"]) == (400, "period")


async def test_every_number_on_made_up_data(env, head):
    await seed()
    data = await stats(head)
    assert (data["from"], data["to"], data["prevFrom"], data["prevTo"]) == ("2026-11-08", "2026-12-07", "2026-10-09", "2026-11-07")
    k = {name: (v["value"], v["prev"]) for name, v in data["kpis"].items()}
    assert k["newUsers"] == (2, 2)  # працівник не рахується
    assert k["activeUsers"] == (2, 0) and k["bookings"] == (2, 0)
    assert k["coverage"] == (50.0, 0.0)  # p1 з ботом, p2 без; скасований візит не рахується
    assert k["selfConfirmed"] == (50.0, None)
    assert k["noShow"] == (50.0, 0.0)
    assert k["csat"] == (100.0, None) and k["nps"] == (100.0, None)
    assert k["dialogs"] == (2, 0) and k["firstResponse"] == (1200.0, None)
    assert k["orders"] == (1, 0) and k["revenue"] == (500, 0)

    assert data["acquisition"] == {"blocked": 1, "sources": [
        {"label": "Instagram (тест)", "category": "organic", "new": 1, "linked": 1, "booked": 1},
        {"label": "Невідомо", "category": "unknown", "new": 1, "linked": 0, "booked": 1},
    ]}
    bot = data["bot"]
    assert bot["menu"] == [{"label": "Записатися на прийом", "n": 1}, {"label": "Мої візити", "n": 1}]
    assert bot["bookingDoctors"] == [{"label": DOCTOR, "n": 1}, {"label": "Консультація: допомогти обрати", "n": 1}]
    assert bot["bookingVia"] == {"call": 1, "chat": 1} and (bot["visitPatients"], bot["linkedPatients"]) == (2, 1)

    v = data["visits"]
    assert (v["reminded"], v["noAnswer"], v["responseHours"]) == (2, 1, 2.0)
    assert v["answers"] == {"confirm": 1, "reschedule": 0, "cancel": 0, "call_me": 0}
    assert v["calls"] == {"marks": 2, "visits": 2, "missed": 1}
    assert v["noShow"] == {"withBot": {"visits": 1, "missed": 0}, "withoutBot": {"visits": 1, "missed": 1}}

    assert data["cancels"] == {"visits": 3, "cancelled": 1, "moved": 0, "withReason": 1, "movedWithReason": 0,
                               "reasons": [{"label": "Вартість", "n": 1}], "movedReasons": [],
                               "doctors": [{"name": DOCTOR, "visits": 3, "cancelled": 1, "moved": 0}]}

    assert data["quality"] == {"invited": 2, "completed": 1, "answers": 1,
                               "doctors": [{"name": DOCTOR, "n": 1, "csat": 100.0, "nps": 100.0}]}
    assert data["support"] == {"dialogs": 2, "newPatients": 1, "repeat": 1, "firstResponseWork": 1200.0,
                               "firstResponseOff": 3600.0, "late": 1, "answered": 3, "slaMinutes": 20}
    assert data["shop"] == {"orders": 1, "revenue": 500, "delivery": {"nova_poshta": 1}, "payment": {"prepayment": 1},
                            "top": [{"label": "Паста", "qty": 2, "sum": 500}]}
    admin_row = next(r for r in data["team"] if r["calls"])
    assert (admin_row["replies"], admin_row["calls"], admin_row["tasks"], admin_row["panelShare"]) == (3, 2, 1, 50.0)

    day = next(r for r in data["trend"] if r["d"] == "2026-12-01")
    assert (data["bucket"], len(data["trend"])) == ("day", 30)
    assert day == {"d": "2026-12-01", "newUsers": 1, "dialogs": 1, "bookings": 1, "activeUsers": 1}
    assert data["eventsSince"] == "2026-12-01"


async def test_long_period_goes_by_weeks(env, head):
    data = await stats(head, **{"from": "2026-09-08", "to": "2026-12-07"})
    assert data["bucket"] == "week" and data["trend"][0]["d"] == "2026-09-07" and data["trend"][-1]["d"] == "2026-12-07"
    assert len(data["trend"]) == 14


async def test_a_tap_in_the_bot_reaches_the_screen(env, head):
    await feed(env, cb_update(PATIENT, "m:about"))
    data = await stats(head)
    assert data["kpis"]["activeUsers"]["value"] == 1
    assert data["bot"]["menu"] == [{"label": "Про клініку", "n": 1}]
    assert data["eventsSince"] == "2026-12-07"


async def test_same_numbers_give_304(env, head):
    first = await head.get("stats")
    again = await head.get("stats", headers={"If-None-Match": first.headers["ETag"]})
    assert again.status_code == 304

# ruff: noqa: F811 — фікстури admin і head спільні з test_panel_dialogs
"""«Дзвінки» у вебпанелі: кому дзвонити, результат дзвінка без тихого перезапису, «Підтверджено» в ClinicCards, черга дзвінків."""
from __future__ import annotations

from datetime import date, datetime, timedelta

from sqlalchemy import select

from app.clock import now_utc
from app.db.models import CallMark, CallTask, CancelReason, CcPatient, CcVisit, Event, Reminder
from app.db.session import session_scope
from app.services import calls, reminders, runtime, sync
from app.services.visits import on_day
from app.tg.callbacks import RemCb
from tests.conftest import PATIENT, cb_update, feed, link_demo_patient
from tests.test_panel_dialogs import admin, head, state  # noqa: F401

TOMORROW = "2026-12-08"


async def day(client, when: str = TOMORROW) -> list[dict]:
    res = await client.get("calls", params={"day": when})
    assert res.status_code == 200
    return res.json()["rows"]


async def row(client, visit: str = "demo-v1") -> dict:
    return next(r for r in await day(client) if r["visit"] == visit)


async def mark(client, result: str | None, seen: int, visit: str = "demo-v1", **extra):
    return await client.post(f"calls/{visit}/mark", json={"result": result, "seen": seen, **extra})


async def send_reminder(env) -> Reminder:
    async with session_scope() as s:
        await reminders.send_reminder(s, env["bot"], env["cc"], await s.get(CcVisit, "demo-v1"), kind="manual", sent_by=1002)
        return await s.scalar(select(Reminder))


async def add_visit(visit_id: str, patient_id: str, name: str, phone: str, hour: int, status: str = "PLANNED") -> None:
    async with session_scope() as s:
        s.add(CcPatient(patient_id=patient_id, lastname=name.split()[1], firstname=name.split()[0], phone=phone))
        start = datetime.fromisoformat(f"{TOMORROW}T{hour:02d}:00:00+02:00")
        s.add(CcVisit(visit_id=visit_id, patient_id=patient_id, doctor_id="d2", doctor_name="Вигаданий Максим Юрійович",
                      status=status, start_at=start, end_at=start + timedelta(minutes=30), title="Консультація", fingerprint=f"f-{visit_id}"))


async def settle(env, frozen_time) -> int:
    frozen_time.shift(calls.SETTLE_AFTER + timedelta(seconds=1))
    return await calls.settle_due(env["bot"], env["cc"])


async def test_tomorrow_lists_who_to_call_and_why(env, admin):
    await link_demo_patient()
    res = await admin.get("calls")  # без дати — завтра
    body = res.json()
    assert (body["day"], body["today"]) == (TOMORROW, "2026-12-07")
    [r] = body["rows"]
    assert (r["kind"], r["reason"], r["linked"], r["mark"], r["version"], r["needCc"]) == ("todo", "no_reminder", True, None, 0, False)
    assert r["patient"]["phones"] == ["380000000000"] and r["doctor"] == "Окружко Анна Сергіївна"
    assert (await state(admin))["callsLeft"] == 1
    # Незмінний список коштує панелі лише 304
    again = await admin.get("calls", params={"day": TOMORROW}, headers={"If-None-Match": res.headers["ETag"]})
    assert again.status_code == 304


async def test_reason_follows_reminder_and_bot_confirm_needs_no_call(env, admin):
    await link_demo_patient()
    rem = await send_reminder(env)
    assert (await row(admin))["reason"] == "waiting"
    await feed(env, cb_update(PATIENT, RemCb(r=rem.id, a="c").pack()))
    r = await row(admin)
    # Запис у ClinicCards вимкнено: дзвонити не треба, але статус там ще треба змінити
    assert (r["kind"], r["confirmedBy"], r["reason"], r["needCc"]) == ("confirmed", "bot", None, True)
    assert (await state(admin))["callsLeft"] == 0


async def test_patient_without_bot_and_cancelled_visits(env, admin):
    await link_demo_patient()
    await add_visit("v-x", "p-x", "Тарас Демонстраційний", "380000000002", 12)
    await add_visit("v-c", "p-c", "Дарина Умовна", "380000000003", 13, status="CANCELLED")
    rows = {r["visit"]: r for r in await day(admin)}
    assert rows["v-x"]["reason"] == "not_connected" and not rows["v-x"]["linked"]
    assert "v-c" not in rows  # скасований без дзвінка — дзвонити нікому


async def test_mark_change_and_undo_without_silent_overwrite(env, admin, head):
    await link_demo_patient()
    res = await mark(admin, "miss", 0)
    assert res.status_code == 200 and res.json() == {"version": 1}
    r = await row(admin)
    assert (r["kind"], r["mark"]["result"], r["mark"]["staffId"], r["needCc"]) == ("done", "miss", admin.staff_id, True)
    assert (await state(admin))["callsLeft"] == 0
    # Колега бачив старий рядок — його натискання не перезапише відмітку
    stale = await mark(head, "ok", 0)
    assert (stale.status_code, stale.json()["detail"]) == (409, "changed")
    assert (await mark(admin, None, 1)).json() == {"version": 2}  # «Скасувати» в тості
    r = await row(admin)
    assert (r["kind"], r["mark"], r["version"]) == ("todo", None, 2)
    async with session_scope() as s:
        assert (await s.get(CallMark, "demo-v1")).pending is False  # знята відмітка нічого не змінює


async def test_comment_is_kept_with_result(env, admin):
    await link_demo_patient()
    await mark(admin, "move", 0, comment="  Просить на п'ятницю  ")
    assert (await row(admin))["mark"]["comment"] == "Просить на п'ятницю"
    await mark(admin, "move", 1)  # без коментаря в запиті — лишається як був
    assert (await row(admin))["mark"]["comment"] == "Просить на п'ятницю"


async def test_confirmed_goes_to_cliniccards_after_undo_window(env, admin, frozen_time):
    await link_demo_patient()
    runtime._cache["cliniccards_write_enabled"] = True
    async with session_scope() as s:
        s.add(CallTask(patient_id="demo-1", visit_id="demo-v1", reason="no_response"))
    await mark(admin, "ok", 0)
    r = await row(admin)
    assert (r["ccPending"], r["needCc"]) == (True, False)
    assert await calls.settle_due(env["bot"], env["cc"]) == 0  # ще можна скасувати
    assert env["cc"].status_writes == []
    assert await settle(env, frozen_time) == 1
    assert env["cc"].status_writes == [("demo-v1", "CONFIRMED")]
    async with session_scope() as s:
        task = await s.scalar(select(CallTask))
        mark_row = await s.get(CallMark, "demo-v1")
    assert task.status == "done" and task.outcome.startswith("Дзвінок: Підтверджено")
    assert (mark_row.pending, mark_row.cc_result) == (False, "ok")
    assert await calls.settle_due(env["bot"], env["cc"]) == 0  # удруге не пише


async def test_confirmed_with_cc_writes_off_asks_to_change_by_hand(env, admin, frozen_time):
    await link_demo_patient()
    await mark(admin, "ok", 0)
    await settle(env, frozen_time)
    assert env["cc"].status_writes == []
    r = await row(admin)
    assert (r["ccPending"], r["needCc"]) == (False, True)


async def test_undo_within_window_has_no_effects(env, admin, frozen_time):
    await link_demo_patient()
    runtime._cache["cliniccards_write_enabled"] = True
    await mark(admin, "ok", 0)
    await mark(admin, None, 1)
    assert await settle(env, frozen_time) == 0
    assert env["cc"].status_writes == []


async def test_colleague_on_the_phone_blocks_marks_for_a_while(env, admin, head, frozen_time):
    await link_demo_patient()
    assert (await admin.post("calls/demo-v1/calling")).status_code == 200
    r = await row(head)
    assert r["calling"]["staffId"] == admin.staff_id
    busy = await mark(head, "miss", r["version"])
    assert (busy.status_code, busy.json()["detail"]) == (409, "calling")
    assert (await head.post("calls/demo-v1/calling")).status_code == 409
    frozen_time.shift(calls.CALLING_FOR)
    assert (await row(head))["calling"] is None
    assert (await mark(head, "miss", r["version"])).status_code == 200


async def test_own_call_does_not_block_and_mark_ends_it(env, admin):
    await link_demo_patient()
    await admin.post("calls/demo-v1/calling")
    r = await row(admin)
    assert (await mark(admin, "miss", r["version"])).status_code == 200
    assert (await row(admin))["calling"] is None


async def test_shared_phone_and_done_rows_are_kept(env, admin):
    await link_demo_patient()
    await add_visit("v-m", "p-m", "Марія Вигадана", "380000000001", 9)
    await add_visit("v-s", "p-s", "Софія Вигадана", "380000000001", 10)
    await mark(admin, "cancel", 0, visit="v-s")
    async with session_scope() as s:
        (await s.get(CcVisit, "v-s")).status = "CANCELLED"  # адміністратор скасував у ClinicCards
    rows = {r["visit"]: r for r in await day(admin)}
    assert rows["v-m"]["patient"]["phones"] == rows["v-s"]["patient"]["phones"]
    assert (rows["v-s"]["kind"], rows["v-s"]["needCc"], rows["v-s"]["statusLabel"]) == ("done", False, "Скасовано")


async def test_called_visits_do_not_return_to_the_call_queue(env, admin):
    await link_demo_patient()
    await add_visit("v-x", "p-x", "Тарас Демонстраційний", "380000000002", 12)
    await mark(admin, "miss", 0, visit="v-x")
    async with session_scope() as s:
        created = await reminders.not_connected_tomorrow(s, await on_day(s, date(2026, 12, 8)))
    assert created == 0


async def test_bad_requests(env, admin):
    await link_demo_patient()
    assert (await admin.get("calls", params={"day": "2027-12-01"})).status_code == 400
    assert (await mark(admin, "miss", 0, visit="nope")).status_code == 404
    assert (await mark(admin, "maybe", 0)).status_code == 422
    no_header = await admin.post("calls/demo-v1/mark", json={"result": "ok", "seen": 0}, headers={"X-Panel": ""})
    assert no_header.status_code == 403


async def test_tasks_same_rules_as_in_bot(env, admin, head):
    await link_demo_patient()
    rem = await send_reminder(env)
    await feed(env, cb_update(PATIENT, RemCb(r=rem.id, a="call").pack()))
    [task] = (await admin.get("calls/tasks")).json()["tasks"]
    assert (task["reason"], task["status"], task["patient"]["name"]) == ("call_me", "open", "Демо Пацієнт")
    assert task["visit"]["doctor"] == "Окружко Анна Сергіївна"
    assert (await head.post(f"calls/tasks/{task['id']}/take")).status_code == 200
    taken = await admin.post(f"calls/tasks/{task['id']}/done")
    assert (taken.status_code, taken.json()["detail"]) == (409, "taken")
    assert (await admin.post(f"calls/tasks/{task['id']}/grab")).status_code == 200
    assert (await admin.post(f"calls/tasks/{task['id']}/done")).status_code == 200
    handled = await head.post(f"calls/tasks/{task['id']}/dismiss")
    assert (handled.status_code, handled.json()["detail"]) == (409, "handled")
    [done] = (await admin.get("calls/tasks", params={"state": "done"})).json()["tasks"]
    assert (done["status"], done["assigneeId"]) == ("done", admin.staff_id)
    assert (await admin.get("calls/tasks")).json()["tasks"] == []
    assert (await admin.post("calls/tasks/999/take")).status_code == 404


# ---------------------------------------------------------------- «Скасування»: причина одним натисканням
async def cancelled(client, days: int = 7) -> list[dict]:
    res = await client.get("calls/cancelled", params={"days": days})
    assert res.status_code == 200, res.text
    return res.json()["rows"]


async def give(client, reason: str | None, seen: int, visit: str = "v-c", **extra):
    return await client.post(f"calls/{visit}/reason", json={"reason": reason, "seen": seen, **extra})


async def test_sync_notices_the_moment_of_cancellation(env, admin, frozen_time):
    await link_demo_patient()
    assert await cancelled(admin) == [] and (await state(admin))["cancelsLeft"] == 0
    env["cc"].overrides["demo-v1"] = {"status": "CANCELLED"}
    await sync.sync_short(env["bot"])
    [r] = await cancelled(admin)
    now = int(now_utc().timestamp() * 1000)
    assert (r["visit"], r["kind"], r["noticedAt"], r["mark"], r["version"]) == ("demo-v1", "cancelled", now, None, 0)
    assert (await state(admin))["cancelsLeft"] == 1
    # Наступні синхронізації час не зсувають
    await give(admin, "illness", 0, "demo-v1")
    frozen_time.shift(timedelta(hours=1))
    await sync.sync_short(env["bot"])
    async with session_scope() as s:
        row = await s.get(CancelReason, "demo-v1")
        assert (row.reason, row.version, int(row.noticed_at.timestamp() * 1000)) == ("illness", 1, now)


async def test_reason_is_set_changed_and_removed_without_silent_overwrite(env, admin, head):
    await add_visit("v-c", "p-c", "Дарина Умовна", "380000000003", 13, status="CANCELLED")
    await add_visit("v-m", "p-m", "Олег Прикладний", "380000000004", 14, status="MOVED")
    await add_visit("v-p", "p-p", "Ніна Зразкова", "380000000005", 15)
    rows = {r["visit"]: r for r in await cancelled(admin)}
    assert {k: r["kind"] for k, r in rows.items()} == {"v-c": "cancelled", "v-m": "moved"}
    assert rows["v-c"]["noticedAt"] is None and rows["v-c"]["patient"]["phones"] == ["380000000003"]
    assert (await state(admin))["cancelsLeft"] == 1  # перенесений — не борг

    assert (await give(admin, "price", 0, comment="  дорого  ")).json() == {"version": 1}
    r = next(r for r in await cancelled(admin) if r["visit"] == "v-c")
    assert (r["mark"]["reason"], r["mark"]["comment"], r["mark"]["staffId"], r["version"]) == ("price", "дорого", admin.staff_id, 1)
    assert (await state(admin))["cancelsLeft"] == 0
    stale = await give(head, "illness", 0)
    assert (stale.status_code, stale.json()["detail"]) == (409, "changed")
    await give(admin, "plans", 1)  # без коментаря в запиті він лишається
    assert next(r for r in await cancelled(admin) if r["visit"] == "v-c")["mark"]["comment"] == "дорого"
    assert (await give(admin, None, 2)).json() == {"version": 3}
    assert next(r for r in await cancelled(admin) if r["visit"] == "v-c")["mark"] is None

    for visit, reason, expected in (("v-p", "price", (409, "active")), ("nope", "price", (404, "visit")), ("v-c", "вигадана", (409, "reason"))):
        res = await give(admin, reason, 3, visit)
        assert (res.status_code, res.json()["detail"]) == expected
    async with session_scope() as s:
        props = [e.props for e in await s.scalars(select(Event).where(Event.name == "cancel.reason").order_by(Event.id))]
    assert props == [{"reason": "price", "prev": "none", "kind": "CANCELLED"}, {"reason": "plans", "prev": "price", "kind": "CANCELLED"},
                     {"reason": "none", "prev": "plans", "kind": "CANCELLED"}]


async def test_cancelled_list_period_order_and_hints(env, admin):
    await add_visit("v-c", "p-c", "Дарина Умовна", "380000000003", 13, status="CANCELLED")
    await add_visit("v-old", "p-old", "Олег Прикладний", "380000000004", 14, status="CANCELLED")
    await add_visit("v-late", "p-late", "Ніна Зразкова", "380000000005", 15, status="CANCELLED")
    await add_visit("v-gone", "p-gone", "Іван Макетний", "380000000006", 16, status="CANCELLED")
    async with session_scope() as s:
        for vid in ("v-old", "v-late"):
            v = await s.get(CcVisit, vid)
            v.start_at = v.end_at = now_utc() - timedelta(days=20)
        s.add(CancelReason(visit_id="v-late", noticed_at=now_utc() - timedelta(hours=1), version=0))  # візит давній, скасували щойно
        (await s.get(CcVisit, "v-gone")).missing_since = now_utc()
        s.add(CallTask(visit_id="v-c", patient_id="p-c", reason="cancel"))
        s.add(CallMark(visit_id="v-c", result="cancel", comment="Їде у відпустку", version=1, pending=False))
    rows = await cancelled(admin)
    assert [r["visit"] for r in rows] == ["v-late", "v-c"]
    assert (rows[1]["asked"], rows[1]["callNote"], rows[0]["asked"], rows[0]["callNote"]) == ("cancel", "Їде у відпустку", None, None)
    assert [r["visit"] for r in await cancelled(admin, 30)] == ["v-late", "v-c", "v-old"]
    assert (await admin.get("calls/cancelled", params={"days": 90})).json()["detail"] == "period"

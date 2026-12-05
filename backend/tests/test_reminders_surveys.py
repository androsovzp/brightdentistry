"""Нагадування з 4 кнопками, черга дзвінків, анкета після прийому."""
from __future__ import annotations

from datetime import timedelta

from sqlalchemy import func, select

from app.db.models import CallTask, CcVisit, Reminder, StaffNotification, Survey
from app.db.session import session_scope
from app.services import reminders, surveys, sync
from app.services.cliniccards import get_cc
from app.tg import texts
from app.tg.callbacks import RemCb, SurveyCb
from tests.conftest import OUTSIDER, PATIENT, cb_update, feed, link_demo_patient, msg_update


async def _send_manual(env, visit_id: str = "demo-v1") -> reminders.SendReport:
    async with session_scope() as s:
        visit = await s.get(CcVisit, visit_id)
        return await reminders.send_reminder(s, env["bot"], get_cc(), visit, kind="manual", sent_by=1002)


async def _reminder() -> Reminder:
    async with session_scope() as s:
        return await s.scalar(select(Reminder))


async def test_reminder_shows_visit_and_four_buttons(env):
    await link_demo_patient()
    report = await _send_manual(env)
    assert report.sent == 1 and not report.errors
    msg = env["tg"].sent(PATIENT)[-1]
    assert "Ортодонтична консультація" in msg.text and "Окружко Анна Сергіївна" in msg.text
    assert "8 грудня, вівторок" in msg.text and "10:00" in msg.text
    labels = [b.text for row in msg.reply_markup.inline_keyboard for b in row]
    assert labels == [texts.RM_CONFIRM, texts.RM_RESCHEDULE, texts.RM_CANCEL, texts.RM_CALL]
    again = await _send_manual(env)  # повторне надсилання не дублює
    assert again.sent == 0 and again.skipped == 1


async def test_double_press_call_me_creates_one_task_and_one_notification(env):
    await link_demo_patient()
    await _send_manual(env)
    r = await _reminder()
    data = RemCb(r=r.id, a="call").pack()
    await feed(env, cb_update(PATIENT, data))
    await feed(env, cb_update(PATIENT, data))
    async with session_scope() as s:
        tasks = (await s.scalars(select(CallTask))).all()
        notes = (await s.scalars(select(StaffNotification).where(StaffNotification.idem_key.like("call:%")))).all()
        rem = await s.get(Reminder, r.id)
    assert [t.reason for t in tasks] == ["call_me"]
    assert len(notes) == 1
    assert rem.response == "call_me"
    assert any(texts.RM_CALL_DONE in t for t in env["tg"].texts(PATIENT))


async def test_cancel_asks_then_back_then_confirm(env):
    await link_demo_patient()
    await _send_manual(env)
    r = await _reminder()
    await feed(env, cb_update(PATIENT, RemCb(r=r.id, a="x").pack()))
    assert any("Скасувати візит" in t and "10:00" in t for t in env["tg"].texts(PATIENT))
    await feed(env, cb_update(PATIENT, RemCb(r=r.id, a="back").pack()))
    async with session_scope() as s:
        assert (await s.get(Reminder, r.id)).response is None  # «Назад» нічого не надсилає
    await feed(env, cb_update(PATIENT, RemCb(r=r.id, a="xy").pack()))
    async with session_scope() as s:
        assert (await s.get(Reminder, r.id)).response == "cancel"
        assert await s.scalar(select(CallTask.reason)) == "cancel"


async def test_confirm_thanks_and_shows_in_reception(env):
    await link_demo_patient()
    await _send_manual(env)
    r = await _reminder()
    await feed(env, cb_update(PATIENT, RemCb(r=r.id, a="c").pack()))
    assert any("Дякуємо, що підтвердили візит" in t for t in env["tg"].texts(PATIENT))
    async with session_scope() as s:
        assert await reminders.reminder_summary(s, "demo-v1") == "Підтверджено"
        assert await s.scalar(select(func.count()).select_from(CallTask)) == 0


async def test_changed_visit_disables_buttons(env):
    await link_demo_patient()
    await _send_manual(env)
    r = await _reminder()
    async with session_scope() as s:
        start = (await s.get(CcVisit, "demo-v1")).start_at
    env["cc"].overrides["demo-v1"] = {"visit_start": start.replace(tzinfo=None) + timedelta(hours=2, minutes=0) + timedelta(hours=2),
                                      "visit_end": start.replace(tzinfo=None) + timedelta(hours=5)}
    await feed(env, cb_update(PATIENT, RemCb(r=r.id, a="c").pack()))
    async with session_scope() as s:
        rem = await s.get(Reminder, r.id)
    assert rem.status == "stale" and rem.response is None
    assert texts.RM_STALE in env["tg"].texts(PATIENT)


async def test_sync_marks_reminder_stale_after_cancellation(env):
    await link_demo_patient()
    await _send_manual(env)
    env["cc"].overrides["demo-v1"] = {"status": "CANCELLED"}
    await sync.sync_short(env["bot"])
    assert (await _reminder()).status == "stale"
    assert any(type(q).__name__ == "EditMessageReplyMarkup" for q in env["tg"].requests)


async def test_no_answer_by_deadline_goes_to_call_queue(env, frozen_time):
    await link_demo_patient()
    await _send_manual(env)
    frozen_time.shift(timedelta(hours=5))
    async with session_scope() as s:
        created = await reminders.process_deadlines(s, env["bot"])
    assert created == 1
    async with session_scope() as s:
        assert await s.scalar(select(CallTask.reason)) == "no_response"
        assert (await s.scalar(select(Reminder))).status == "no_response"


async def test_pilot_allowlist_blocks_other_accounts(env):
    await link_demo_patient(OUTSIDER)
    report = await _send_manual(env)
    assert report.sent == 0 and any("PATIENT_SEND_ALLOWLIST" in e for e in report.errors)
    async with session_scope() as s:
        assert await s.scalar(select(CallTask.reason)) == "undelivered"  # резервна черга дзвінків


async def test_auto_reminders_pick_linked_visits_in_window(env):
    await link_demo_patient()
    async with session_scope() as s:
        due = await reminders.due_auto(s)
    assert [v.visit_id for v in due] == ["demo-v1"]


# ---------------------------------------------------------------- анкета
async def _invite(env) -> Survey:
    async with session_scope() as s:
        visit = await s.get(CcVisit, "demo-v2")
        survey, error = await surveys.invite(s, env["bot"], visit)
        assert error is None
        return survey


async def test_survey_due_after_visited_and_delay(env):
    await link_demo_patient()
    async with session_scope() as s:
        assert [v.visit_id for v in await surveys.due(s)] == ["demo-v2"]


async def test_survey_full_flow_and_single_invite(env):
    await link_demo_patient()
    survey = await _invite(env)
    async with session_scope() as s:
        _, error = await surveys.invite(s, env["bot"], await s.get(CcVisit, "demo-v2"))
    assert error and "уже надсилали" in error
    sid = survey.id
    await feed(env, cb_update(PATIENT, SurveyCb(s=sid, a="start").pack()))
    assert any(texts.SURVEY_Q1.split("\n")[0] in t for t in env["tg"].texts(PATIENT))
    await feed(env, cb_update(PATIENT, SurveyCb(s=sid, a="c", v=5).pack()))
    await feed(env, msg_update(PATIENT, "Дуже уважні лікарі"))
    await feed(env, cb_update(PATIENT, SurveyCb(s=sid, a="n", v=9).pack()))
    await feed(env, cb_update(PATIENT, SurveyCb(s=sid, a="skip", v=2).pack()))
    async with session_scope() as s:
        done = await s.get(Survey, sid)
    assert (done.csat, done.csat_comment, done.nps, done.nps_comment) == (5, "Дуже уважні лікарі", 9, None)
    assert done.completed_at is not None and done.doctor_name == "Окружко Анна Сергіївна"
    assert texts.SURVEY_THANKS in env["tg"].texts(PATIENT)
    await feed(env, cb_update(PATIENT, SurveyCb(s=sid, a="start").pack()))
    assert texts.SURVEY_ALREADY in env["tg"].texts(PATIENT)


async def test_report_csat_nps():
    assert surveys.csat_pct([5, 4, 3, 1]) == 50.0
    assert surveys.nps([10, 9, 8, 6, 0]) == 0.0
    assert surveys.nps([10, 10, 7]) == 66.7
    assert surveys.csat_pct([]) is None


async def test_report_filters_by_doctor(env):
    await link_demo_patient()
    survey = await _invite(env)
    async with session_scope() as s:
        row = await s.get(Survey, survey.id)
        row.csat, row.nps = 4, 10
        from app.clock import now_utc

        row.completed_at = now_utc()
    async with session_scope() as s:
        rep = await surveys.build_report(s, "Окружко Анна Сергіївна", "today", "7")
        other = await surveys.build_report(s, "Інший Лікар")
    assert rep.count == 1 and rep.csat == 100.0 and rep.nps == 100.0
    assert other.count == 0


async def test_catch_up_sync_runs_once_after_start(env):
    from app.jobs import scheduler
    from app.tg import dispatcher

    dispatcher.set_bot(env["bot"])
    assert await scheduler.job_catch_up() == ["horizon", "patients"]  # після старту / зміни режиму — одразу
    async with session_scope() as s:
        assert await s.get(CcVisit, "demo-v1") is not None
    assert await scheduler.job_catch_up() == []  # свіжі запуски вже є — нічого не повторює

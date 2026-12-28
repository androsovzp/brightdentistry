"""Нагадування («Підтверджую» / «Потрібно перенести»), статуси в ClinicCards, черга дзвінків, анкета після прийому."""
from __future__ import annotations

from datetime import datetime, timedelta

from sqlalchemy import func, select

from app.config import get_settings
from app.db.models import AppSetting, CallTask, CcVisit, Reminder, StaffNotification, Survey
from app.db.session import session_scope
from app.services import reminders, runtime, surveys, sync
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


async def test_reminder_shows_date_time_doctor_and_two_buttons(env):
    await link_demo_patient()
    report = await _send_manual(env)
    assert report.sent == 1 and not report.errors
    msg = env["tg"].sent(PATIENT)[-1]
    assert "Окружко Анна Сергіївна" in msg.text
    assert "8 грудня, вівторок" in msg.text and "10:00" in msg.text
    labels = [b.text for row in msg.reply_markup.inline_keyboard for b in row]
    assert labels == [texts.RM_CONFIRM, texts.RM_RESCHEDULE]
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
        # Тест на своїх не лишає слідів: ні рядка нагадування (інакше після пілоту воно б не пішло), ні завдання в черзі
        assert await s.scalar(select(Reminder)) is None and await s.scalar(select(CallTask)) is None
        assert await reminders.due_auto(s) == [] and await surveys.due(s) == []
        _, error = await surveys.invite(s, env["bot"], await s.get(CcVisit, "demo-v2"))
        assert "PATIENT_SEND_ALLOWLIST" in error and await s.scalar(select(Survey)) is None


async def test_reminder_goes_out_after_pilot_ends(env, monkeypatch):
    from app.config import get_settings

    await link_demo_patient(OUTSIDER)
    await _send_manual(env)
    monkeypatch.setenv("PATIENT_SEND_RESTRICTED", "false")
    get_settings.cache_clear()
    assert (await _send_manual(env)).sent == 1


async def test_menu_after_answer_keeps_visit_details_in_chat(env):
    await link_demo_patient()
    await _send_manual(env)
    r = await _reminder()
    await feed(env, cb_update(PATIENT, RemCb(r=r.id, a="c").pack()))
    edit = [q for q in env["tg"].requests if type(q).__name__ == "EditMessageText"][-1]
    button = edit.reply_markup.inline_keyboard[0][0]
    assert button.text == texts.MENU_BUTTON
    edits = sum(type(q).__name__ == "EditMessageText" for q in env["tg"].requests)
    await feed(env, cb_update(PATIENT, button.callback_data))
    assert sum(type(q).__name__ == "EditMessageText" for q in env["tg"].requests) == edits  # текст візиту не затерто
    assert env["tg"].sent(PATIENT)[-1].text == texts.MENU_TITLE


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


async def _due() -> list[str]:
    async with session_scope() as s:
        return [v.visit_id for v in await surveys.due(s)]


async def test_survey_next_morning_when_visit_closed_late(env, frozen_time):
    """Візит 7 грудня закрили лише наступного ранку: анкета — з 10:00 до 21:00 того дня і не пізніше."""
    await link_demo_patient()
    async with session_scope() as s:
        (await s.get(CcVisit, "demo-v2")).status = "PLANNED"
    assert await _due() == []

    def at(day: int, hour: int, minute: int = 0) -> None:
        frozen_time.move_to(datetime(2026, 12, day, hour, minute, tzinfo=get_settings().tz))

    at(8, 11)
    assert await _due() == []  # ще не закрито
    # Закрили наступного ранку: дізнаємося про це з короткої синхронізації
    start = datetime(2026, 12, 7, 8, 0)
    env["cc"].overrides["demo-v2"] = {"status": "VISITED", "visit_start": start, "visit_end": start + timedelta(minutes=45)}
    at(8, 9, 50)
    await sync.sync_short(env["bot"])
    assert await _due() == []  # зарано
    at(8, 10)
    assert await _due() == ["demo-v2"]
    at(8, 21)
    assert await _due() == []
    at(9, 10)
    assert await _due() == []  # позавчорашнє не наздоганяємо
    at(8, 12)
    await _invite(env)
    assert await _due() == []  # одна анкета на візит


async def test_late_surveys_skip_visits_before_switch_on(env, frozen_time):
    """Анкети ввімкнули чи бот відкрили після візиту — за вчорашні візити нікому не пишемо."""
    await link_demo_patient()
    tz = get_settings().tz
    for key, value in (("surveys_enabled", True), ("patient_send_restricted", False)):
        async with session_scope() as s:
            await runtime.put(s, key, value, 1001)
        frozen_time.move_to(datetime(2026, 12, 8, 10, 0, tzinfo=tz))
        assert await _due() == []
        frozen_time.move_to(datetime(2026, 12, 7, 11, 0, tzinfo=tz))
        assert await _due() == ["demo-v2"]  # того ж дня — як і раніше
        async with session_scope() as s:  # увімкнено задовго до візиту
            (await s.get(AppSetting, key)).updated_at -= timedelta(days=3)
        frozen_time.move_to(datetime(2026, 12, 8, 10, 0, tzinfo=tz))
        assert await _due() == ["demo-v2"]
        frozen_time.move_to(datetime(2026, 12, 7, 11, 0, tzinfo=tz))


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


async def test_stale_survey_comment_state_expires_and_text_goes_to_care(env, frozen_time):
    from app.db.models import SupportDialog

    await link_demo_patient()
    survey = await _invite(env)
    await feed(env, cb_update(PATIENT, SurveyCb(s=survey.id, a="start").pack()))
    await feed(env, cb_update(PATIENT, SurveyCb(s=survey.id, a="c", v=4).pack()))  # бот питає коментар
    frozen_time.shift(timedelta(hours=3))
    await feed(env, msg_update(PATIENT, "Хочу записати дитину"))
    async with session_scope() as s:
        done = await s.get(Survey, survey.id)
        dialog = await s.scalar(select(SupportDialog).where(SupportDialog.tg_user_id == PATIENT))
    assert done.csat_comment is None and dialog is not None  # питання потрапило у відділ турботи


async def test_survey_back_lets_patient_change_rating(env):
    await link_demo_patient()
    sid = (await _invite(env)).id

    async def press(a: str, v: int = 0):
        await feed(env, cb_update(PATIENT, SurveyCb(s=sid, a=a, v=v).pack()))
        return [q for q in env["tg"].requests if type(q).__name__ == "EditMessageText"][-1]

    def back(screen) -> str:
        return next(b.callback_data for row in screen.reply_markup.inline_keyboard for b in row if b.text == texts.BTN_BACK)

    await press("start")
    screen = await press("c", 2)
    assert back(screen) == SurveyCb(s=sid, a="back", v=1).pack()
    assert (await press("back", 1)).text == texts.SURVEY_Q1
    await press("c", 5)
    screen = await press("skip", 1)
    assert back(screen) == SurveyCb(s=sid, a="back", v=2).pack()
    assert texts.SURVEY_Q1_COMMENT in (await press("back", 2)).text
    await press("skip", 1)
    await press("n", 3)
    assert (await press("back", 3)).text == texts.SURVEY_Q2
    await press("n", 10)
    await press("skip", 2)
    async with session_scope() as s:
        done = await s.get(Survey, sid)
    assert (done.csat, done.nps) == (5, 10) and done.completed_at is not None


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


# ---------------------------------------------------------------- ТЗ v2: 48/24 год і статуси в ClinicCards
def _enable_cc_writes(monkeypatch) -> None:
    from app.config import get_settings

    monkeypatch.setenv("CLINICCARDS_WRITE_ENABLED", "true")
    get_settings.cache_clear()


async def _visit_status(visit_id: str = "demo-v1") -> str:
    async with session_scope() as s:
        return (await s.get(CcVisit, visit_id)).status


def _move_demo_visit(env, day: int, hour: int) -> None:

    start = datetime(2026, 12, day, hour, 0)
    env["cc"].overrides["demo-v1"] = {"visit_start": start, "visit_end": start + timedelta(minutes=45)}


async def test_auto_reminder_window_is_48h(env):
    # Зараз понеділок 11:00 за Києвом
    _move_demo_visit(env, 9, 12)  # середа 12:00 — за 49 год: ще рано
    await link_demo_patient()
    async with session_scope() as s:
        assert await reminders.due_auto(s) == []
    _move_demo_visit(env, 9, 10)  # середа 10:00 — за 47 год: час нагадати
    await sync.sync_short(env["bot"])
    async with session_scope() as s:
        assert [v.visit_id for v in await reminders.due_auto(s)] == ["demo-v1"]


async def test_deadline_is_24h_before_visit(env):
    _move_demo_visit(env, 9, 10)
    await link_demo_patient()
    await _send_manual(env)
    async with session_scope() as s:
        visit = await s.get(CcVisit, "demo-v1")
        rem = await s.scalar(select(Reminder))
        assert rem.deadline_at == visit.start_at - timedelta(hours=24)


async def test_confirm_sets_confirmed_in_cliniccards(env, monkeypatch):
    _enable_cc_writes(monkeypatch)
    await link_demo_patient()
    await _send_manual(env)
    r = await _reminder()
    await feed(env, cb_update(PATIENT, RemCb(r=r.id, a="c").pack()))
    assert env["cc"].status_writes == [("demo-v1", "CONFIRMED")]
    assert await _visit_status() == "CONFIRMED"


async def test_no_cc_writes_when_disabled(env):
    await link_demo_patient()
    await _send_manual(env)
    r = await _reminder()
    await feed(env, cb_update(PATIENT, RemCb(r=r.id, a="c").pack()))
    assert env["cc"].status_writes == []


async def test_no_answer_keeps_cc_status_then_late_confirm_leaves_queue(env, frozen_time, monkeypatch):
    """Рішення клініки: без відповіді статус у CC не чіпаємо — «Не додзвонилися» ставить адміністратор після дзвінка."""
    _enable_cc_writes(monkeypatch)
    await link_demo_patient()
    await _send_manual(env)
    r = await _reminder()
    frozen_time.shift(timedelta(hours=5))
    async with session_scope() as s:
        assert await reminders.process_deadlines(s, env["bot"]) == 1
    assert env["cc"].status_writes == []
    # Пацієнт підтвердив після дедлайну, але до дзвінка → виходить із черги, статус «Підтверджено»
    await feed(env, cb_update(PATIENT, RemCb(r=r.id, a="c").pack()))
    async with session_scope() as s:
        task = await s.scalar(select(CallTask))
    assert task.reason == "no_response" and task.status == "done"
    assert env["cc"].status_writes[-1] == ("demo-v1", "CONFIRMED")


async def test_no_answer_status_can_be_enabled(env, frozen_time, monkeypatch):
    monkeypatch.setenv("CC_STATUS_NO_ANSWER", "NOT_CONFIRMED")
    _enable_cc_writes(monkeypatch)
    await link_demo_patient()
    await _send_manual(env)
    frozen_time.shift(timedelta(hours=5))
    async with session_scope() as s:
        assert await reminders.process_deadlines(s, env["bot"]) == 1
    assert env["cc"].status_writes == [("demo-v1", "NOT_CONFIRMED")]


async def test_reschedule_goes_to_care_and_skips_no_answer_calls(env, frozen_time, monkeypatch):
    _enable_cc_writes(monkeypatch)
    await link_demo_patient()
    await _send_manual(env)
    r = await _reminder()
    await feed(env, cb_update(PATIENT, RemCb(r=r.id, a="r").pack()))
    frozen_time.shift(timedelta(hours=5))
    async with session_scope() as s:
        assert await reminders.process_deadlines(s, env["bot"]) == 0
        reasons = list(await s.scalars(select(CallTask.reason)))
        notes = (await s.scalars(select(StaffNotification).where(StaffNotification.idem_key.like("call:%")))).all()
    assert reasons == ["reschedule"] and notes  # відділ турботи отримав запит на перенесення
    assert env["cc"].status_writes == []  # статус у CC не змінюється
    assert texts.RM_RESCHEDULE_DONE in "\n".join(env["tg"].texts(PATIENT))


async def test_no_answer_does_not_override_status_set_by_reception(env, frozen_time, monkeypatch):
    _enable_cc_writes(monkeypatch)
    await link_demo_patient()
    await _send_manual(env)
    env["cc"].overrides["demo-v1"] = {"status": "IN_CLINIC"}  # рецепція вже щось змінила
    frozen_time.shift(timedelta(hours=5))
    async with session_scope() as s:
        await reminders.process_deadlines(s, env["bot"])
    assert env["cc"].status_writes == []


async def test_cc_write_error_is_reported_to_staff(env, monkeypatch):
    from app.services.cliniccards import VisitNoteRequired

    _enable_cc_writes(monkeypatch)
    await link_demo_patient()
    await _send_manual(env)
    r = await _reminder()

    async def fail(*a, **k):
        raise VisitNoteRequired("У візиті порожній коментар")

    monkeypatch.setattr(env["cc"], "set_visit_status", fail)
    await feed(env, cb_update(PATIENT, RemCb(r=r.id, a="c").pack()))
    async with session_scope() as s:
        rem = await s.get(Reminder, r.id)
        alerts = (await s.scalars(select(StaffNotification).where(StaffNotification.idem_key.like("ccstatus:%")))).all()
    assert rem.response == "confirm"  # відповідь пацієнта не губиться
    assert alerts


async def test_admin_sees_each_survey_with_visit_doctor_and_patient(env):
    from app.clock import now_utc
    from app.tg.callbacks import RepCb
    from tests.conftest import HEAD

    await link_demo_patient()
    async with session_scope() as s:
        visit = await s.get(CcVisit, "demo-v2")
        s.add(Survey(visit_id=visit.visit_id, patient_id=visit.patient_id, doctor_id=visit.doctor_id,
                     doctor_name=visit.doctor_name, visit_start_at=visit.start_at, tg_user_id=PATIENT,
                     csat=5, nps=9, completed_at=now_utc()))  # без коментарів — теж видно
    await feed(env, cb_update(HEAD, RepCb(a="comments").pack()))
    text = env["tg"].texts(HEAD)[-1]
    assert "Анкети після прийому</b>: 1" in text
    assert "Окружко Анна Сергіївна" in text and "Демо Пацієнт" in text
    assert "CSAT: <b>5</b>" in text and "NPS: <b>9</b>" in text


async def test_visit_days_ahead_shows_in_my_visits_after_ahead_sync(env):
    """Запис за кілька місяців з'являється в «Мої візити» за 10 хв, а не після нічної синхронізації."""
    from app.tg.callbacks import MenuCb

    start = datetime(2027, 3, 10, 15, 0)  # ~3 місяці наперед — поза «сьогодні…+2»
    env["cc"].overrides["demo-v1"] = {"visit_start": start, "visit_end": start + timedelta(minutes=45)}
    await link_demo_patient()  # тут працює лише коротка синхронізація
    async with session_scope() as s:
        assert await s.get(CcVisit, "demo-v1") is None
    assert await sync.sync_ahead(env["bot"])
    await feed(env, cb_update(PATIENT, MenuCb(a="visits").pack()))
    shown = [q.text for q in env["tg"].requests if type(q).__name__ == "EditMessageText"][-1]
    assert "10 березня" in shown and "15:00" in shown

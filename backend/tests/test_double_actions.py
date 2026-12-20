"""Двоє працівників, подвійні натискання, застарілі екрани й зупинка сервера посеред роботи."""
from __future__ import annotations

import asyncio
import os
import re
from datetime import timedelta
from types import SimpleNamespace

import pytest
from aiogram.types import User
from sqlalchemy import func, select, update

from app.clock import now_utc
from app.db.models import (
    CallTask,
    CcVisit,
    LinkRequest,
    PatientLink,
    PatientTag,
    Reminder,
    Staff,
    StaffNotification,
    SupportDialog,
    SupportMessage,
    Survey,
    Tag,
)
from app.db.session import session_scope
from app.jobs import scheduler
from app.services import consents, reminders, runtime, surveys
from app.services.cliniccards import get_cc
from app.services.patients import upsert_patients
from app.services.users import upsert_tg_user
from app.tg import texts
from app.tg.callbacks import CallCb, DlgActCb, DlgCb, LinkReqCb, PatCb, ProfileCb, RemCb, SetCb
from tests.conftest import ADMIN, HEAD, PATIENT, PATIENT2, cb_update, dlg_button, feed, link_demo_patient, msg_update, user

# SQLite ігнорує FOR UPDATE і пускає один запис за раз, тож справжню одночасність видно лише на Postgres
needs_pg = pytest.mark.skipif(not os.environ.get("TEST_DATABASE_URL"), reason="потрібен Postgres (TEST_DATABASE_URL)")


async def press(env, uid: int, cb) -> None:
    await feed(env, cb_update(uid, cb.pack()))


async def dialog(tg_id: int = PATIENT) -> SupportDialog | None:
    async with session_scope() as s:
        return await s.scalar(select(SupportDialog).where(SupportDialog.tg_user_id == tg_id))


async def new_dialog(env) -> int:
    await feed(env, msg_update(PATIENT, "Вітаю"))
    return (await dialog()).id


async def draft(env, uid: int, d: int, text: str) -> None:
    await press(env, uid, await dlg_button(d, "reply"))
    await feed(env, msg_update(uid, text))


def alerts(env) -> list[str]:
    return [r.text for r in env["tg"].requests if type(r).__name__ == "AnswerCallbackQuery" and r.text]


def labels(env, uid: int) -> list[str]:
    last = [r for r in env["tg"].requests if type(r).__name__ in ("EditMessageText", "SendMessage") and r.chat_id == uid][-1]
    return [b.text for row in last.reply_markup.inline_keyboard for b in row]


async def staff_id(tg_id: int) -> int:
    async with session_scope() as s:
        return await s.scalar(select(Staff.id).where(Staff.tg_user_id == tg_id))


def slow_patient_send(env, monkeypatch, during=None) -> None:
    """Telegram відповідає не миттєво: за цей час стається `during`."""
    orig, fired = env["tg"].make_request, []

    async def make(bot, method, timeout=None):
        if type(method).__name__ == "SendMessage" and method.chat_id == PATIENT:
            if during and not fired:
                fired.append(during())
            await asyncio.sleep(0.2)
        return await orig(bot, method, timeout)

    monkeypatch.setattr(env["tg"], "make_request", make)


# ------------------------------------------------ розмови
async def test_reply_in_colleague_dialog_needs_taking_it_first(env):
    d = await new_dialog(env)
    await press(env, HEAD, await dlg_button(d, "take"))
    await press(env, ADMIN, DlgCb(a="open", d=d))
    assert "✋ Взяти собі" in labels(env, ADMIN) and "✍️ Відповісти" not in labels(env, ADMIN)
    env["tg"].clear()
    await draft(env, ADMIN, d, "Відповідь колеги")
    await press(env, ADMIN, DlgCb(a="send", d=d))
    assert env["tg"].sent(PATIENT) == []
    await press(env, ADMIN, await dlg_button(d, "take"))
    await draft(env, ADMIN, d, "Тепер можна")
    await press(env, ADMIN, DlgCb(a="send", d=d))
    assert len(env["tg"].sent(PATIENT)) == 1


async def test_second_of_two_drafts_is_not_sent(env):
    d = await new_dialog(env)
    await draft(env, HEAD, d, "Перша")
    await draft(env, ADMIN, d, "Друга")
    env["tg"].clear()
    await press(env, HEAD, DlgCb(a="send", d=d))
    await press(env, ADMIN, DlgCb(a="send", d=d))
    assert [("Перша" in m.text) for m in env["tg"].sent(PATIENT)] == [True]
    assert "Не надіслано" in env["tg"].texts(ADMIN)[-1]


@needs_pg
async def test_two_drafts_sent_at_the_same_second(env, monkeypatch):
    d = await new_dialog(env)
    await draft(env, HEAD, d, "Перша")
    await draft(env, ADMIN, d, "Друга")
    env["tg"].clear()
    slow_patient_send(env, monkeypatch)
    await asyncio.gather(*[press(env, uid, DlgCb(a="send", d=d)) for uid in (HEAD, ADMIN)])
    assert len(env["tg"].sent(PATIENT)) == 1


@needs_pg
async def test_double_tap_send(env, monkeypatch):
    d = await new_dialog(env)
    await draft(env, ADMIN, d, "Одна")
    env["tg"].clear()
    slow_patient_send(env, monkeypatch)
    await asyncio.gather(*[press(env, ADMIN, DlgCb(a="send", d=d)) for _ in range(3)])
    assert len(env["tg"].sent(PATIENT)) == 1


async def test_old_screen_does_not_take_close_or_hand_over(env):
    d = await new_dialog(env)
    old = {a: await dlg_button(d, a) for a in ("take", "close", "ho")}  # на екрані «Відповідальний: немає»
    old["to"] = await dlg_button(d, "to", x=await staff_id(ADMIN))
    await press(env, HEAD, await dlg_button(d, "take"))
    for cb in old.values():
        env["tg"].clear()
        await press(env, ADMIN, cb)
        assert "Розмову вже веде" in alerts(env)[-1]
    now = await dialog()
    assert now.assignee_staff_id == await staff_id(HEAD) and now.status == "in_work"


async def test_buttons_from_before_the_update_only_refresh_the_screen(env):
    d = await new_dialog(env)
    for a in ("take", "reply", "ho", "close"):
        env["tg"].clear()
        await press(env, ADMIN, DlgCb(a=a, d=d))
        assert "Екран оновлено" in alerts(env)[-1] and f"Діалог #{d}" in env["tg"].texts(ADMIN)[-1]
    now = await dialog()
    assert now.status == "new" and now.assignee_staff_id is None


async def test_message_written_while_typing_keeps_waiting(env):
    d = await new_dialog(env)
    await draft(env, ADMIN, d, "Так, можна")
    await feed(env, msg_update(PATIENT, "І ще: болить зуб"))
    await press(env, ADMIN, DlgCb(a="send", d=d))
    assert (await dialog()).awaiting_reply is True
    assert "чекає на відповідь" in env["tg"].texts(ADMIN)[-1]
    await draft(env, ADMIN, d, "Приходьте")
    await press(env, ADMIN, DlgCb(a="send", d=d))
    assert (await dialog()).awaiting_reply is False


@needs_pg
async def test_message_written_during_sending_keeps_waiting(env, monkeypatch):
    d = await new_dialog(env)
    await draft(env, ADMIN, d, "Так")
    tasks = []

    def patient_writes():
        tasks.append(asyncio.create_task(feed(env, msg_update(PATIENT, "І ще одне"))))

    slow_patient_send(env, monkeypatch, patient_writes)
    await press(env, ADMIN, DlgCb(a="send", d=d))
    await asyncio.gather(*tasks)
    async with session_scope() as s:
        assert await s.scalar(select(func.count()).select_from(SupportMessage).where(SupportMessage.direction == "in")) == 2
    assert (await dialog()).awaiting_reply is True


async def test_close_refuses_when_patient_wrote_again(env):
    d = await new_dialog(env)
    close = await dlg_button(d, "close")
    await feed(env, msg_update(PATIENT, "Терміново болить"))
    await press(env, ADMIN, close)
    assert (await dialog()).status == "new" and "пацієнт щойно написав" in alerts(env)[-1]
    await press(env, ADMIN, await dlg_button(d, "close"))
    assert (await dialog()).status == "closed"


async def test_anyone_may_answer_closed_dialog_and_becomes_responsible(env):
    d = await new_dialog(env)
    await press(env, HEAD, await dlg_button(d, "take"))
    await press(env, HEAD, await dlg_button(d, "close"))
    await draft(env, ADMIN, d, "Ще одна деталь")
    env["tg"].clear()
    await press(env, ADMIN, DlgCb(a="send", d=d))
    now = await dialog()
    assert len(env["tg"].sent(PATIENT)) == 1 and now.status == "in_work" and now.assignee_staff_id == await staff_id(ADMIN)


async def test_closed_screen_does_not_take_dialog_reopened_by_colleague(env):
    d = await new_dialog(env)
    await press(env, HEAD, await dlg_button(d, "take"))
    await press(env, HEAD, await dlg_button(d, "close"))
    old = await dlg_button(d, "take")  # на екрані адміністратора розмова закрита
    await press(env, HEAD, await dlg_button(d, "take"))
    await press(env, ADMIN, old)
    assert (await dialog()).assignee_staff_id == await staff_id(HEAD) and "Розмову вже веде" in alerts(env)[-1]


async def test_patient_message_is_kept_when_staff_notification_fails(env, monkeypatch):
    from app.services import support

    async def broken(*a, **k):
        raise RuntimeError("збій сповіщення")

    monkeypatch.setattr(support, "notify_staff", broken)
    try:
        await feed(env, msg_update(PATIENT, "Вітаю"))
    except RuntimeError:
        pass
    assert (await dialog()).awaiting_reply is True


async def test_write_from_card_takes_dialog_only_when_sent(env):
    await link_demo_patient()
    env["tg"].clear()
    await press(env, ADMIN, PatCb(a="write", p="demo-1"))
    await feed(env, msg_update(ADMIN, "Нагадуємо про знімок"))
    assert await dialog() is None  # «Скасувати» тут нічого б не лишило
    for _ in range(2):
        await press(env, ADMIN, DlgCb(a="send", d=0))
    now = await dialog()
    assert len(env["tg"].sent(PATIENT)) == 1 and now.assignee_staff_id == await staff_id(ADMIN) and now.status == "in_work"


async def test_write_from_card_respects_colleague(env):
    await link_demo_patient()
    d = await new_dialog(env)
    await press(env, ADMIN, PatCb(a="write", p="demo-1"))
    assert (await dialog()).assignee_staff_id is None
    await press(env, HEAD, await dlg_button(d, "take"))
    env["tg"].clear()
    await press(env, ADMIN, PatCb(a="write", p="demo-1"))
    assert "веде колега" in alerts(env)[-1]


# ------------------------------------------------ черга дзвінків
async def call_task(**values) -> int:
    await link_demo_patient()
    async with session_scope() as s:
        task = CallTask(**{"patient_id": "demo-1", "visit_id": "demo-v1", "reason": "call_me", **values})
        s.add(task)
        await s.flush()
        return task.id


async def get_task(t: int) -> CallTask:
    async with session_scope() as s:
        return await s.get(CallTask, t)


async def test_call_in_work_with_colleague(env):
    t = await call_task()
    await press(env, HEAD, CallCb(a="take", t=t))
    for a in ("take", "done", "dismiss"):
        await press(env, ADMIN, CallCb(a=a, t=t))
        now = await get_task(t)
        assert (now.assignee_tg_id, now.status) == (HEAD, "in_progress")
    assert "✋ Взяти собі" in labels(env, ADMIN) and "✅ Виконано" not in labels(env, ADMIN)
    await press(env, ADMIN, CallCb(a="grab", t=t))
    await press(env, ADMIN, CallCb(a="done", t=t))
    now = await get_task(t)
    assert (now.assignee_tg_id, now.status) == (ADMIN, "done")


async def test_done_call_is_not_reopened_from_old_screen(env):
    t = await call_task()
    await press(env, HEAD, CallCb(a="done", t=t))
    for a in ("take", "grab", "dismiss"):
        await press(env, ADMIN, CallCb(a=a, t=t))
        now = await get_task(t)
        assert (now.assignee_tg_id, now.status) == (HEAD, "done")


# ------------------------------------------------ прив'язка картки
async def known_patient() -> None:
    async with session_scope() as s:
        await upsert_tg_user(s, User(**user(PATIENT)))
        await upsert_patients(s, await get_cc().get_patients_page(500, 0))


async def link_request() -> int:
    await known_patient()
    async with session_scope() as s:
        req = LinkRequest(tg_user_id=PATIENT, phone="380501112233", candidates=["demo-1", "demo-2"])
        s.add(req)
        await s.flush()
        return req.id


async def test_double_tap_link_sends_one_message(env):
    r = await link_request()
    for uid in (ADMIN, ADMIN, HEAD):
        await press(env, uid, LinkReqCb(a="self", r=r, p="demo-1"))
    assert len(env["tg"].sent(PATIENT)) == 1


async def test_reject_after_colleague_linked_card(env):
    r = await link_request()
    await press(env, HEAD, LinkReqCb(a="self", r=r, p="demo-1"))
    env["tg"].clear()
    await press(env, ADMIN, LinkReqCb(a="reject", r=r))
    assert texts.LINK_REJECTED not in env["tg"].texts(PATIENT)
    async with session_scope() as s:
        assert (await s.get(LinkRequest, r)).status == "open"


async def test_manual_link_by_name(env):
    await known_patient()
    await press(env, ADMIN, PatCb(a="linkchat", p="demo-1"))
    env["tg"].clear()
    await feed(env, msg_update(ADMIN, f"user{PATIENT}"))
    found = env["tg"].sent(ADMIN)[-1]
    button = next(b for row in found.reply_markup.inline_keyboard for b in row if "linkto" in (b.callback_data or ""))
    for _ in range(2):
        await feed(env, cb_update(ADMIN, button.callback_data))
    async with session_scope() as s:
        assert (await s.scalar(select(PatientLink).where(PatientLink.tg_user_id == PATIENT))).status == "confirmed"
    assert len(env["tg"].sent(PATIENT)) == 1


# ------------------------------------------------ нагадування й опитування
async def demo_visit(session) -> CcVisit:
    return await session.get(CcVisit, "demo-v1")


async def remind(env, kind: str = "manual"):
    async with session_scope() as s:
        return await reminders.send_reminder(s, env["bot"], get_cc(), await demo_visit(s), kind=kind)


def only_demo_visit(monkeypatch, *extra: str) -> None:
    async def due(_session):
        return [SimpleNamespace(visit_id=v) for v in (*extra, "demo-v1")]

    monkeypatch.setattr(reminders, "due_auto", due)
    runtime._cache["auto_reminders_enabled"] = True


async def test_server_stopped_after_sending_does_not_repeat(env, monkeypatch):
    await link_demo_patient()
    only_demo_visit(monkeypatch)
    orig = reminders.send_reminder

    async def killed(*a, **k):
        await orig(*a, **k)
        raise asyncio.CancelledError  # Render зупиняє старий екземпляр під час деплою

    monkeypatch.setattr(reminders, "send_reminder", killed)
    with pytest.raises(asyncio.CancelledError):
        await scheduler.job_auto_reminders()
    monkeypatch.setattr(reminders, "send_reminder", orig)
    await scheduler.job_auto_reminders()
    assert len(env["tg"].sent(PATIENT)) == 1


async def test_one_broken_visit_does_not_stop_or_repeat_others(env, monkeypatch):
    await link_demo_patient()
    only_demo_visit(monkeypatch, "no-such-visit")
    for _ in range(3):
        await scheduler.job_auto_reminders()
    assert len(env["tg"].sent(PATIENT)) == 1


async def test_interrupted_sending_goes_to_calls_and_is_not_repeated(env, monkeypatch, frozen_time):
    await link_demo_patient()
    orig = env["tg"].make_request

    async def killed(bot, method, timeout=None):
        if type(method).__name__ == "SendMessage" and method.chat_id == PATIENT:
            raise asyncio.CancelledError
        return await orig(bot, method, timeout)

    monkeypatch.setattr(env["tg"], "make_request", killed)
    with pytest.raises(asyncio.CancelledError):
        await remind(env, "auto")
    monkeypatch.setattr(env["tg"], "make_request", orig)
    for minutes, status in ((5, "sending"), (6, "failed")):
        frozen_time.shift(timedelta(minutes=minutes))
        async with session_scope() as s:
            await reminders.process_deadlines(s, env["bot"])
        async with session_scope() as s:
            assert (await s.scalar(select(Reminder))).status == status
    async with session_scope() as s:
        assert (await s.scalar(select(CallTask).where(CallTask.visit_id == "demo-v1"))).reason == "undelivered"
    await remind(env, "auto")
    assert env["tg"].sent(PATIENT) == []


async def visit_in(hours: float) -> None:
    async with session_scope() as s:
        await s.execute(update(CcVisit).where(CcVisit.visit_id == "demo-v1").values(start_at=now_utc() + timedelta(hours=hours)))


async def sent_by_hand(hours_ago: float) -> None:
    async with session_scope() as s:
        v = await demo_visit(s)
        s.add(Reminder(visit_id=v.visit_id, patient_id=v.patient_id, tg_user_id=PATIENT, kind="manual", status="sent",
                       fingerprint=v.fingerprint, visit_start_at=v.start_at, created_at=now_utc() - timedelta(hours=hours_ago)))


async def due_ids() -> list[str]:
    async with session_scope() as s:
        return [v.visit_id for v in await reminders.due_auto(s)]


async def test_recent_manual_reminder_replaces_automatic(env):
    await link_demo_patient()
    await visit_in(40)
    assert "demo-v1" in await due_ids()
    await sent_by_hand(hours_ago=20)
    assert "demo-v1" not in await due_ids()


async def test_early_manual_reminder_does_not_replace_automatic_unless_answered(env):
    await link_demo_patient()
    await visit_in(40)
    await sent_by_hand(hours_ago=24 * 8)
    assert "demo-v1" in await due_ids()
    async with session_scope() as s:
        await s.execute(update(Reminder).values(response="confirm"))
    assert "demo-v1" not in await due_ids()


async def test_visit_moved_and_moved_back_gets_working_buttons(env):
    await link_demo_patient()
    await remind(env, "auto")
    async with session_scope() as s:
        visit = await demo_visit(s)
        old, visit.fingerprint = visit.fingerprint, "x"
    async with session_scope() as s:
        assert await reminders.mark_stale(s, env["bot"], ["demo-v1"]) == 1
        (await demo_visit(s)).fingerprint = old
    env["tg"].clear()
    for _ in range(2):
        await remind(env, "auto")
    assert len(env["tg"].sent(PATIENT)) == 1


async def test_confirm_does_not_override_open_request_to_move(env):
    for uid in (PATIENT, PATIENT2):
        await link_demo_patient(uid)
    runtime._cache["cliniccards_write_enabled"] = True
    await remind(env)
    async with session_scope() as s:
        ids = {r.tg_user_id: r.id for r in await s.scalars(select(Reminder))}
    await press(env, PATIENT, RemCb(r=ids[PATIENT], a="r"))
    env["tg"].clear()
    await press(env, PATIENT2, RemCb(r=ids[PATIENT2], a="c"))
    assert env["cc"].status_writes == []
    assert any("Відповіді про візит різні" in t for t in env["tg"].texts(ADMIN))


async def test_new_request_reopens_finished_call_as_new(env):
    t = await call_task(reason="reschedule", status="done", assignee_tg_id=HEAD, outcome="Перенесли")
    await remind(env)
    async with session_scope() as s:
        rid = await s.scalar(select(Reminder.id))
    await press(env, PATIENT, RemCb(r=rid, a="r"))
    now = await get_task(t)
    assert (now.status, now.assignee_tg_id, now.outcome, now.reminder_id) == ("open", None, None, rid)
    async with session_scope() as s:
        assert await s.scalar(select(func.count()).select_from(StaffNotification)) == 1


async def test_interrupted_survey_invite_is_not_repeated(env, monkeypatch):
    await link_demo_patient()
    orig = env["tg"].make_request

    async def killed(bot, method, timeout=None):
        if type(method).__name__ == "SendMessage" and method.chat_id == PATIENT:
            raise asyncio.CancelledError
        return await orig(bot, method, timeout)

    async def invite():
        async with session_scope() as s:
            return await surveys.invite(s, env["bot"], await demo_visit(s))

    monkeypatch.setattr(env["tg"], "make_request", killed)
    with pytest.raises(asyncio.CancelledError):
        await invite()
    monkeypatch.setattr(env["tg"], "make_request", orig)
    await invite()
    async with session_scope() as s:
        assert "невідомо" in (await s.scalar(select(Survey))).invite_error
    assert env["tg"].sent(PATIENT) == []


# ------------------------------------------------ перемикачі
async def test_second_press_does_not_switch_setting_back(env):
    async with session_scope() as s:
        await s.execute(update(Staff).where(Staff.tg_user_id == ADMIN).values(role="head"))
    for uid in (HEAD, HEAD, ADMIN):
        await press(env, uid, SetCb(a="flagok", x="cliniccards_write_enabled", i=1))
        assert runtime.flag("cliniccards_write_enabled") is True
    await press(env, HEAD, SetCb(a="flag", x="cliniccards_write_enabled"))  # кнопка до оновлення бота
    assert runtime.flag("cliniccards_write_enabled") is True


async def test_second_press_does_not_drop_tag_duty_or_marketing(env):
    await link_demo_patient()
    async with session_scope() as s:
        tag = Tag(name="Тестова позначка")
        s.add(tag)
        await s.flush()
        tag_id = tag.id
    head = await staff_id(HEAD)
    for _ in range(2):
        await press(env, ADMIN, PatCb(a="tag", p="demo-1", x=f"+{tag_id}"))
        await press(env, HEAD, SetCb(a="duty", i=head, x="1"))
        await press(env, PATIENT, ProfileCb(a="mkt", v="1"))
        async with session_scope() as s:
            assert await s.get(PatientTag, ("demo-1", tag_id)) is not None
            assert (await s.get(Staff, head)).is_duty
            assert await consents.has(s, PATIENT, "marketing")
    await press(env, ADMIN, PatCb(a="tag", p="demo-1", x=f"-{tag_id}"))
    async with session_scope() as s:
        assert await s.get(PatientTag, ("demo-1", tag_id)) is None


# ------------------------------------------------ журнали
def test_logs_do_not_show_patient_data():
    import logging

    import app.main  # noqa: F401
    from app.db.session import get_engine

    assert not logging.getLogger("httpx").isEnabledFor(logging.INFO)
    assert get_engine().sync_engine.hide_parameters is True


def test_dialog_buttons_fit_telegram_limit():
    data = DlgActCb(a="reply", d=10**9, s=10**6, m=10**10, x=10**6).pack()
    assert len(data.encode()) <= 64 and re.match(r"da:", data)

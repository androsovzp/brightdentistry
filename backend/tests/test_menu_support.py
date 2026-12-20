"""Старт, меню, підтримка пацієнт ↔ рецепція."""
from __future__ import annotations

from sqlalchemy import func, select

from app.db.models import GeneralFeedback, StaffNotification, SupportDialog, SupportEvent, SupportMessage
from app.db.session import session_scope
from app.tg import texts
from app.tg.callbacks import DlgCb, MenuCb
from tests.conftest import ADMIN, HEAD, PATIENT, cb_update, dlg_button, feed, msg_update


def _buttons(req) -> list[str]:
    markup = req.reply_markup
    if markup is None or not hasattr(markup, "inline_keyboard"):
        return []
    return [b.text for row in markup.inline_keyboard for b in row]


async def test_start_shows_greeting_and_menu(env):
    await feed(env, msg_update(PATIENT, "/start"))
    sent = env["tg"].sent(PATIENT)
    assert sent[0].text == texts.GREETING
    assert sent[0].reply_markup.keyboard[0][0].text == texts.MENU_BUTTON  # нижня кнопка «🏠 Головне меню»
    menu = sent[-1]
    assert menu.text == texts.MENU_TITLE
    rows = [[b.text for b in row] for row in menu.reply_markup.inline_keyboard]
    # ТЗ: перша кнопка на всю ширину — запис, одразу під нею — «Мої візити»
    assert rows[0] == [texts.BTN_BOOK] and rows[1] == [texts.BTN_VISITS]
    buttons = _buttons(menu)
    assert texts.BTN_CARE in buttons and texts.BTN_PRICES in buttons and texts.BTN_DOCTORS in buttons
    assert texts.BTN_FEEDBACK not in buttons and texts.BTN_SUPPORT not in buttons  # тепер — у «Відділі турботи»
    prices = next(b for row in menu.reply_markup.inline_keyboard for b in row if b.text == texts.BTN_PRICES)
    assert prices.url == "https://bright-dentistry.com/price"
    assert texts.BTN_ADMIN not in buttons  # пацієнт не бачить адмінку
    assert texts.BTN_PROFILE not in buttons and texts.BTN_CONNECT not in buttons  # «Мій профіль» прибрали (11.12)


async def test_about_starts_with_booking_and_has_no_anesthesia_line(env):
    await feed(env, cb_update(PATIENT, MenuCb(a="about").pack()))
    edit = [r for r in env["tg"].requests if type(r).__name__ == "EditMessageText"][-1]
    assert [b.text for b in edit.reply_markup.inline_keyboard[0]] == [texts.BTN_BOOK]
    assert "наркозі та із звеселяючим газом" in edit.text and "Лікування під анестезією" not in edit.text


async def test_care_department_has_question_and_feedback(env):
    await feed(env, cb_update(PATIENT, MenuCb(a="care").pack()))
    edit = [r for r in env["tg"].requests if type(r).__name__ == "EditMessageText"][-1]
    labels = [b.text for row in edit.reply_markup.inline_keyboard for b in row]
    assert edit.text == texts.CARE_INTRO
    assert labels[:2] == [texts.BTN_SUPPORT, texts.BTN_FEEDBACK]


async def test_staff_sees_admin_button(env):
    await feed(env, msg_update(HEAD, "/start"))
    assert texts.BTN_ADMIN in _buttons(env["tg"].sent(HEAD)[-1])


async def test_patient_message_creates_dialog_and_notifies_duty_once(env):
    upd = msg_update(PATIENT, "Чи можна повторно надіслати план лікування?", message_id=10)
    await feed(env, upd)
    await feed(env, upd)  # Telegram повторив той самий апдейт
    async with session_scope() as s:
        dialog = await s.scalar(select(SupportDialog).where(SupportDialog.tg_user_id == PATIENT))
        assert dialog.awaiting_reply and dialog.status == "new" and dialog.assignee_staff_id is None
        assert await s.scalar(select(func.count()).select_from(SupportMessage)) == 1
        notes = (await s.scalars(select(StaffNotification))).all()
    assert [n.staff_tg_id for n in notes] == [ADMIN]  # черговий, бо відповідального немає
    assert env["tg"].texts(PATIENT).count(texts.SUPPORT_RECEIVED) == 1

    await feed(env, msg_update(PATIENT, "І ще питання про вартість", message_id=11))
    async with session_scope() as s:
        assert await s.scalar(select(func.count()).select_from(StaffNotification)) == 2  # кожне нове повідомлення
    assert env["tg"].texts(PATIENT).count(texts.SUPPORT_RECEIVED) == 1  # підтвердження — раз на епізод


async def _dialog_id() -> int:
    async with session_scope() as s:
        return await s.scalar(select(SupportDialog.id).where(SupportDialog.tg_user_id == PATIENT))


async def test_staff_reply_with_preview_and_signature(env):
    await feed(env, msg_update(PATIENT, "Добрий день!", message_id=20))
    d = await _dialog_id()
    await feed(env, cb_update(ADMIN, DlgCb(a="open", d=d).pack()))
    await feed(env, cb_update(ADMIN, (await dlg_button(d, "reply")).pack()))
    await feed(env, msg_update(ADMIN, "Вітаємо! Зараз надішлемо."))
    assert any("Пацієнт побачить" in t for t in env["tg"].texts(ADMIN))
    env["tg"].clear()
    await feed(env, cb_update(ADMIN, DlgCb(a="send", d=d).pack()))
    to_patient = env["tg"].sent(PATIENT)
    assert len(to_patient) == 1 and texts.SUPPORT_SIGNATURE in to_patient[0].text
    await feed(env, cb_update(ADMIN, DlgCb(a="send", d=d).pack()))  # повторне натискання
    assert len(env["tg"].sent(PATIENT)) == 1
    async with session_scope() as s:
        dialog = await s.get(SupportDialog, d)
        assert not dialog.awaiting_reply and dialog.assignee_staff_id is not None and dialog.status == "in_work"
        kinds = [e.kind for e in await s.scalars(select(SupportEvent).where(SupportEvent.dialog_id == d))]
        assert "first_response" in kinds


async def test_handover_close_and_reopen_notify_assignee(env):
    await feed(env, msg_update(PATIENT, "Питання", message_id=30))
    d = await _dialog_id()
    await feed(env, cb_update(ADMIN, (await dlg_button(d, "take")).pack()))
    async with session_scope() as s:
        head_staff_id = (await s.scalar(select(SupportDialog).where(SupportDialog.id == d))).assignee_staff_id
        from app.db.models import Staff
        head = await s.scalar(select(Staff).where(Staff.tg_user_id == HEAD))
    assert head_staff_id is not None
    env["tg"].clear()
    await feed(env, cb_update(ADMIN, (await dlg_button(d, "to", x=head.id)).pack()))
    assert any("Вам передали діалог" in t for t in env["tg"].texts(HEAD))
    await feed(env, cb_update(HEAD, (await dlg_button(d, "close")).pack()))
    env["tg"].clear()
    await feed(env, msg_update(PATIENT, "Ще одне питання", message_id=31))
    async with session_scope() as s:
        dialog = await s.get(SupportDialog, d)
        assert dialog.status == "in_work" and dialog.awaiting_reply and dialog.assignee_staff_id == head.id
    assert any("Нове повідомлення" in t for t in env["tg"].texts(HEAD))  # відповідальний, не черговий
    assert not any("Нове повідомлення" in t for t in env["tg"].texts(ADMIN))


async def test_delivery_error_is_visible_to_admin(env):
    await feed(env, msg_update(PATIENT, "Привіт", message_id=40))
    d = await _dialog_id()
    env["tg"].forbidden.add(PATIENT)
    await feed(env, cb_update(ADMIN, (await dlg_button(d, "reply")).pack()))
    await feed(env, msg_update(ADMIN, "Відповідь"))
    await feed(env, cb_update(ADMIN, DlgCb(a="send", d=d).pack()))
    assert any("Не вдалося доставити" in t for t in env["tg"].texts(ADMIN))
    async with session_scope() as s:
        m = await s.scalar(select(SupportMessage).where(SupportMessage.direction == "out"))
        assert m.delivery_status == "failed" and "заблокував" in m.delivery_error


async def test_menu_button_cancels_feedback_input(env):
    await feed(env, cb_update(PATIENT, MenuCb(a="feedback").pack()))
    await feed(env, msg_update(PATIENT, texts.MENU_BUTTON))
    await feed(env, msg_update(PATIENT, "Це вже звернення, не відгук", message_id=50))
    async with session_scope() as s:
        assert await s.scalar(select(func.count()).select_from(GeneralFeedback)) == 0
        assert await s.scalar(select(func.count()).select_from(SupportMessage)) == 1


async def test_general_feedback_saved(env):
    await feed(env, cb_update(PATIENT, MenuCb(a="feedback").pack()))
    await feed(env, msg_update(PATIENT, "Дуже дякую за турботу!"))
    async with session_scope() as s:
        fb = await s.scalar(select(GeneralFeedback))
    assert fb.text == "Дуже дякую за турботу!" and fb.tg_user_id == PATIENT
    assert texts.FEEDBACK_THANKS in env["tg"].texts(PATIENT)


async def test_offhours_notice(env, frozen_time):
    from datetime import UTC, datetime

    frozen_time.move_to(datetime(2026, 12, 7, 20, 30, tzinfo=UTC))  # 22:30 за Києвом
    await feed(env, msg_update(PATIENT, "Пишу ввечері", message_id=60))
    assert any("Відповімо завтра після 09:00" in t for t in env["tg"].texts(PATIENT))


def test_patient_texts_do_not_mention_reception():
    """Рішення клініки 11.12: для пацієнта є «відділ турботи», слова «рецепція» немає."""
    values = [v for k, v in vars(texts).items() if k.isupper() and isinstance(v, str)]
    assert values and not [v for v in values if "рецепц" in v.lower()]


async def test_connect_card_has_back_to_visits(env):
    await feed(env, cb_update(PATIENT, MenuCb(a="profile").pack()))
    edit = [r for r in env["tg"].requests if type(r).__name__ == "EditMessageText"][-1]
    back = edit.reply_markup.inline_keyboard[0][0]
    assert back.text == texts.BTN_BACK and back.callback_data == MenuCb(a="visits").pack()
    await feed(env, cb_update(PATIENT, back.callback_data))
    assert env["tg"].sent(PATIENT)[-1].reply_markup.keyboard[0][0].text == texts.MENU_BUTTON

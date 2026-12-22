"""⚙️ Налаштування (перемикачі, тестувальники, працівники) і 📝 редактор текстів."""
from __future__ import annotations

import re

from sqlalchemy import select

from app.db.models import AppSetting, CcVisit, Event, Reminder, Staff, SupportDialog, TextOverride, TgUser
from app.db.session import session_scope
from app.services import reminders, runtime, texts_store
from app.services.cliniccards import get_cc
from app.services.notify import pilot_blocked
from app.services.staff import seed_staff
from app.tg import texts
from app.tg.callbacks import AdmCb, PatCb, RemCb, SetCb, TxCb
from tests.conftest import ADMIN, HEAD, OUTSIDER, PATIENT, cb_update, dlg_button, feed, link_demo_patient, msg_update


def _edits(env, uid: int | None = None) -> list:
    return [r for r in env["tg"].requests if type(r).__name__ == "EditMessageText" and (uid is None or r.chat_id == uid)]


def _buttons(req) -> dict[str, str]:
    return {b.text: b.callback_data for row in req.reply_markup.inline_keyboard for b in row}


async def _staff(tg_id: int) -> Staff:
    async with session_scope() as s:
        return await s.scalar(select(Staff).where(Staff.tg_user_id == tg_id))


# ---------------------------------------------------------------- перемикачі
async def test_only_head_opens_settings(env):
    await feed(env, cb_update(ADMIN, AdmCb(s="settings").pack()))
    assert not _edits(env, ADMIN)
    await feed(env, cb_update(HEAD, AdmCb(s="settings").pack()))
    assert "Налаштування" in _edits(env, HEAD)[-1].text


async def test_toggle_flag_is_stored_and_survives_restart(env):
    assert runtime.flag("surveys_enabled") is False
    await feed(env, cb_update(HEAD, SetCb(a="flag", x="surveys_enabled", i=1).pack()))
    assert runtime.flag("surveys_enabled") is True
    runtime.reset()  # «перезапуск»: кеш порожній — значення з БД
    async with session_scope() as s:
        await runtime.load(s)
        assert (await s.get(AppSetting, "surveys_enabled")).updated_by == HEAD
    assert runtime.flag("surveys_enabled") is True and runtime.flag_source("surveys_enabled") == "бот"


async def test_cc_writes_need_confirmation_then_confirm_press_writes_status(env):
    await link_demo_patient()
    await feed(env, cb_update(HEAD, SetCb(a="flag", x="cliniccards_write_enabled", i=1).pack()))
    assert runtime.flag("cliniccards_write_enabled") is False and "⚠️" in _edits(env, HEAD)[-1].text
    await feed(env, cb_update(HEAD, SetCb(a="flagok", x="cliniccards_write_enabled", i=1).pack()))
    assert runtime.flag("cliniccards_write_enabled") is True
    async with session_scope() as s:
        await reminders.send_reminder(s, env["bot"], get_cc(), await s.get(CcVisit, "demo-v1"), kind="manual")
        rid = await s.scalar(select(Reminder.id))
    await feed(env, cb_update(PATIENT, RemCb(r=rid, a="c").pack()))
    assert env["cc"].status_writes == [("demo-v1", "CONFIRMED")]


async def test_open_for_all_and_back_to_test_mode(env):
    assert pilot_blocked(OUTSIDER)
    await feed(env, cb_update(HEAD, SetCb(a="flag", x="patient_send_restricted", i=2).pack()))  # спершу — підтвердження
    assert pilot_blocked(OUTSIDER)
    await feed(env, cb_update(HEAD, SetCb(a="flagok", x="patient_send_restricted", i=2).pack()))
    assert pilot_blocked(OUTSIDER) is None
    await feed(env, cb_update(HEAD, SetCb(a="flag", x="patient_send_restricted", i=1).pack()))  # назад — без підтвердження
    assert pilot_blocked(OUTSIDER)


# ---------------------------------------------------------------- тестувальники
async def test_add_and_remove_tester_by_id(env):
    await feed(env, cb_update(HEAD, SetCb(a="tadd").pack()))
    await feed(env, msg_update(HEAD, "abc"))
    assert any("не схоже на Telegram ID" in t for t in env["tg"].texts(HEAD))
    await feed(env, msg_update(HEAD, str(OUTSIDER)))
    assert OUTSIDER in runtime.testers() and pilot_blocked(OUTSIDER) is None
    await feed(env, cb_update(HEAD, SetCb(a="tdel", i=OUTSIDER).pack()))
    assert OUTSIDER not in runtime.testers()


async def test_patient_card_adds_patient_to_test(env):
    await link_demo_patient(OUTSIDER)
    await feed(env, cb_update(HEAD, PatCb(a="card", p="demo-1").pack()))
    assert "🧪 Додати в тест" in _buttons(_edits(env, HEAD)[-1])
    await feed(env, cb_update(HEAD, PatCb(a="tester", p="demo-1").pack()))
    assert OUTSIDER in runtime.testers()
    assert "🧪 Прибрати з тесту" in _buttons(_edits(env, HEAD)[-1])
    await feed(env, cb_update(ADMIN, PatCb(a="tester", p="demo-1").pack()))  # не головний — нічого не змінює
    assert OUTSIDER in runtime.testers()


# ---------------------------------------------------------------- працівники
async def test_staff_invite_adds_admin_once(env):
    await feed(env, cb_update(HEAD, SetCb(a="inv", x="admin").pack()))
    raw = re.search(r"start=(stf_[\w-]+)", _edits(env, HEAD)[-1].text).group(1)
    await feed(env, msg_update(OUTSIDER, f"/start {raw}"))
    member = await _staff(OUTSIDER)
    assert member.active and member.role == "admin"
    assert any("Вітаємо в команді" in t for t in env["tg"].texts(OUTSIDER))
    assert any("приєднався працівник" in t for t in env["tg"].texts(HEAD))
    await feed(env, msg_update(PATIENT, f"/start {raw}"))  # одноразове
    assert await _staff(PATIENT) is None
    assert any("використане або застаріло" in t for t in env["tg"].texts(PATIENT))


async def test_deactivate_signature_duty_and_restart_keeps_bot_changes(env):
    admin = await _staff(ADMIN)
    head = await _staff(HEAD)
    await feed(env, cb_update(HEAD, SetCb(a="offok", i=head.id).pack()))  # себе — не можна
    assert (await _staff(HEAD)).active
    await feed(env, cb_update(HEAD, SetCb(a="sig", i=admin.id).pack()))
    await feed(env, msg_update(HEAD, "Адміністратор Вікторія"))
    await feed(env, cb_update(HEAD, SetCb(a="duty", i=head.id, x="1").pack()))
    assert (await _staff(HEAD)).is_duty and not (await _staff(ADMIN)).is_duty
    await feed(env, cb_update(HEAD, SetCb(a="offok", i=admin.id).pack()))
    assert not (await _staff(ADMIN)).active
    # Перезапуск: env (BRIGHT_ADMIN_IDS=1002, BRIGHT_DUTY_ADMIN_ID=1002) не повертає змін, зроблених у боті
    async with session_scope() as s:
        await seed_staff(s)
    admin, head = await _staff(ADMIN), await _staff(HEAD)
    assert not admin.active and admin.signature == "Адміністратор Вікторія" and head.is_duty and not admin.is_duty


async def test_env_head_cannot_be_demoted_in_bot(env):
    await feed(env, cb_update(HEAD, SetCb(a="inv", x="head").pack()))
    raw = re.search(r"start=(stf_[\w-]+)", _edits(env, HEAD)[-1].text).group(1)
    await feed(env, msg_update(OUTSIDER, f"/start {raw}"))
    head = await _staff(HEAD)
    await feed(env, cb_update(OUTSIDER, SetCb(a="role", i=head.id, x="admin").pack()))
    assert (await _staff(HEAD)).role == "head"


# ---------------------------------------------------------------- тексти
async def _edit_text(env, uid: int, key: str, new: str, **extra) -> None:
    await feed(env, cb_update(uid, TxCb(a="edit", k=key).pack()))
    await feed(env, msg_update(uid, new, **extra))


async def test_text_editor_needs_permission_from_head(env):
    await feed(env, cb_update(ADMIN, TxCb(a="home").pack()))
    assert not _edits(env, ADMIN)
    admin = await _staff(ADMIN)
    await feed(env, cb_update(HEAD, SetCb(a="txt", i=admin.id, x="1").pack()))
    assert (await _staff(ADMIN)).can_edit_texts
    await feed(env, cb_update(ADMIN, TxCb(a="home").pack()))
    assert "Тексти бота" in _edits(env, ADMIN)[-1].text


async def test_edit_greeting_preview_save_and_restore(env):
    new = "Вітаємо у Bright Dentistry! Оберіть, що вас цікавить"
    await _edit_text(env, HEAD, "GREETING", new, entities=[{"type": "bold", "offset": 0, "length": 7}])
    assert texts.GREETING == texts_store.DEFAULTS["GREETING"]  # до «Зберегти» нічого не змінилось
    assert any(t.startswith("<b>Вітаємо</b>") for t in env["tg"].texts(HEAD))  # попередній перегляд з форматуванням
    await feed(env, cb_update(HEAD, TxCb(a="save", k="GREETING").pack()))
    assert texts.GREETING == "<b>Вітаємо</b> у Bright Dentistry! Оберіть, що вас цікавить"
    await feed(env, msg_update(PATIENT, "/start"))
    assert env["tg"].sent(PATIENT)[0].text == texts.GREETING
    # «перезапуск»: стандартні тексти, потім зміни з БД
    texts_store.reset_all()
    async with session_scope() as s:
        assert await texts_store.load(s) == 1
    assert texts.GREETING.startswith("<b>Вітаємо</b>")
    await feed(env, cb_update(HEAD, TxCb(a="resetok", k="GREETING").pack()))
    assert texts.GREETING == texts_store.DEFAULTS["GREETING"]
    async with session_scope() as s:
        assert await s.get(TextOverride, "GREETING") is None
        changes = [e.props for e in await s.scalars(select(Event).where(Event.name == "text.change").order_by(Event.id))]
    assert changes == [{"key": "GREETING", "action": a, "via": "bot"} for a in ("save", "reset")]


async def test_placeholders_are_validated(env):
    await _edit_text(env, HEAD, "REMINDER", "Візит {date} о {hour}")
    assert any("Невідома підстановка: {hour}" in t for t in env["tg"].texts(HEAD))
    await feed(env, msg_update(HEAD, "Нагадуємо: {date} о {time}. Чекаємо 🩷"))  # без {doctor} — попередження
    assert any("15 грудня, понеділок о 10:00" in t for t in env["tg"].texts(HEAD))
    assert any("У тексті немає: {doctor}" in t for t in env["tg"].texts(HEAD))
    await feed(env, cb_update(HEAD, TxCb(a="save", k="REMINDER").pack()))
    await link_demo_patient()
    async with session_scope() as s:
        await reminders.send_reminder(s, env["bot"], get_cc(), await s.get(CcVisit, "demo-v1"), kind="manual")
    assert env["tg"].sent(PATIENT)[-1].text.startswith("Нагадуємо: 8 грудня")


async def test_button_text_is_plain_and_short(env):
    await _edit_text(env, HEAD, "BTN_BOOK", "🗓 " + "Дуже довга назва кнопки запису " * 3)
    assert any("Задовгий текст" in t for t in env["tg"].texts(HEAD))
    await feed(env, msg_update(HEAD, "🗓 Записатися"))
    await feed(env, cb_update(HEAD, TxCb(a="save", k="BTN_BOOK").pack()))
    await feed(env, msg_update(PATIENT, "/start"))
    menu = env["tg"].sent(PATIENT)[-1]
    assert menu.reply_markup.inline_keyboard[0][0].text == "🗓 Записатися"


async def test_menu_button_is_not_editable(env):
    assert "MENU_BUTTON" not in texts_store.editable()
    await feed(env, cb_update(HEAD, TxCb(a="edit", k="MENU_BUTTON").pack()))
    await feed(env, msg_update(HEAD, "Меню"))
    assert texts.MENU_BUTTON == texts_store.DEFAULTS["MENU_BUTTON"]


async def test_staff_shown_by_name_instead_of_default_signature(env):
    """«Менеджер Bright» у кількох людей не розрізнити: стандартний підпис замінюємо іменем, заданий вручну — лишаємо."""
    async with session_scope() as s:
        s.add(TgUser(tg_user_id=5001, first_name="Олена", last_name="Коваленко"))
        s.add_all([Staff(tg_user_id=5001, role="head", signature="Менеджер Bright"),
                   Staff(tg_user_id=5002, role="head", signature="Менеджер Bright"),  # ще не запускав бота
                   Staff(tg_user_id=5003, role="admin", signature="Шевчук Ірина")])
    async with session_scope() as s:
        await seed_staff(s)
    assert (await _staff(5001)).signature == "Олена Коваленко"
    assert (await _staff(5002)).signature == "Менеджер Bright"
    await feed(env, msg_update(5002, "/menu"))
    await feed(env, msg_update(5003, "/menu"))
    await feed(env, msg_update(HEAD, "/menu"))
    assert (await _staff(5002)).signature not in ("", "Менеджер Bright")
    assert (await _staff(5003)).signature == "Шевчук Ірина"

    async with session_scope() as s:
        dialog = SupportDialog(tg_user_id=PATIENT, assignee_staff_id=(await _staff(5001)).id)
        s.add(dialog)
        await s.flush()
        dialog_id = dialog.id
    await feed(env, cb_update(5003, (await dlg_button(dialog_id, "ho")).pack()))
    screen = _edits(env, 5003)[-1]
    buttons = [b.text for row in screen.reply_markup.inline_keyboard for b in row]
    assert "Зараз відповідальний: <b>Олена Коваленко</b>" in screen.text
    assert not any("Менеджер Bright" in b or "Олена Коваленко" in b for b in buttons)

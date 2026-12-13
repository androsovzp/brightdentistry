"""🗓 Записатися на прийом: лікар або консультація → «Як вам зручніше продовжити спілкування?» → відділ турботи."""
from __future__ import annotations

from sqlalchemy import select

from app.db.models import SupportDialog, SupportMessage, TgUser
from app.db.session import session_scope
from app.services import catalog
from app.tg import texts
from app.tg.callbacks import BookCb, DoctorCb, MenuCb
from tests.conftest import PATIENT, cb_update, feed, link_demo_patient, msg_update


def _last_edit(env):
    return [r for r in env["tg"].requests if type(r).__name__ == "EditMessageText"][-1]


def _labels(req) -> list[str]:
    return [b.text for row in req.reply_markup.inline_keyboard for b in row]


async def _messages() -> list[SupportMessage]:
    async with session_scope() as s:
        return list(await s.scalars(select(SupportMessage)))


async def test_book_home_offers_doctor_or_consultation(env):
    await feed(env, cb_update(PATIENT, MenuCb(a="book").pack()))
    edit = _last_edit(env)
    assert "допоможемо обрати лікаря" in edit.text
    assert _labels(edit)[:2] == [texts.BTN_BOOK_DOCTOR, texts.BTN_BOOK_CONSULT]


async def test_doctor_list_has_specialties_and_no_anesthesiologists(env):
    await feed(env, cb_update(PATIENT, BookCb(a="docs").pack()))
    edit = _last_edit(env)
    assert "Окружко Анна Сергіївна" in edit.text and "Лікар-ортодонт" in edit.text
    assert "анестезіолог" not in edit.text.lower()
    anest = [d for d in catalog.doctors() if d.group == "anesthesiologist"]
    assert anest and all(d.name.split()[0] not in " ".join(_labels(edit)) for d in anest)


async def test_consultation_chat_request_reaches_care_with_choice(env):
    await feed(env, cb_update(PATIENT, BookCb(a="kind", k="c").pack()))
    assert texts.BOOK_CONTACT_ASK in _last_edit(env).text
    assert _labels(_last_edit(env))[:2] == [texts.BTN_CONTACT_CALL, texts.BTN_CONTACT_CHAT]
    data = BookCb(a="how", k="c", m="chat").pack()
    await feed(env, cb_update(PATIENT, data))
    await feed(env, cb_update(PATIENT, data))  # повторне натискання не дублює звернення
    msgs = await _messages()
    assert len(msgs) == 1
    assert "консультацію" in msgs[0].text and "Написати в цьому чаті" in msgs[0].text
    assert texts.BOOK_CONSULT_SENT in env["tg"].texts(PATIENT)
    async with session_scope() as s:
        assert (await s.scalar(select(SupportDialog))).topic.startswith("Консультація")


async def test_doctor_booking_call_uses_known_phone(env):
    await link_demo_patient()  # у демо-картці є номер
    await feed(env, cb_update(PATIENT, BookCb(a="doc", i=0).pack()))
    assert _labels(_last_edit(env))[:2] == [texts.BTN_BOOK_TO_DOCTOR, texts.BTN_BOOK_DOCTOR_CONSULT]
    await feed(env, cb_update(PATIENT, BookCb(a="how", i=0, k="v", m="call").pack()))
    msgs = await _messages()
    assert len(msgs) == 1
    assert "Запис до лікаря: Окружко Анна Сергіївна" in msgs[0].text and "Зателефонувати: +380000000000" in msgs[0].text
    assert texts.BOOK_DOCTOR_SENT in env["tg"].texts(PATIENT)


async def test_call_without_phone_asks_number_then_sends(env):
    await feed(env, cb_update(PATIENT, BookCb(a="how", k="c", m="call").pack()))
    assert texts.BOOK_PHONE_ASK in env["tg"].texts(PATIENT)
    assert await _messages() == []
    await feed(env, msg_update(PATIENT, "123"))
    assert texts.BOOK_PHONE_BAD in env["tg"].texts(PATIENT)
    await feed(env, msg_update(PATIENT, "093 123 45 67"))
    msgs = await _messages()
    assert len(msgs) == 1 and "Зателефонувати: +380931234567" in msgs[0].text


async def test_shared_contact_in_booking_does_not_start_card_linking(env):
    await feed(env, cb_update(PATIENT, BookCb(a="how", k="c", m="call").pack()))
    contact = {"phone_number": "+380931112233", "first_name": "Т", "user_id": PATIENT}
    await feed(env, msg_update(PATIENT, contact=contact))
    msgs = await _messages()
    assert len(msgs) == 1 and "+380931112233" in msgs[0].text
    assert texts.CONNECT_REQUEST_SENT not in env["tg"].texts(PATIENT)
    async with session_scope() as s:
        assert (await s.get(TgUser, PATIENT)).phone_verified == "380931112233"


async def test_old_doctor_book_button_opens_new_flow(env):
    await feed(env, cb_update(PATIENT, DoctorCb(a="book", i=0).pack()))
    assert await _messages() == []
    assert texts.BTN_BOOK_TO_DOCTOR in _labels(_last_edit(env))


async def test_phone_step_has_back_and_chat_and_back_leaves_input(env):
    await feed(env, cb_update(PATIENT, BookCb(a="how", i=0, k="v", m="call").pack()))
    assert _labels(_last_edit(env)) == [texts.BTN_CONTACT_CHAT, texts.BTN_BACK, texts.BTN_BACK_MENU]
    await feed(env, cb_update(PATIENT, BookCb(a="kind", i=0, k="v").pack()))
    assert texts.BOOK_CONTACT_ASK in _last_edit(env).text
    assert env["tg"].sent(PATIENT)[-1].reply_markup.keyboard[0][0].text == texts.MENU_BUTTON  # кнопку номера прибрано
    await feed(env, msg_update(PATIENT, "Скажіть, чи є паркінг?"))
    assert texts.BOOK_PHONE_BAD not in env["tg"].texts(PATIENT)
    assert [m.text for m in await _messages()] == ["Скажіть, чи є паркінг?"]


async def test_chat_after_phone_prompt_sends_request(env):
    await feed(env, cb_update(PATIENT, BookCb(a="how", k="c", m="call").pack()))
    await feed(env, cb_update(PATIENT, BookCb(a="how", k="c", m="chat").pack()))
    msgs = await _messages()
    assert len(msgs) == 1 and "Написати в цьому чаті" in msgs[0].text

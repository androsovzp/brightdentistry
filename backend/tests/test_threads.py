"""Група працівників з гілками: одна гілка — один пацієнт."""
from __future__ import annotations

import asyncio
import os

import pytest
from aiogram.exceptions import TelegramBadRequest, TelegramForbiddenError, TelegramRetryAfter
from sqlalchemy import func, select

from app.db.models import Staff, SupportDialog, SupportMessage
from app.db.session import session_scope
from app.services import panel_state, runtime, support, threads
from app.tg import texts
from app.tg.callbacks import DlgCb, SetCb, ThreadCb
from tests.conftest import ADMIN, HEAD, OUTSIDER, PATIENT, PATIENT2, cb_update, dlg_button, feed, msg_update, user

GROUP = -1001234567890
CHAT = {"id": GROUP, "type": "supergroup", "title": "Bright тест", "is_forum": True}
needs_pg = pytest.mark.skipif(not os.environ.get("TEST_DATABASE_URL"), reason="потрібен Postgres (TEST_DATABASE_URL)")


@pytest.fixture(autouse=True)
def fast_albums(monkeypatch):
    from app.tg.routers import threads as router

    monkeypatch.setattr(router, "ALBUM_WAIT", 0.5)  # менше не можна: на Postgres між фото альбому буває понад 0,05 с


async def go(env, update: dict) -> None:
    await feed(env, update)
    await threads.drain()


async def connect(env) -> None:
    async with session_scope() as s:
        await threads.connect(s, GROUP, "Bright тест", HEAD)
    await threads.sync_pending()


async def dialog(tg_id: int = PATIENT) -> SupportDialog:
    async with session_scope() as s:
        return await s.scalar(select(SupportDialog).where(SupportDialog.tg_user_id == tg_id))


async def staff_of(tg_id: int) -> int:
    async with session_scope() as s:
        return await s.scalar(select(Staff.id).where(Staff.tg_user_id == tg_id))


async def opened(env, text: str = "Вітаю") -> SupportDialog:
    await connect(env)
    await go(env, msg_update(PATIENT, text, message_id=10))
    return await dialog()


def wrote(env, uid: int, text: str | None, thread: int | None, **extra) -> dict:
    """Повідомлення людини в групі. Номери спільні з повідомленнями бота, як у Telegram."""
    return msg_update(uid, text, extra.pop("message_id", None) or next(env["tg"]._ids), chat=CHAT,
                      **({"message_thread_id": thread, "is_topic_message": True} if thread else {}), **extra)


def edited(update: dict, text: str) -> dict:
    return {"update_id": update["update_id"] + 10**6, "edited_message": update["message"] | {"text": text, "edit_date": 1}}


def calls(env, name: str) -> list:
    return [r for r in env["tg"].requests if type(r).__name__ == name]


def in_group(env) -> list[str]:
    return [r.text for r in calls(env, "SendMessage") if r.chat_id == GROUP]


def button(env, label: str) -> str:
    """callback_data останньої кнопки з такою назвою в групі."""
    for r in reversed(env["tg"].requests):
        markup = getattr(r, "reply_markup", None)
        if getattr(r, "chat_id", None) == GROUP and hasattr(markup, "inline_keyboard"):
            for b in (b for row in markup.inline_keyboard for b in row):
                if label in b.text:
                    return b.callback_data
    raise AssertionError(f"немає кнопки «{label}»")


def press(uid: int, data: str, thread: int, **extra) -> dict:
    update = cb_update(uid, data)
    update["callback_query"]["message"] |= {"chat": CHAT, "message_thread_id": thread, **extra}
    return update


def alerts(env) -> list[str]:
    return [r.text for r in calls(env, "AnswerCallbackQuery") if r.text]


def broken(env, monkeypatch, name: str, *errors) -> None:
    """Перші виклики методу `name` у групі закінчуються помилками."""
    orig, left = env["tg"].make_request, list(errors)

    async def make(bot, method, timeout=None):
        if type(method).__name__ == name and method.chat_id == GROUP and left:
            raise left.pop(0)(method)
        return await orig(bot, method, timeout)

    monkeypatch.setattr(env["tg"], "make_request", make)


# ------------------------------------------------ пацієнт → гілка
async def test_without_group_nothing_changes(env):
    await go(env, msg_update(PATIENT, "Вітаю"))
    assert (await dialog()).thread_rev == 0 and not calls(env, "CreateForumTopic")


async def test_patient_message_opens_one_thread(env):
    d = await opened(env, "Чи болить <після> чистки?")
    topic, = calls(env, "CreateForumTopic")
    assert topic.chat_id == GROUP and str(PATIENT) in topic.name and topic.icon_custom_emoji_id == threads.ICONS["new"]
    card, message = in_group(env)
    assert "start=dlg_" in card and "крапки" in card
    assert "Чи болить &lt;після&gt; чистки?" in message
    assert d.thread_id and d.thread_rev == d.thread_done
    await go(env, msg_update(PATIENT, "І ще одне", message_id=11))
    assert len(calls(env, "CreateForumTopic")) == 1 and "І ще одне" in in_group(env)[-1]
    # Черговий отримує особисте сповіщення з посиланням на гілку
    links = [b.url for r in env["tg"].sent(ADMIN) if r.reply_markup for row in r.reply_markup.inline_keyboard for b in row if b.url]
    assert links == [f"https://t.me/c/1234567890/{d.thread_id}"] * 2


async def test_photo_is_copied_with_caption(env):
    d = await opened(env)
    photo = [{"file_id": "f", "file_unique_id": "u", "width": 1, "height": 1}]
    await go(env, msg_update(PATIENT, message_id=12, photo=photo, caption="Мій знімок"))
    copy, = calls(env, "CopyMessage")
    assert (copy.chat_id, copy.from_chat_id, copy.message_id, copy.message_thread_id) == (GROUP, PATIENT, 12, d.thread_id)
    assert "Мій знімок" in copy.caption


async def test_photo_deleted_by_patient_leaves_a_trace(env, monkeypatch):
    await opened(env)
    broken(env, monkeypatch, "CopyMessage", lambda m: TelegramBadRequest(method=m, message="Bad Request: message to copy not found"))
    await go(env, msg_update(PATIENT, message_id=12, voice={"file_id": "f", "file_unique_id": "u", "duration": 1}))
    assert "Голосове" in in_group(env)[-1] and "не вдалося" in in_group(env)[-1]


async def test_file_from_panel_is_copied_to_thread(env):
    d = await opened(env)
    async with session_scope() as s:
        staff = await s.get(Staff, await staff_of(ADMIN))
        sent = await support.queue_reply(s, await s.get(SupportDialog, d.id), staff, "Ось направлення", "panel-1",
                                         media_type="document", media_meta={"file_id": "f"})
        lost = await support.queue_reply(s, await s.get(SupportDialog, d.id), staff, "", "panel-2", media_type="photo")
        ok, failed = await s.get(SupportMessage, sent), await s.get(SupportMessage, lost)
        ok.delivery_status, ok.tg_message_id = "ok", 77
        failed.delivery_status, failed.delivery_error = "failed", "бот заблоковано"
    await threads.sync_pending()
    copy, = calls(env, "CopyMessage")
    assert (copy.chat_id, copy.from_chat_id, copy.message_id, copy.message_thread_id) == (GROUP, PATIENT, 77, d.thread_id)
    assert "з адмінки" in copy.caption and "Ось направлення" in copy.caption
    assert any("Не доставлено" in t and "Фото" in t for t in in_group(env))  # копіювати нічого, але видно, що був файл


async def test_open_dialogs_appear_after_connecting(env):
    await go(env, msg_update(PATIENT, "Написано до підключення", message_id=10))
    await go(env, msg_update(PATIENT2, "Закрита", message_id=10))
    closed = await dialog(PATIENT2)
    await go(env, cb_update(ADMIN, (await dlg_button(closed.id, "close")).pack()))
    await connect(env)
    assert len(calls(env, "CreateForumTopic")) == 1 and "Написано до підключення" in in_group(env)[-1]


async def test_old_messages_are_shown_as_short_history(env):
    await go(env, msg_update(PATIENT, "Перше питання", message_id=10))
    d = await dialog()
    await go(env, cb_update(ADMIN, (await dlg_button(d.id, "reply")).pack()))
    await go(env, msg_update(ADMIN, "Перша відповідь"))
    await go(env, cb_update(ADMIN, DlgCb(a="send", d=d.id).pack()))
    await go(env, msg_update(PATIENT, "Друге питання", message_id=11))
    await connect(env)
    card, *rest = in_group(env)
    assert "Перше питання" in card and "Перша відповідь" in card and "Друге питання" not in card
    assert len([t for t in rest if "питання" in t]) == 1


# ------------------------------------------------ гілка → пацієнт
async def test_message_in_thread_goes_to_patient(env):
    d = await opened(env)
    env["tg"].clear()
    update = wrote(env, ADMIN, "Вітаємо! Так, *можна* <завтра>", d.thread_id)
    await go(env, update)
    await go(env, update)  # Telegram повторив апдейт
    sent, = env["tg"].sent(PATIENT)
    assert sent.text == f"Вітаємо! Так, *можна* &lt;завтра&gt;\n\n<i>{texts.SUPPORT_SIGNATURE}</i>"
    now = await dialog()
    assert now.assignee_staff_id == await staff_of(ADMIN) and not now.awaiting_reply and now.status == "in_work"
    confirm, = in_group(env)  # «Веде» окремим рядком не дублюємо, свою ж відповідь теж
    assert confirm.startswith("✅ Надіслано · веде")
    assert calls(env, "EditForumTopic")[-1].icon_custom_emoji_id == threads.ICONS["work"]


async def test_note_is_never_sent(env):
    d = await opened(env)
    env["tg"].clear()
    for text in (".передзвонити о 15:00", "  . пробіл перед крапкою", "...думаю"):
        await go(env, wrote(env, ADMIN, text, d.thread_id))
    assert env["tg"].sent(PATIENT) == [] and len(calls(env, "SetMessageReaction")) == 3
    assert (await dialog()).awaiting_reply


async def test_general_topic_and_other_groups_are_ignored(env):
    d = await opened(env)
    env["tg"].clear()
    await go(env, wrote(env, ADMIN, "Хто сьогодні черговий?", None))
    await go(env, wrote(env, ADMIN, "Інша тема", d.thread_id + 500))
    other = wrote(env, ADMIN, "Не та група", d.thread_id)
    other["message"]["chat"] = CHAT | {"id": GROUP - 1}
    await go(env, other)
    assert env["tg"].requests == []


async def test_only_staff_can_answer(env):
    d = await opened(env)
    env["tg"].clear()
    await go(env, wrote(env, OUTSIDER, "Я тут випадково", d.thread_id))
    anonymous = wrote(env, 1087968824, "Анонімно", d.thread_id)
    anonymous["message"]["from"]["is_bot"] = True
    await go(env, anonymous)
    await go(env, press(OUTSIDER, ThreadCb(a="close", d=d.id, m=99).pack(), d.thread_id))
    assert env["tg"].sent(PATIENT) == [] and (await dialog()).status == "new"
    stranger, anon = in_group(env)
    assert "немає серед працівників" in stranger and "Анонімність" in anon


async def test_colleague_dialog_needs_taking(env):
    d = await opened(env)
    await go(env, wrote(env, HEAD, "Я веду", d.thread_id))
    env["tg"].clear()
    update = wrote(env, ADMIN, "Моя відповідь", d.thread_id)
    await go(env, update)
    assert env["tg"].sent(PATIENT) == [] and "Не надіслано" in in_group(env)[-1]
    force = button(env, "Взяти собі й надіслати")
    original = update["message"]
    await go(env, press(HEAD, force, d.thread_id, reply_to_message=original))  # чужу відповідь не надішле ніхто інший
    assert env["tg"].sent(PATIENT) == []
    for _ in range(2):
        await go(env, press(ADMIN, force, d.thread_id, reply_to_message=original))
    assert ["Моя відповідь" in m.text for m in env["tg"].sent(PATIENT)] == [True]
    assert (await dialog()).assignee_staff_id == await staff_of(ADMIN)


async def test_force_stops_when_a_third_person_took_it(env):
    async with session_scope() as s:
        s.add(Staff(tg_user_id=3003, signature="Третя Тестова", role="admin"))
    d = await opened(env)
    await go(env, wrote(env, HEAD, "Я веду", d.thread_id))
    update = wrote(env, ADMIN, "Моя відповідь", d.thread_id)
    await go(env, update)
    force = button(env, "Взяти собі й надіслати")
    await go(env, press(HEAD, ThreadCb(a="to", d=d.id, s=await staff_of(HEAD), x=await staff_of(3003)).pack(), d.thread_id))
    env["tg"].clear()
    await go(env, press(ADMIN, force, d.thread_id, reply_to_message=update["message"]))
    assert env["tg"].sent(PATIENT) == [] and "Третя Тестова" in alerts(env)[-1]


@needs_pg
async def test_two_answers_at_the_same_second(env):
    d = await opened(env)
    env["tg"].clear()
    updates = [wrote(env, uid, "Відповідь", d.thread_id) for uid in (HEAD, ADMIN)]
    await asyncio.gather(*[feed(env, u) for u in updates])
    await threads.drain()
    assert len(env["tg"].sent(PATIENT)) == 1 and any("Не надіслано" in t for t in in_group(env))


async def test_answer_before_a_newer_question_keeps_waiting(env):
    d = await opened(env)
    late = wrote(env, ADMIN, "Відповідь на перше", d.thread_id)
    await go(env, msg_update(PATIENT, "Терміново болить", message_id=11))
    await go(env, late)
    assert (await dialog()).awaiting_reply
    assert calls(env, "EditForumTopic")[-1].icon_custom_emoji_id == threads.ICONS["wait"]
    await go(env, wrote(env, ADMIN, "Приходьте", d.thread_id))
    assert not (await dialog()).awaiting_reply


async def test_undelivered_answer_is_visible(env):
    d = await opened(env)
    env["tg"].forbidden.add(PATIENT)
    await go(env, wrote(env, ADMIN, "Відповідь", d.thread_id))
    assert "Не доставлено" in in_group(env)[-1] and "заблокував" in in_group(env)[-1]


async def test_too_long_and_command_are_not_sent(env):
    d = await opened(env)
    env["tg"].clear()
    await go(env, wrote(env, ADMIN, "а" * 4050, d.thread_id))
    await go(env, wrote(env, ADMIN, "/menu", d.thread_id))
    assert env["tg"].sent(PATIENT) == [] and all("Не надіслано" in t for t in in_group(env)) and len(in_group(env)) == 2


async def test_quote_is_kept(env):
    d = await opened(env)
    async with session_scope() as s:
        shown = await s.scalar(select(SupportMessage.thread_msg_id))
    quoted = {"message_id": shown, "date": 0, "chat": CHAT, "text": "…"}
    await go(env, wrote(env, ADMIN, "Саме на це", d.thread_id, reply_to_message=quoted))
    assert env["tg"].sent(PATIENT)[-1].reply_parameters.message_id == 10


# ------------------------------------------------ альбоми, виправлення, відкликання
async def album(env, d, *captions: str | None) -> None:
    photo = [{"file_id": "f", "file_unique_id": "u", "width": 1, "height": 1}]
    for caption in captions:
        await feed(env, wrote(env, ADMIN, None, d.thread_id, photo=photo, media_group_id="77", **({"caption": caption} if caption else {})))
    await threads.drain()


async def test_album_is_confirmed_once_and_withdrawn_together(env):
    d = await opened(env)
    env["tg"].clear()
    await album(env, d, "Знімки", None, None)
    copies = [c for c in calls(env, "CopyMessage") if c.chat_id == PATIENT]
    assert [bool(c.caption) for c in copies] == [True, False, False] and len(in_group(env)) == 1
    await go(env, press(ADMIN, button(env, "Відкликати"), d.thread_id))
    assert len([r for r in calls(env, "DeleteMessage") if r.chat_id == PATIENT]) == 3


async def test_album_note_is_not_sent_even_if_caption_is_last(env):
    d = await opened(env)
    env["tg"].clear()
    await album(env, d, None, None, ".для колег")
    assert calls(env, "CopyMessage") == []


async def test_withdraw_returns_dialog_to_waiting(env):
    d = await opened(env)
    await go(env, wrote(env, ADMIN, "Ой, не туди", d.thread_id))
    undo = button(env, "Відкликати")
    for _ in range(2):
        await go(env, press(HEAD, undo, d.thread_id))
    assert len([r for r in calls(env, "DeleteMessage") if r.chat_id == PATIENT]) == 1
    assert (await dialog()).awaiting_reply
    async with session_scope() as s:
        withdrawn = await s.scalar(select(SupportMessage).where(SupportMessage.direction == "out"))
        assert withdrawn.delivery_status == "deleted"
        assert panel_state._message(withdrawn, withdrawn.created_at)["delivery"] == "deleted"  # не помилка: панель не пропонує повтор


async def test_edit_changes_patient_copy(env):
    d = await opened(env)
    update = wrote(env, ADMIN, "О 15:00", d.thread_id)
    await go(env, update)
    await go(env, edited(update, "О 16:00"))
    edit, = [r for r in calls(env, "EditMessageText") if r.chat_id == PATIENT]
    assert "О 16:00" in edit.text
    await go(env, edited(update, ".О 16:00"))
    assert len([r for r in calls(env, "EditMessageText") if r.chat_id == PATIENT]) == 1 and "без змін" in in_group(env)[-1]


async def test_edit_of_a_note_is_not_sent(env):
    d = await opened(env)
    update = wrote(env, ADMIN, ".нотатка", d.thread_id)
    await go(env, update)
    env["tg"].clear()
    await go(env, edited(update, "нотатка"))
    assert env["tg"].requests == []


# ------------------------------------------------ кнопки й стан
async def test_close_and_new_message_reopens(env):
    d = await opened(env)
    await go(env, wrote(env, ADMIN, "Готово", d.thread_id))
    await go(env, press(ADMIN, button(env, "Закрити"), d.thread_id))
    assert (await dialog()).status == "closed" and len(calls(env, "CloseForumTopic")) == 1
    assert in_group(env)[-1].startswith("✅ Розмову закрито ·")
    await go(env, msg_update(PATIENT, "Ще питання", message_id=11))
    names = [type(r).__name__ for r in env["tg"].requests if getattr(r, "chat_id", None) == GROUP]
    assert "SendMessage" in names[names.index("ReopenForumTopic"):] and "Ще питання" in in_group(env)[-2]
    assert calls(env, "EditForumTopic")[-1].icon_custom_emoji_id == threads.ICONS["new"]


async def test_old_close_button_does_not_hide_a_newer_message(env):
    d = await opened(env)
    close = button(env, "Закрити")
    await go(env, msg_update(PATIENT, "Терміново", message_id=11))
    await go(env, press(ADMIN, close, d.thread_id))
    assert (await dialog()).status == "new" and "новіше повідомлення" in alerts(env)[-1]


async def test_old_take_button_warns_first(env):
    d = await opened(env)
    take = button(env, "Взяти")
    await go(env, press(HEAD, take, d.thread_id))
    await go(env, press(ADMIN, take, d.thread_id))
    assert (await dialog()).assignee_staff_id == await staff_of(HEAD) and "Розмову веде" in alerts(env)[-1]
    fresh = calls(env, "EditMessageReplyMarkup")[-1].reply_markup.inline_keyboard[0][0]
    assert fresh.text == "✋ Взяти собі"
    await go(env, press(ADMIN, fresh.callback_data, d.thread_id))
    assert (await dialog()).assignee_staff_id == await staff_of(ADMIN)


async def test_handover_from_thread(env):
    d = await opened(env)
    await go(env, press(ADMIN, button(env, "Передати"), d.thread_id))
    head = await staff_of(HEAD)
    target = next(b for row in calls(env, "EditMessageReplyMarkup")[-1].reply_markup.inline_keyboard for b in row
                  if ThreadCb.unpack(b.callback_data).x == head)
    env["tg"].clear()
    await go(env, press(ADMIN, target.callback_data, d.thread_id))
    assert any("Вам передали діалог" in t for t in env["tg"].texts(HEAD)) and any("Веде:" in t for t in in_group(env))


async def test_actions_in_private_admin_are_shown_in_thread(env):
    d = await opened(env)
    await go(env, cb_update(ADMIN, (await dlg_button(d.id, "reply")).pack()))
    await go(env, msg_update(ADMIN, "З адмінки"))
    env["tg"].clear()
    await go(env, cb_update(ADMIN, DlgCb(a="send", d=d.id).pack()))
    assert len([t for t in in_group(env) if "З адмінки" in t and "(з адмінки)" in t]) == 1
    await go(env, cb_update(ADMIN, (await dlg_button(d.id, "close")).pack()))
    assert len(calls(env, "CloseForumTopic")) == 1


async def test_thread_closed_by_hand(env):
    d = await opened(env)
    await go(env, wrote(env, ADMIN, None, d.thread_id, forum_topic_closed={}))
    assert (await dialog()).status == "closed"
    await go(env, msg_update(PATIENT, "Ще питання", message_id=11))
    assert len(calls(env, "ReopenForumTopic")) == 1


async def test_own_service_messages_are_removed(env):
    d = await opened(env)
    own = wrote(env, 42, None, d.thread_id, forum_topic_edited={"icon_custom_emoji_id": "1"})
    own["message"]["from"] |= {"is_bot": True}
    await go(env, own)
    assert calls(env, "DeleteMessage")[-1].message_id == own["message"]["message_id"]


# ------------------------------------------------ збої Telegram
async def test_deleted_thread_is_created_again(env, monkeypatch):
    d = await opened(env)
    broken(env, monkeypatch, "SendMessage", lambda m: TelegramBadRequest(method=m, message="Bad Request: message thread not found"))
    await go(env, msg_update(PATIENT, "Ви тут?", message_id=11))
    now = await dialog()
    assert len(calls(env, "CreateForumTopic")) == 2 and now.thread_id != d.thread_id and now.thread_rev == now.thread_done
    assert "Ви тут?" in in_group(env)[-1]


async def test_too_many_requests_waits_and_continues(env, monkeypatch):
    await connect(env)
    broken(env, monkeypatch, "SendMessage", lambda m: TelegramRetryAfter(method=m, message="Too Many Requests", retry_after=0))
    await go(env, msg_update(PATIENT, "Вітаю", message_id=10))
    assert len(in_group(env)) == 2


async def test_broken_group_does_not_lose_messages(env, monkeypatch):
    await connect(env)
    errors = [lambda m: TelegramForbiddenError(method=m, message="Forbidden: bot is not a member")] * 2
    broken(env, monkeypatch, "CreateForumTopic", *errors)
    await go(env, msg_update(PATIENT, "Вітаю", message_id=10))
    assert any("Нове повідомлення" in t for t in env["tg"].texts(ADMIN))  # особисте сповіщення дійшло
    await threads.sync_pending()
    assert len([t for t in env["tg"].texts(HEAD) if "Не вдається писати" in t]) == 1  # раз на день, а не щохвилини
    await threads.sync_pending()
    assert "Вітаю" in in_group(env)[-1]


# ------------------------------------------------ підключення і склад групи
async def test_connect_command(env):
    for uid, forum, rights, expected in ((OUTSIDER, True, True, None), (ADMIN, True, True, None), (HEAD, False, True, "Теми"),
                                         (HEAD, True, False, "Керування темами"), (HEAD, True, True, "Групу підключено")):
        env["tg"].clear()
        env["tg"].bot_rights = {"can_manage_topics": rights, "can_delete_messages": True}
        update = wrote(env, uid, "/connect", None)
        update["message"]["chat"] = CHAT | {"is_forum": forum}
        await go(env, update)
        if expected is None:
            assert env["tg"].requests == []
        else:
            assert expected in in_group(env)[-1]
        assert bool(threads.group_id()) == (expected == "Групу підключено")
    assert "Блокування користувачів" in in_group(env)[-1]


async def test_settings_screen_disconnects(env):
    await connect(env)
    await go(env, cb_update(HEAD, SetCb(a="grp").pack()))
    assert "Bright тест" in env["tg"].texts(HEAD)[-1]
    await go(env, cb_update(ADMIN, SetCb(a="grpoff").pack()))
    assert threads.group_id()
    await go(env, cb_update(HEAD, SetCb(a="grpoff").pack()))
    assert threads.group_id() is None
    await go(env, msg_update(PATIENT, "Вітаю"))
    assert not calls(env, "CreateForumTopic")


async def test_former_staff_is_removed_from_group(env):
    await connect(env)
    await go(env, cb_update(HEAD, SetCb(a="offok", i=await staff_of(ADMIN)).pack()))
    ban, = calls(env, "BanChatMember")
    assert (ban.chat_id, ban.user_id) == (GROUP, ADMIN) and len(calls(env, "UnbanChatMember")) == 1


async def test_stranger_in_group_is_reported(env):
    await connect(env)
    await go(env, wrote(env, HEAD, None, None, new_chat_members=[user(ADMIN), user(OUTSIDER, "Чужа")]))
    note = env["tg"].texts(HEAD)[-1]
    assert "Чужа" in note and str(ADMIN) not in note


async def test_bot_removed_from_group(env):
    await connect(env)
    me = {"id": 42, "is_bot": True, "first_name": "Bright"}
    await go(env, {"update_id": 10**7, "my_chat_member": {
        "chat": CHAT, "from": user(HEAD), "date": 1, "old_chat_member": {"status": "member", "user": me},
        "new_chat_member": {"status": "left", "user": me}}})
    assert threads.group_id() is None and any("видалили з групи" in t for t in env["tg"].texts(HEAD))


async def test_link_from_thread_opens_dialog_in_bot(env):
    d = await opened(env)
    await go(env, msg_update(ADMIN, f"/start dlg_{d.id}"))
    assert f"Діалог #{d.id}" in env["tg"].texts(ADMIN)[-1]
    await go(env, msg_update(PATIENT2, f"/start dlg_{d.id}"))
    assert not any("Діалог #" in t for t in env["tg"].texts(PATIENT2))


async def test_group_setting_survives_restart(env):
    await connect(env)
    runtime.reset()
    async with session_scope() as s:
        await runtime.load(s)
        assert await s.scalar(select(func.count()).select_from(SupportDialog)) == 0
    assert threads.group_id() == GROUP

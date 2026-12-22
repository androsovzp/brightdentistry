"""Спільні фікстури: тимчасова SQLite, підмінена сесія Telegram, демо-ClinicCards, фіксований час."""
from __future__ import annotations

import itertools
import os
from collections.abc import AsyncGenerator
from datetime import UTC, datetime
from typing import Any

import pytest
import pytest_asyncio
import time_machine
from aiogram import Bot
from aiogram.client.session.base import BaseSession
from aiogram.exceptions import TelegramBadRequest, TelegramForbiddenError
from aiogram.methods import TelegramMethod
from aiogram.types import (
    BotDescription,
    BotFullInfo,
    BotShortDescription,
    Chat,
    ChatMemberAdministrator,
    File,
    ForumTopic,
    Message,
    MessageId,
    Update,
    User,
    WebhookInfo,
)

# Налаштування до імпорту застосунку
os.environ.update({
    "BRIGHT_BOT_TOKEN": "42:TEST",
    "CLINICCARDS_MODE": "demo",
    "BRIGHT_HEAD_ADMIN_IDS": "1001",
    "BRIGHT_ADMIN_IDS": "1002",
    "BRIGHT_DUTY_ADMIN_ID": "1002",
    "PATIENT_SEND_ALLOWLIST": "2001,2002",
    "PATIENT_SEND_RESTRICTED": "true",
    "SCHEDULER_ENABLED": "false",
    "BOT_RUN_MODE": "polling",
})

from app.config import Settings  # noqa: E402

# Тести не читають локальні .env-файли (ні реальний ключ ClinicCards, ні чиїсь прапорці)
Settings.model_config["env_file"] = None

HEAD, ADMIN, PATIENT, PATIENT2, OUTSIDER = 1001, 1002, 2001, 2002, 2003
# Понеділок, 7 грудня 2026, 11:00 за Києвом (09:00 UTC) — клініка працює
FROZEN = datetime(2026, 12, 7, 9, 0, tzinfo=UTC)


class MockedSession(BaseSession):
    """Записує всі виклики Bot API і повертає правдоподібні відповіді."""

    def __init__(self) -> None:
        super().__init__()
        self.requests: list[TelegramMethod] = []
        self._ids = itertools.count(1000)
        self.forbidden: set[int] = set()
        self.webhook_url = ""
        self.bot_rights: dict[str, bool] = {}
        self.files: dict[str, bytes] = {}  # file_id -> вміст
        self.not_a_photo = False

    async def close(self) -> None:
        return None

    async def stream_content(self, url: str, *args: Any, **kwargs: Any):
        content = self.files[url.rpartition("/")[2]]
        for i in range(0, len(content), 4):
            yield content[i:i + 4]

    async def make_request(self, bot: Bot, method: TelegramMethod, timeout: int | None = None) -> Any:
        self.requests.append(method)
        name = type(method).__name__
        chat_id = getattr(method, "chat_id", None)
        if chat_id in self.forbidden:
            raise TelegramForbiddenError(method=method, message="Forbidden: bot was blocked by the user")
        if name == "SendMessage":
            return Message(message_id=next(self._ids), date=datetime.now(UTC),
                           chat=Chat(id=chat_id, type="private"), text=method.text)
        if name in ("SendPhoto", "SendDocument", "SendVideo", "SendAudio"):
            kind = name[4:].lower()
            if kind == "photo" and self.not_a_photo:
                raise TelegramBadRequest(method=method, message="Bad Request: PHOTO_INVALID_DIMENSIONS")
            file = getattr(method, kind)
            content = b"".join([chunk async for chunk in file.read(bot)])
            file_id = f"sent{next(self._ids)}"
            self.files[file_id] = content
            data = {"file_id": file_id, "file_unique_id": file_id, "file_size": len(content)}
            if kind == "photo":
                media: Any = [data | {"width": 90, "height": 60}, data | {"width": 900, "height": 600}]
            elif kind == "document":
                media = data | {"file_name": file.filename, "mime_type": "application/octet-stream"}
            else:
                media = data | {"width": 640, "height": 480, "duration": 5, "mime_type": "video/mp4" if kind == "video" else "audio/mpeg"}
            return Message.model_validate({"message_id": next(self._ids), "date": int(datetime.now(UTC).timestamp()),
                                           "chat": {"id": chat_id, "type": "private"}, "caption": method.caption, kind: media})
        if name == "GetFile":
            if method.file_id not in self.files:
                raise TelegramBadRequest(method=method, message="Bad Request: wrong file_id or the file is temporarily unavailable")
            return File(file_id=method.file_id, file_unique_id="u", file_size=len(self.files[method.file_id]), file_path=f"documents/{method.file_id}")
        if name == "CopyMessage":
            return MessageId(message_id=next(self._ids))
        if name == "CreateForumTopic":
            return ForumTopic(message_thread_id=next(self._ids), name=method.name, icon_color=0)
        if name == "GetChatMember":
            return ChatMemberAdministrator.model_construct(status="administrator", user=User(id=42, is_bot=True, first_name="Bright"),
                                                           **self.bot_rights)
        if name == "GetMe":
            return BotFullInfo(id=42, is_bot=True, first_name="Bright", username="bright_test_bot",
                               can_join_groups=False, can_read_all_group_messages=False, supports_guest_queries=False,
                               supports_inline_queries=False, needs_inline_query_location=False, can_connect_to_business=False,
                               has_main_web_app=False, has_topics_enabled=False, allows_users_to_create_topics=False,
                               has_topic_sidebar=False, can_manage_bots=False, supports_join_request_queries=False)
        if name == "GetWebhookInfo":
            return WebhookInfo(url=self.webhook_url, has_custom_certificate=False, pending_update_count=0)
        if name == "GetMyDescription":
            return BotDescription(description="")
        if name == "GetMyShortDescription":
            return BotShortDescription(short_description="")
        return True

    # ---- допоміжне для перевірок
    def sent(self, chat_id: int | None = None) -> list[Any]:
        return [r for r in self.requests if type(r).__name__ == "SendMessage" and (chat_id is None or r.chat_id == chat_id)]

    def texts(self, chat_id: int | None = None) -> list[str]:
        out = [r.text for r in self.sent(chat_id)]
        out += [r.text for r in self.requests if type(r).__name__ == "EditMessageText" and (chat_id is None or r.chat_id == chat_id)]
        return out

    def clear(self) -> None:
        self.requests.clear()


@pytest.fixture(autouse=True)
def frozen_time():
    with time_machine.travel(FROZEN, tick=False) as traveller:
        yield traveller


@pytest_asyncio.fixture(autouse=True)
async def env(tmp_path, monkeypatch, frozen_time) -> AsyncGenerator[dict, None]:
    from app.config import get_settings
    from app.db.session import create_all, dispose_engine, init_engine, session_scope
    from app.services.cliniccards import set_cc
    from app.services.cliniccards.demo import DemoClinicCards
    from app.services.staff import seed_staff
    from app.tg import dispatcher

    # TEST_DATABASE_URL=postgresql://… — прогнати ті самі тести на Postgres (схема перестворюється на кожен тест)
    pg_url = os.environ.get("TEST_DATABASE_URL")
    monkeypatch.setenv("DATABASE_URL", pg_url or f"sqlite+aiosqlite:///{(tmp_path / 'test.db').as_posix()}")
    get_settings.cache_clear()
    from app.services import events, runtime, texts_store

    monkeypatch.setattr(events, "STRICT", True)  # помилка в описі події — помилка тесту
    runtime.reset()
    texts_store.reset_all()
    init_engine()
    if pg_url:
        from app.db.models import Base
        from app.db.session import get_engine

        async with get_engine().begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
    await create_all()
    async with session_scope() as s:
        await seed_staff(s)
        from app.services.traffic import seed_sources

        await seed_sources(s)
    cc = DemoClinicCards()
    set_cc(cc)
    session = MockedSession()
    bot = Bot("42:TEST", session=session)
    dispatcher.set_bot(bot)
    dispatcher.reset_dispatcher()
    yield {"bot": bot, "tg": session, "cc": cc}
    set_cc(None)
    dispatcher.set_bot(None)
    dispatcher.reset_dispatcher()
    await dispose_engine()
    get_settings.cache_clear()


_update_ids = itertools.count(1)
_msg_ids = itertools.count(500)


def user(uid: int, first: str = "Тест") -> dict:
    return {"id": uid, "is_bot": False, "first_name": f"{first}{uid}", "username": f"user{uid}"}


def msg_update(uid: int, text: str | None = None, message_id: int | None = None, **extra: Any) -> dict:
    message = {"message_id": message_id or next(_msg_ids), "date": int(datetime.now(UTC).timestamp()),
               "chat": {"id": uid, "type": "private"}, "from": user(uid)}
    if text is not None:
        message["text"] = text
        if text.startswith("/"):
            message["entities"] = [{"type": "bot_command", "offset": 0, "length": len(text.split()[0])}]
    message.update(extra)
    return {"update_id": next(_update_ids), "message": message}


def cb_update(uid: int, data: str, message_id: int = 77, text: str = "…") -> dict:
    return {"update_id": next(_update_ids), "callback_query": {
        "id": str(next(_update_ids)), "from": user(uid), "chat_instance": "ci", "data": data,
        "message": {"message_id": message_id, "date": int(datetime.now(UTC).timestamp()),
                    "chat": {"id": uid, "type": "private"}, "text": text}}}


async def feed(env: dict, update: dict) -> None:
    from app.tg.dispatcher import get_dispatcher

    await get_dispatcher().feed_update(env["bot"], Update.model_validate(update))


async def link_demo_patient(tg_id: int = PATIENT) -> None:
    """Підтверджена прив'язка демо-картки + дзеркало візитів."""
    from aiogram.types import User

    from app.db.session import session_scope
    from app.services import linking, sync
    from app.services.cliniccards import get_cc
    from app.services.patients import upsert_patients
    from app.services.users import upsert_tg_user

    async with session_scope() as s:
        await upsert_tg_user(s, User(**user(tg_id)))
        await upsert_patients(s, await get_cc().get_patients_page(500, 0))
        await linking.confirm_link(s, "demo-1", tg_id, relation="self", source="manual", staff_tg_id=HEAD)
    from app.tg.dispatcher import get_bot

    await sync.sync_short(get_bot())


async def dlg_button(dialog_id: int, a: str, x: int = 0):
    """Кнопка розмови такою, якою її видно на щойно відкритому екрані. Збережена наперед — це кнопка застарілого екрана."""
    from app.db.models import SupportDialog
    from app.db.session import session_scope
    from app.services import support
    from app.tg.callbacks import DlgActCb

    async with session_scope() as s:
        dialog = await s.get(SupportDialog, dialog_id)
        return DlgActCb(a=a, d=dialog_id, s=support.leader_id(dialog) or 0, m=await support.last_in_id(s, dialog_id), x=x)

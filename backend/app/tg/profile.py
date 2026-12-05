"""Профіль бота в Telegram: опис перед Start, команди (/menu), команди адмінки для працівників."""
from __future__ import annotations

import logging

from aiogram import Bot
from aiogram.exceptions import TelegramAPIError
from aiogram.types import BotCommand, BotCommandScopeAllPrivateChats, BotCommandScopeChat, MenuButtonCommands

from app.db.models import Staff
from app.tg import texts

log = logging.getLogger("bot")

PATIENT_COMMANDS = [BotCommand(command="menu", description="🏠 Головне меню")]
STAFF_COMMANDS = PATIENT_COMMANDS + [BotCommand(command="admin", description="⚙️ Адмінка")]


async def setup_bot_profile(bot: Bot, staff: list[Staff]) -> None:
    """Пише в Telegram лише те, що змінилось (метод викликається на кожному старті)."""
    try:
        if (await bot.get_my_description()).description != texts.BOT_DESCRIPTION:
            await bot.set_my_description(texts.BOT_DESCRIPTION)
        if (await bot.get_my_short_description()).short_description != texts.BOT_SHORT_DESCRIPTION:
            await bot.set_my_short_description(texts.BOT_SHORT_DESCRIPTION)
        await bot.set_my_commands(PATIENT_COMMANDS, scope=BotCommandScopeAllPrivateChats())
        for s in staff:
            try:
                await bot.set_my_commands(STAFF_COMMANDS, scope=BotCommandScopeChat(chat_id=s.tg_user_id))
            except TelegramAPIError:  # працівник ще не запускав бота
                log.info("Staff %s has not started the bot yet", s.signature)
        await bot.set_chat_menu_button(menu_button=MenuButtonCommands())
    except TelegramAPIError:
        log.exception("Failed to set up bot profile")

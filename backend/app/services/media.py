"""Вкладення розмов: що запам'ятати про файл, як віддати його панелі й як надіслати пацієнтові.

Самі файли лежать у Telegram, копій у себе не тримаємо. У базі — лише file_id та опис (`SupportMessage.media_meta`).
"""
from __future__ import annotations

import logging
import re
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

from aiogram import Bot
from aiogram.exceptions import TelegramBadRequest
from aiogram.types import FSInputFile, Message

log = logging.getLogger("media")

KINDS = ("photo", "document", "voice", "video", "video_note", "audio", "sticker")
DOWNLOAD_LIMIT = 20 * 1024 * 1024  # більших файлів Telegram ботам не віддає
PHOTO_LIMIT = 10 * 1024 * 1024
PREVIEW_SIDE = 320  # для стрічки досить найменшого розміру, не меншого за цей
CAPTION_LIMIT = 900  # у Telegram 1024 разом із підписом відділу
TRANSFER_TIMEOUT = 180

# Лише ці типи браузер показує сам. Решта (HTML, SVG, PDF…) — завжди «завантажити»: чужий файл не виконається на адресі панелі
SAFE_MIME = {"image/jpeg", "image/png", "image/webp", "image/gif", "audio/ogg", "audio/mpeg", "audio/mp4", "audio/x-m4a",
             "video/mp4", "video/webm"}
DEFAULT_MIME = {"photo": "image/jpeg", "voice": "audio/ogg", "video": "video/mp4", "video_note": "video/mp4", "audio": "audio/mpeg",
                "sticker": "image/webp"}
SEND_AS = {"image/jpeg": "photo", "image/png": "photo", "image/webp": "photo", "video/mp4": "video", "audio/mpeg": "audio",
           "audio/mp4": "audio", "audio/x-m4a": "audio"}


class Unavailable(Exception):
    """Telegram не віддає цей файл."""


def kind_of(message: Any) -> str | None:
    return next((kind for kind in KINDS if getattr(message, kind, None)), None)


def describe(message: Any) -> dict | None:
    """Опис вкладення для бази. message — Message; з MessageId (copy_message) описувати нічого."""
    kind = kind_of(message)
    if kind is None:
        return None
    file = getattr(message, kind)
    if kind == "photo":  # та сама світлина в кількох розмірах
        sizes = sorted(file, key=lambda p: p.width * p.height)
        file = sizes[-1]
        thumb = next((p for p in sizes if max(p.width, p.height) >= PREVIEW_SIDE), file)
    else:
        thumb = getattr(file, "thumbnail", None)
    mime = getattr(file, "mime_type", None) or DEFAULT_MIME.get(kind)
    if kind == "sticker" and (file.is_animated or file.is_video):
        mime = "video/webm" if file.is_video else "application/x-tgsticker"
    side = getattr(file, "length", None)  # відеоповідомлення — квадрат
    meta = {"file_id": file.file_id, "thumb_id": thumb.file_id if thumb else None, "name": clean_name(getattr(file, "file_name", None)),
            "mime": mime, "size": file.file_size, "duration": getattr(file, "duration", None),
            "w": getattr(file, "width", side), "h": getattr(file, "height", side)}
    return {k: v for k, v in meta.items() if v is not None}


def clean_name(name: str | None) -> str | None:
    """Назва файлу від людини: без шляху, лапок і керівних символів."""
    name = re.sub(r'[\x00-\x1f\x7f"\\/:*?<>|\u202a-\u202e\u2066-\u2069]+', " ", name or "").strip(" .")
    name = re.sub(r"\s+(\.\w+)$", r"\1", name)
    if len(name) > 120:
        stem, dot, ext = name.rpartition(".")
        name = f"{stem[:110]}.{ext}" if dot and len(ext) <= 8 else name[:120]
    return name or None


def for_panel(kind: str, meta: dict | None) -> dict:
    """Те, що бачить панель: без file_id. why — чому файл не відкрити."""
    meta = meta or {}
    out = {"type": kind} | {k: meta[k] for k in ("name", "size", "duration", "w", "h") if k in meta}
    if "thumb_id" in meta:
        out["thumb"] = True
    if meta.get("mime") in SAFE_MIME:
        out["mime"] = meta["mime"]
    if "file_id" not in meta:
        out["why"] = "old"
    elif meta.get("size", 0) > DOWNLOAD_LIMIT:
        out["why"] = "big"
    return out


async def fetch(bot: Bot, file_id: str) -> tuple[int | None, AsyncIterator[bytes]]:
    """Розмір і вміст файлу. Адреса файлу містить токен бота, тому тексти помилок звідси не виходять ні в журнал, ні в панель."""
    try:
        file = await bot.get_file(file_id)
    except TelegramBadRequest:
        raise Unavailable from None
    if not file.file_path:
        raise Unavailable
    chunks = bot.session.stream_content(bot.session.api.file_url(bot.token, file.file_path), timeout=TRANSFER_TIMEOUT)
    try:
        first = await anext(chunks, b"")  # якщо Telegram відмовить, дізнаємося до початку відповіді
    except Exception as exc:
        log.warning("Telegram file download failed: %s", exc.__class__.__name__)
        raise Unavailable from None

    async def body() -> AsyncIterator[bytes]:
        yield first
        try:
            async for chunk in chunks:
                yield chunk
        except Exception as exc:  # відповідь вийде коротшою за Content-Length, і браузер побачить збій
            log.warning("Telegram file download interrupted: %s", exc.__class__.__name__)

    return file.file_size, body()


def send_kind(mime: str, size: int) -> str:
    kind = SEND_AS.get(mime, "document")
    return "document" if kind == "photo" and size > PHOTO_LIMIT else kind


async def send(bot: Bot, chat_id: int, kind: str, path: Path, name: str | None, caption: str | None) -> Message:
    file = FSInputFile(path, filename=name or "file")
    if kind != "document":
        try:
            return await getattr(bot, f"send_{kind}")(chat_id, file, caption=caption, request_timeout=TRANSFER_TIMEOUT)
        except TelegramBadRequest:  # надто витягнуте фото, незвичне відео: файлом Telegram його прийме
            log.info("Telegram did not take the file as %s, sending as a document", kind)
    return await bot.send_document(chat_id, file, caption=caption, request_timeout=TRANSFER_TIMEOUT)

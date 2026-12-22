"""Файли з панелі на шляху до пацієнта: лежать у тимчасовій теці, доки відповідь не надіслано."""
from __future__ import annotations

import secrets
import tempfile
import time
from collections.abc import AsyncIterable
from dataclasses import dataclass
from pathlib import Path

LIMIT = 50 * 1024 * 1024  # більших файлів бот надіслати не може
TOTAL_LIMIT = 500 * 1024 * 1024
TTL = 30 * 60


class TooBig(Exception):
    pass


@dataclass
class Upload:
    staff_id: int
    path: Path
    size: int
    at: float

    def delete(self) -> None:
        self.path.unlink(missing_ok=True)


_uploads: dict[str, Upload] = {}


def _cleanup() -> None:
    for key in [k for k, u in _uploads.items() if time.monotonic() - u.at > TTL]:
        _uploads.pop(key).delete()


async def save(staff_id: int, chunks: AsyncIterable[bytes]) -> str:
    _cleanup()
    left = min(LIMIT, TOTAL_LIMIT - sum(u.size for u in _uploads.values()))
    size = 0
    with tempfile.NamedTemporaryFile(prefix="bright-", delete=False) as f:
        upload = Upload(staff_id, Path(f.name), 0, time.monotonic())
        try:
            async for chunk in chunks:
                size += len(chunk)
                if size > left:
                    raise TooBig
                f.write(chunk)
        except BaseException:  # зокрема обрив зв'язку посеред файлу
            f.close()
            upload.delete()
            raise
    upload.size = size
    key = secrets.token_urlsafe(24)
    _uploads[key] = upload
    return key


def take(key: str, staff_id: int) -> Upload | None:
    """Забирає файл: далі за його видалення відповідає той, хто забрав. Чужий файл узяти не можна."""
    _cleanup()
    upload = _uploads.get(key)
    if upload is None or upload.staff_id != staff_id:
        return None
    return _uploads.pop(key)

from __future__ import annotations

from app.config import get_settings
from app.services import runtime
from app.services.cliniccards.client import ClinicCardsClient, ClinicCardsError, ClinicCardsPort, ReadOnlyViolation, VisitNoteRequired
from app.services.cliniccards.demo import DemoClinicCards

_client: ClinicCardsPort | None = None


def get_cc() -> ClinicCardsPort:
    """Один клієнт на процес. Режим — CLINICCARDS_MODE (demo | live)."""
    global _client
    if _client is None:
        s = get_settings()
        if s.cliniccards_mode == "live":
            _client = ClinicCardsClient(s.cliniccards_base_url, s.cliniccards_api_key, s.cliniccards_timeout,
                                        allow_writes=lambda: runtime.flag("cliniccards_write_enabled"))
        else:
            _client = DemoClinicCards()
    return _client


def set_cc(client: ClinicCardsPort | None) -> None:
    """Для тестів."""
    global _client
    _client = client


async def close_cc() -> None:
    global _client
    if _client is not None:
        await _client.aclose()
    _client = None


__all__ = ["ClinicCardsError", "ReadOnlyViolation", "VisitNoteRequired", "get_cc", "set_cc", "close_cc", "ClinicCardsPort"]

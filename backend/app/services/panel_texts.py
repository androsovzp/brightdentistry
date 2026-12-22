"""«Тексти бота» у вебпанелі: ті самі тексти, правила й збереження, що й у «📝 Тексти бота» в адмінці бота.

Значення беремо з бази (text_overrides), а не з пам'яті процесу: під час деплою працюють два інстанси,
і панель має показати те, що вже збережено, навіть якщо цей інстанс ще не підхопив зміну.
"""
from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Staff, TextOverride
from app.services import events
from app.services import texts_store as ts
from app.services.panel_state import _ms


class Changed(Exception):
    """Текст щойно змінив колега: зберігати поверх не можна, спершу треба побачити його версію."""


class Invalid(Exception):
    def __init__(self, why: str) -> None:
        super().__init__(why)
        self.why = why


def _item(key: str, row: TextOverride | None, authors: dict[int, str]) -> dict[str, Any]:
    value = row.value if row else ts.DEFAULTS[key]
    return {
        "key": key, "group": ts.group_of(key), "label": ts.label(key), "kind": ts.kind(key), "limit": ts.limit_of(key),
        "placeholders": [{"name": n, "label": t} for n, t in ts.PLACEHOLDERS.get(key, {}).items()],
        "value": value, "standard": ts.DEFAULTS[key], "changed": value != ts.DEFAULTS[key],
        "changedAt": _ms(row.updated_at) if row else None,
        "changedBy": authors.get(row.updated_by) if row and row.updated_by else None,
    }


async def _authors(session: AsyncSession) -> dict[int, str]:
    return {s.tg_user_id: s.signature for s in await session.scalars(select(Staff))}


async def listing(session: AsyncSession) -> dict[str, Any]:
    rows = {r.key: r for r in await session.scalars(select(TextOverride))}
    authors = await _authors(session)
    return {
        "groups": list(ts.GROUPS),
        "sample": ts.SAMPLE,
        "texts": [_item(k, rows.get(k), authors) for k in ts.editable()],
    }


async def _stored(session: AsyncSession, key: str, base: str) -> TextOverride | None:
    if key not in ts.DEFAULTS or key in ts.NOT_EDITABLE:
        raise KeyError(key)
    row = await session.get(TextOverride, key, with_for_update=True)
    if (row.value if row else ts.DEFAULTS[key]) != base:
        raise Changed
    return row


async def save(session: AsyncSession, staff: Staff, key: str, value: str, base: str) -> dict[str, Any]:
    """base — текст, який людина бачила, коли почала правити."""
    await _stored(session, key, base)
    value = value.strip()
    check = ts.validate(key, value)
    if check.error:
        raise Invalid(check.error)
    await ts.save(session, key, value, staff.tg_user_id)
    events.track(session, "text.change", staff_id=staff.id, key=key, action="save", via="panel")
    return _item(key, await session.get(TextOverride, key), await _authors(session))


async def restore(session: AsyncSession, staff: Staff, key: str, base: str) -> dict[str, Any]:
    await _stored(session, key, base)
    await ts.restore(session, key, staff.tg_user_id)
    events.track(session, "text.change", staff_id=staff.id, key=key, action="reset", via="panel")
    return _item(key, None, {})

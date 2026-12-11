"""FSM-стани в таблиці fsm_states: незавершений відгук чи відповідь адміністратора переживають деплой.

Під час обробки апдейту стан пишеться в ту саму сесію БД (commit робить DbSessionMiddleware),
поза апдейтом — у власну короткочасну сесію.
"""
from __future__ import annotations

from collections.abc import Mapping
from contextlib import asynccontextmanager
from datetime import timedelta
from typing import Any

from aiogram.fsm.state import State
from aiogram.fsm.storage.base import BaseStorage, DefaultKeyBuilder, StateType, StorageKey
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc
from app.config import get_settings
from app.db.models import FsmState
from app.db.session import current_session, get_sessionmaker


@asynccontextmanager
async def _session():
    shared = current_session.get()
    if shared is not None:
        yield shared
        return
    async with get_sessionmaker()() as own:
        yield own
        await own.commit()


class SqlStorage(BaseStorage):
    def __init__(self) -> None:
        self._kb = DefaultKeyBuilder(with_destiny=True)

    @staticmethod
    async def _row(session: AsyncSession, key: str) -> FsmState | None:
        return await session.get(FsmState, key)

    async def _load(self, key: str) -> tuple[str | None, dict[str, Any]]:
        async with _session() as session:
            row = await self._row(session, key)
            if row is None:
                return None, {}
            # Незавершене введення «протухає»: інакше питання, написане через день, стало б коментарем до анкети
            ttl = timedelta(minutes=get_settings().fsm_state_ttl_minutes)
            state = row.state if row.updated_at >= now_utc() - ttl else None
            return state, dict(row.data or {})

    async def _save(self, key: str, state: str | None, data: dict[str, Any]) -> None:
        async with _session() as session:
            row = await self._row(session, key)
            if state is None and not data:
                if row is not None:
                    await session.delete(row)
            elif row is None:
                session.add(FsmState(key=key, state=state, data=data, updated_at=now_utc()))
            else:
                row.state, row.data, row.updated_at = state, data, now_utc()
            await session.flush()

    async def set_state(self, key: StorageKey, state: StateType = None) -> None:
        k = self._kb.build(key)
        _, data = await self._load(k)
        value = state.state if isinstance(state, State) else state
        await self._save(k, value, data)

    async def get_state(self, key: StorageKey) -> str | None:
        return (await self._load(self._kb.build(key)))[0]

    async def set_data(self, key: StorageKey, data: Mapping[str, Any]) -> None:
        k = self._kb.build(key)
        state, _ = await self._load(k)
        await self._save(k, state, dict(data))

    async def get_data(self, key: StorageKey) -> dict[str, Any]:
        return dict((await self._load(self._kb.build(key)))[1])

    async def close(self) -> None:
        return None


async def cleanup_fsm(older_than: timedelta = timedelta(days=2)) -> int:
    async with get_sessionmaker()() as session:
        result = await session.execute(delete(FsmState).where(FsmState.updated_at < now_utc() - older_than))
        await session.commit()
        return result.rowcount or 0

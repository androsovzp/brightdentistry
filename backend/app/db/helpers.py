from __future__ import annotations

from typing import Any

from sqlalchemy import text
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.ext.asyncio import AsyncSession


def _insert_for(session: AsyncSession, model: Any):
    dialect = session.get_bind().dialect.name
    return pg_insert(model) if dialect == "postgresql" else sqlite_insert(model)


async def insert_ignore(session: AsyncSession, model: Any, values: dict[str, Any], conflict_cols: list[str]) -> int | None:
    """INSERT … ON CONFLICT DO NOTHING. Повертає id нового рядка або None, якщо такий уже є.

    На цьому тримається ідемпотентність: «спершу унікальний рядок, потім надсилання».
    """
    stmt = _insert_for(session, model).values(**values).on_conflict_do_nothing(index_elements=conflict_cols)
    pk = list(model.__table__.primary_key.columns)[0]
    stmt = stmt.returning(pk)
    result = await session.execute(stmt)
    row = result.first()
    return row[0] if row else None


async def upsert(session: AsyncSession, model: Any, rows: list[dict[str, Any]], key_cols: list[str], update_cols: list[str]) -> None:
    if not rows:
        return
    ins = _insert_for(session, model)
    for chunk_start in range(0, len(rows), 500):
        chunk = rows[chunk_start:chunk_start + 500]
        stmt = ins.values(chunk)
        stmt = stmt.on_conflict_do_update(
            index_elements=key_cols, set_={c: getattr(stmt.excluded, c) for c in update_cols}
        )
        await session.execute(stmt)


async def try_advisory_lock(session: AsyncSession, key: int) -> bool:
    """Postgres: захист від подвійного запуску задачі під час деплою (два інстанси). SQLite: завжди True."""
    if session.get_bind().dialect.name != "postgresql":
        return True
    result = await session.execute(text("SELECT pg_try_advisory_xact_lock(:k)"), {"k": key})
    return bool(result.scalar())

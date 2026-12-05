"""`alembic upgrade head` на чистій БД дає рівно ту схему, що описана в моделях (SQLite або TEST_DATABASE_URL)."""
from __future__ import annotations

import asyncio
import os
from pathlib import Path

from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.migration import MigrationContext
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import NullPool

from app.db.models import Base

BACKEND_DIR = Path(__file__).resolve().parents[1]


def _async_url(url: str) -> str:
    for prefix in ("postgres://", "postgresql://"):
        if url.startswith(prefix):
            return "postgresql+asyncpg://" + url[len(prefix):]
    return url


def _cfg(url: str) -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"), attributes={"configure_logger": False})
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    cfg.set_main_option("sqlalchemy.url", url.replace("%", "%%"))
    return cfg


async def _drop_everything(url: str) -> None:
    engine = create_async_engine(url, poolclass=NullPool)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.execute(text("DROP TABLE IF EXISTS alembic_version"))
    await engine.dispose()


async def _diff(url: str) -> list:
    engine = create_async_engine(url, poolclass=NullPool)
    async with engine.connect() as conn:
        diff = await conn.run_sync(
            lambda c: compare_metadata(MigrationContext.configure(c, opts={"compare_type": True}), Base.metadata))
    await engine.dispose()
    return diff


def test_upgrade_head_matches_models(tmp_path):
    url = _async_url(os.environ.get("TEST_DATABASE_URL") or f"sqlite+aiosqlite:///{(tmp_path / 'migr.db').as_posix()}")
    asyncio.run(_drop_everything(url))  # фікстура env могла вже створити таблиці через create_all
    cfg = _cfg(url)
    command.upgrade(cfg, "head")
    diff = asyncio.run(_diff(url))
    assert diff == [], f"Моделі й міграції розійшлися — потрібна нова ревізія: {diff}"
    command.downgrade(cfg, "base")  # міграцію можна відкотити

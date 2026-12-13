"""traffic source label: reception -> care department

Revision ID: b41d7c92e5a0
Revises: a7c3e1f04b21
Create Date: 2026-12-13 12:00:00
"""
from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = 'b41d7c92e5a0'
down_revision: str | None = 'a7c3e1f04b21'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD, NEW = "Посилання від рецепції", "Посилання від відділу турботи"


def _rename(old: str, new: str) -> None:
    op.execute(f"UPDATE traffic_sources SET label = '{new}' WHERE code = 'reception' AND label = '{old}'")


def upgrade() -> None:
    _rename(OLD, NEW)


def downgrade() -> None:
    _rename(NEW, OLD)

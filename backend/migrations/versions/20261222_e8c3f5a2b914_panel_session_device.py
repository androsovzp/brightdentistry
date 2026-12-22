"""panel sessions: device and last activity for the access log

Revision ID: e8c3f5a2b914
Revises: a1c7e94d2b60
Create Date: 2026-12-22 17:00:00
"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

import app.db.types

revision: str = 'e8c3f5a2b914'
down_revision: str | None = 'a1c7e94d2b60'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table('panel_sessions') as batch:
        batch.add_column(sa.Column('device', sa.String(length=64), server_default='', nullable=False))
        batch.add_column(sa.Column('last_seen_at', app.db.types.UtcDateTime(timezone=True), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('panel_sessions') as batch:
        batch.drop_column('last_seen_at')
        batch.drop_column('device')

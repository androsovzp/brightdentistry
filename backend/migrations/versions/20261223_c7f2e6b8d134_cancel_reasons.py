"""reasons for cancelled and moved visits («Calls» → «Cancellations»)

Revision ID: c7f2e6b8d134
Revises: b9d4f7a3c215
Create Date: 2026-12-23 18:00:00
"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

import app.db.types

revision: str = 'c7f2e6b8d134'
down_revision: str | None = 'b9d4f7a3c215'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table('cancel_reasons',
    sa.Column('visit_id', sa.String(length=32), nullable=False),
    sa.Column('noticed_at', app.db.types.UtcDateTime(timezone=True), nullable=True),
    sa.Column('reason', sa.String(length=16), nullable=True),
    sa.Column('comment', sa.String(length=500), nullable=True),
    sa.Column('staff_id', sa.Integer(), nullable=True),
    sa.Column('set_at', app.db.types.UtcDateTime(timezone=True), nullable=True),
    sa.Column('version', sa.Integer(), nullable=False),
    sa.PrimaryKeyConstraint('visit_id', name=op.f('pk_cancel_reasons'))
    )


def downgrade() -> None:
    op.drop_table('cancel_reasons')

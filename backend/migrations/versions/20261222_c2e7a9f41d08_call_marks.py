"""call results from the panel «Calls» screen

Revision ID: c2e7a9f41d08
Revises: b6d3f8a10e47
Create Date: 2026-12-22 10:00:00
"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

import app.db.types

revision: str = 'c2e7a9f41d08'
down_revision: str | None = 'b6d3f8a10e47'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table('call_marks',
    sa.Column('visit_id', sa.String(length=32), nullable=False),
    sa.Column('result', sa.String(length=8), nullable=True),
    sa.Column('comment', sa.String(length=500), nullable=True),
    sa.Column('staff_id', sa.Integer(), nullable=True),
    sa.Column('marked_at', app.db.types.UtcDateTime(timezone=True), nullable=True),
    sa.Column('fingerprint', sa.String(length=16), nullable=True),
    sa.Column('version', sa.Integer(), nullable=False),
    sa.Column('pending', sa.Boolean(), nullable=False),
    sa.Column('cc_result', sa.String(length=16), nullable=True),
    sa.Column('calling_staff_id', sa.Integer(), nullable=True),
    sa.Column('calling_at', app.db.types.UtcDateTime(timezone=True), nullable=True),
    sa.PrimaryKeyConstraint('visit_id', name=op.f('pk_call_marks'))
    )


def downgrade() -> None:
    op.drop_table('call_marks')

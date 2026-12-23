"""patient cabinet: requests to move or cancel a visit

Revision ID: c4e6a8b1d302
Revises: b9d4f7a3c215
Create Date: 2026-12-23 18:00:00
"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

import app.db.types

revision: str = 'c4e6a8b1d302'
down_revision: str | None = 'b9d4f7a3c215'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table('visit_requests',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('request_id', sa.String(length=36), nullable=False),
    sa.Column('visit_id', sa.String(length=32), nullable=False),
    sa.Column('patient_id', sa.String(length=32), nullable=False),
    sa.Column('tg_user_id', sa.BigInteger(), nullable=False),
    sa.Column('task_id', sa.Integer(), nullable=True),
    sa.Column('action', sa.String(length=8), nullable=False),
    sa.Column('reason', sa.String(length=16), nullable=True),
    sa.Column('days', sa.JSON(), nullable=False),
    sa.Column('part', sa.String(length=8), nullable=True),
    sa.Column('comment', sa.String(length=500), nullable=False),
    sa.Column('fingerprint', sa.String(length=16), nullable=False),
    sa.Column('created_at', app.db.types.UtcDateTime(timezone=True), nullable=False),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_visit_requests')),
    sa.UniqueConstraint('request_id', name=op.f('uq_visit_requests_request_id'))
    )
    op.create_index(op.f('ix_visit_requests_visit_id'), 'visit_requests', ['visit_id'], unique=False)
    op.create_index(op.f('ix_visit_requests_task_id'), 'visit_requests', ['task_id'], unique=False)
    op.create_index(op.f('ix_visit_requests_created_at'), 'visit_requests', ['created_at'], unique=False)


def downgrade() -> None:
    op.drop_table('visit_requests')

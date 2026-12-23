"""patient cabinet: sessions, past visits of linked cards

Revision ID: b9d4f7a3c215
Revises: e8c3f5a2b914
Create Date: 2026-12-23 17:00:00
"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

import app.db.types

revision: str = 'b9d4f7a3c215'
down_revision: str | None = 'e8c3f5a2b914'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table('cabinet_sessions',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('token_sha256', sa.String(length=64), nullable=False),
    sa.Column('tg_user_id', sa.BigInteger(), nullable=False),
    sa.Column('device', sa.String(length=64), nullable=False),
    sa.Column('created_at', app.db.types.UtcDateTime(timezone=True), nullable=False),
    sa.Column('last_seen_at', app.db.types.UtcDateTime(timezone=True), nullable=False),
    sa.Column('expires_at', app.db.types.UtcDateTime(timezone=True), nullable=False),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_cabinet_sessions')),
    sa.UniqueConstraint('token_sha256', name=op.f('uq_cabinet_sessions_token_sha256'))
    )
    op.create_index(op.f('ix_cabinet_sessions_tg_user_id'), 'cabinet_sessions', ['tg_user_id'], unique=False)
    op.create_table('past_visits',
    sa.Column('visit_id', sa.String(length=32), nullable=False),
    sa.Column('patient_id', sa.String(length=32), nullable=False),
    sa.Column('doctor_name', sa.String(length=128), nullable=False),
    sa.Column('status', sa.String(length=20), nullable=False),
    sa.Column('start_at', app.db.types.UtcDateTime(timezone=True), nullable=False),
    sa.Column('end_at', app.db.types.UtcDateTime(timezone=True), nullable=False),
    sa.PrimaryKeyConstraint('visit_id', name=op.f('pk_past_visits'))
    )
    op.create_index('ix_past_visits_patient_start', 'past_visits', ['patient_id', 'start_at'], unique=False)
    with op.batch_alter_table('patient_links') as batch:
        batch.add_column(sa.Column('history_at', app.db.types.UtcDateTime(timezone=True), nullable=True))
    with op.batch_alter_table('support_dialogs') as batch:
        batch.add_column(sa.Column('cabinet_seen_id', sa.Integer(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('support_dialogs') as batch:
        batch.drop_column('cabinet_seen_id')
    with op.batch_alter_table('patient_links') as batch:
        batch.drop_column('history_at')
    op.drop_table('past_visits')
    op.drop_table('cabinet_sessions')

"""traffic sources: directory, bot entries log, user attribution

Revision ID: a7c3e1f04b21
Revises: 378903548fa5
Create Date: 2026-12-11 12:00:00
"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

import app.db.types

revision: str = 'a7c3e1f04b21'
down_revision: str | None = '378903548fa5'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table('traffic_sources',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('code', sa.String(length=40), nullable=False),
    sa.Column('category', sa.String(length=16), nullable=False),
    sa.Column('label', sa.String(length=96), nullable=False),
    sa.Column('active', sa.Boolean(), nullable=False),
    sa.Column('created_by', sa.BigInteger(), nullable=True),
    sa.Column('created_at', app.db.types.UtcDateTime(timezone=True), nullable=False),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_traffic_sources')),
    sa.UniqueConstraint('code', name=op.f('uq_traffic_sources_code'))
    )
    op.create_table('bot_entries',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('tg_user_id', sa.BigInteger(), nullable=False),
    sa.Column('source_id', sa.Integer(), nullable=True),
    sa.Column('payload', sa.String(length=64), nullable=False),
    sa.Column('created_at', app.db.types.UtcDateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['source_id'], ['traffic_sources.id'], name=op.f('fk_bot_entries_source_id_traffic_sources')),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_bot_entries'))
    )
    op.create_index('ix_bot_entries_created', 'bot_entries', ['created_at'], unique=False)
    op.create_index(op.f('ix_bot_entries_tg_user_id'), 'bot_entries', ['tg_user_id'], unique=False)
    with op.batch_alter_table('tg_users') as batch:
        batch.add_column(sa.Column('source_id', sa.Integer(), nullable=True))
        batch.add_column(sa.Column('source_set_by', sa.String(length=8), nullable=True))
        batch.add_column(sa.Column('source_set_at', app.db.types.UtcDateTime(timezone=True), nullable=True))
        batch.add_column(sa.Column('source_actor_tg_id', sa.BigInteger(), nullable=True))
        batch.create_foreign_key(op.f('fk_tg_users_source_id_traffic_sources'), 'traffic_sources', ['source_id'], ['id'])


def downgrade() -> None:
    with op.batch_alter_table('tg_users') as batch:
        batch.drop_constraint(op.f('fk_tg_users_source_id_traffic_sources'), type_='foreignkey')
        batch.drop_column('source_actor_tg_id')
        batch.drop_column('source_set_at')
        batch.drop_column('source_set_by')
        batch.drop_column('source_id')
    op.drop_index(op.f('ix_bot_entries_tg_user_id'), table_name='bot_entries')
    op.drop_index('ix_bot_entries_created', table_name='bot_entries')
    op.drop_table('bot_entries')
    op.drop_table('traffic_sources')

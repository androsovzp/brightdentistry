"""support threads: a topic per dialog in the staff group

Revision ID: a1c7e94d2b60
Revises: f4b0e2d18c69
Create Date: 2026-12-20 20:00:00
"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'a1c7e94d2b60'
down_revision: str | None = 'f4b0e2d18c69'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table('support_dialogs') as batch:
        batch.add_column(sa.Column('thread_chat_id', sa.BigInteger(), nullable=True))
        batch.add_column(sa.Column('thread_id', sa.Integer(), nullable=True))
        batch.add_column(sa.Column('thread_from_id', sa.Integer(), server_default='0', nullable=False))
        batch.add_column(sa.Column('thread_state', sa.String(length=32), server_default='', nullable=False))
        batch.add_column(sa.Column('thread_rev', sa.Integer(), server_default='0', nullable=False))
        batch.add_column(sa.Column('thread_done', sa.Integer(), server_default='0', nullable=False))
    with op.batch_alter_table('support_messages') as batch:
        batch.add_column(sa.Column('thread_msg_id', sa.Integer(), nullable=True))
        batch.create_index(op.f('ix_support_messages_thread_msg_id'), ['thread_msg_id'])


def downgrade() -> None:
    with op.batch_alter_table('support_messages') as batch:
        batch.drop_index(op.f('ix_support_messages_thread_msg_id'))
        batch.drop_column('thread_msg_id')
    with op.batch_alter_table('support_dialogs') as batch:
        for name in ('thread_done', 'thread_rev', 'thread_state', 'thread_from_id', 'thread_id', 'thread_chat_id'):
            batch.drop_column(name)

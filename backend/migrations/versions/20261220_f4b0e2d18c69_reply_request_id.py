"""support messages: request id of a panel reply

Revision ID: f4b0e2d18c69
Revises: e3a9d1c07b58
Create Date: 2026-12-20 18:00:00
"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'f4b0e2d18c69'
down_revision: str | None = 'e3a9d1c07b58'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table('support_messages') as batch:
        batch.add_column(sa.Column('request_id', sa.String(length=36), nullable=True))
        batch.create_unique_constraint(op.f('uq_support_messages_request_id'), ['request_id'])


def downgrade() -> None:
    with op.batch_alter_table('support_messages') as batch:
        batch.drop_constraint(op.f('uq_support_messages_request_id'), type_='unique')
        batch.drop_column('request_id')

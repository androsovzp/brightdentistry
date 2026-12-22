"""support messages: description of the attached Telegram file

Revision ID: b6d3f8a10e47
Revises: f4b0e2d18c69
Create Date: 2026-12-21 14:00:00
"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'b6d3f8a10e47'
down_revision: str | None = 'f4b0e2d18c69'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table('support_messages') as batch:
        batch.add_column(sa.Column('media_meta', sa.JSON(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('support_messages') as batch:
        batch.drop_column('media_meta')

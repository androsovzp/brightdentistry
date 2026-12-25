"""the team can close a patient card in the cabinet for one person

Revision ID: f3b8d2c6a915
Revises: c7f2e6b8d134
Create Date: 2026-12-25 15:00:00
"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

import app.db.types

revision: str = 'f3b8d2c6a915'
down_revision: str | None = 'c7f2e6b8d134'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table('patient_links') as batch:
        batch.add_column(sa.Column('cabinet_closed_at', app.db.types.UtcDateTime(timezone=True), nullable=True))
        batch.add_column(sa.Column('cabinet_closed_by', sa.Integer(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('patient_links') as batch:
        batch.drop_column('cabinet_closed_by')
        batch.drop_column('cabinet_closed_at')

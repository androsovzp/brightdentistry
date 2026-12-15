"""settings and text editor: app_settings, text_overrides, staff.can_edit_texts

Revision ID: c5e8a1d3f7b2
Revises: b41d7c92e5a0
Create Date: 2026-12-15 12:00:00
"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

import app.db.types

revision: str = 'c5e8a1d3f7b2'
down_revision: str | None = 'b41d7c92e5a0'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table('app_settings',
    sa.Column('key', sa.String(length=48), nullable=False),
    sa.Column('value', sa.JSON(), nullable=False),
    sa.Column('updated_by', sa.BigInteger(), nullable=True),
    sa.Column('updated_at', app.db.types.UtcDateTime(timezone=True), nullable=False),
    sa.PrimaryKeyConstraint('key', name=op.f('pk_app_settings'))
    )
    op.create_table('text_overrides',
    sa.Column('key', sa.String(length=48), nullable=False),
    sa.Column('value', sa.Text(), nullable=False),
    sa.Column('updated_by', sa.BigInteger(), nullable=True),
    sa.Column('updated_at', app.db.types.UtcDateTime(timezone=True), nullable=False),
    sa.PrimaryKeyConstraint('key', name=op.f('pk_text_overrides'))
    )
    with op.batch_alter_table('staff') as batch:
        batch.add_column(sa.Column('can_edit_texts', sa.Boolean(), server_default=sa.false(), nullable=False))


def downgrade() -> None:
    with op.batch_alter_table('staff') as batch:
        batch.drop_column('can_edit_texts')
    op.drop_table('text_overrides')
    op.drop_table('app_settings')

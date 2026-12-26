"""treatment plans: drafts, published versions, and access to treatment in the cabinet

Revision ID: a4d9e1c7b052
Revises: f3b8d2c6a915
Create Date: 2026-12-26 10:00:00
"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

import app.db.types

revision: str = 'a4d9e1c7b052'
down_revision: str | None = 'f3b8d2c6a915'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

AT = app.db.types.UtcDateTime(timezone=True)


def upgrade() -> None:
    op.create_table('treatment_plans',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('patient_id', sa.String(length=32), nullable=False),
    sa.Column('body', sa.JSON(), nullable=False),
    sa.Column('rev', sa.Integer(), nullable=False),
    sa.Column('submitted_at', AT, nullable=True),
    sa.Column('approved_at', AT, nullable=True),
    sa.Column('approved_doctor', sa.String(length=128), nullable=True),
    sa.Column('approved_by', sa.Integer(), nullable=True),
    sa.Column('published', sa.Integer(), nullable=True),
    sa.Column('published_rev', sa.Integer(), nullable=True),
    sa.Column('hidden_at', AT, nullable=True),
    sa.Column('created_at', AT, nullable=False),
    sa.Column('updated_at', AT, nullable=False),
    sa.Column('updated_by', sa.Integer(), nullable=True),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_treatment_plans'))
    )
    op.create_index(op.f('ix_treatment_plans_patient_id'), 'treatment_plans', ['patient_id'], unique=False)
    op.create_table('treatment_plan_versions',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('plan_id', sa.Integer(), nullable=False),
    sa.Column('number', sa.Integer(), nullable=False),
    sa.Column('body', sa.JSON(), nullable=False),
    sa.Column('approved_doctor', sa.String(length=128), nullable=False),
    sa.Column('approved_at', AT, nullable=False),
    sa.Column('approved_by', sa.Integer(), nullable=True),
    sa.Column('published_at', AT, nullable=False),
    sa.Column('published_by', sa.Integer(), nullable=True),
    sa.ForeignKeyConstraint(['plan_id'], ['treatment_plans.id'], name=op.f('fk_treatment_plan_versions_plan_id_treatment_plans')),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_treatment_plan_versions')),
    sa.UniqueConstraint('plan_id', 'number', name=op.f('uq_treatment_plan_versions_plan_id'))
    )
    with op.batch_alter_table('patient_links') as batch:
        batch.add_column(sa.Column('care_at', AT, nullable=True))
        batch.add_column(sa.Column('care_by', sa.Integer(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('patient_links') as batch:
        batch.drop_column('care_by')
        batch.drop_column('care_at')
    op.drop_table('treatment_plan_versions')
    op.drop_index(op.f('ix_treatment_plans_patient_id'), table_name='treatment_plans')
    op.drop_table('treatment_plans')

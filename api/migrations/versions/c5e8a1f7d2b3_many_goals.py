"""several goals and comfort answers per learner

Revision ID: c5e8a1f7d2b3
Revises: b3d9f4e2a6c1
Create Date: 2026-12-08 17:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = 'c5e8a1f7d2b3'
down_revision: Union[str, Sequence[str], None] = 'b3d9f4e2a6c1'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('profiles', sa.Column('goals', postgresql.JSONB(astext_type=sa.Text()), server_default='[]', nullable=False))
    op.add_column('profiles', sa.Column('comforts', postgresql.JSONB(astext_type=sa.Text()), server_default='[]', nullable=False))
    # The one answer each learner gave so far becomes the first of their list.
    op.execute("UPDATE profiles SET goals = jsonb_build_array(goal) WHERE goal IS NOT NULL")
    op.execute("UPDATE profiles SET comforts = jsonb_build_array(comfort) WHERE comfort IS NOT NULL")
    op.drop_column('profiles', 'goal')
    op.drop_column('profiles', 'comfort')


def downgrade() -> None:
    op.add_column('profiles', sa.Column('goal', sa.String(length=40), nullable=True))
    op.add_column('profiles', sa.Column('comfort', sa.String(length=40), nullable=True))
    # Only the first choice survives going back.
    op.execute("UPDATE profiles SET goal = goals->>0, comfort = comforts->>0")
    op.drop_column('profiles', 'comforts')
    op.drop_column('profiles', 'goals')

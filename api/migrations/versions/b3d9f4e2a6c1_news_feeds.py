"""news feeds per learner

Revision ID: b3d9f4e2a6c1
Revises: 743dc23f3214
Create Date: 2026-12-08 16:30:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = 'b3d9f4e2a6c1'
down_revision: Union[str, Sequence[str], None] = '743dc23f3214'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('profiles', sa.Column('news_feeds', postgresql.JSONB(astext_type=sa.Text()), nullable=True))
    op.add_column('profiles', sa.Column('news_general', sa.Boolean(), server_default='true', nullable=False))


def downgrade() -> None:
    op.drop_column('profiles', 'news_general')
    op.drop_column('profiles', 'news_feeds')

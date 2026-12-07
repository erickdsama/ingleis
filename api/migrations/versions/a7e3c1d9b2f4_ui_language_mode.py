"""ui language mode (auto | es | en)

Revision ID: a7e3c1d9b2f4
Revises: de53cae07632
Create Date: 2026-12-07 20:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = 'a7e3c1d9b2f4'
down_revision: Union[str, Sequence[str], None] = 'de53cae07632'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('profiles', sa.Column('ui_language_mode', sa.String(length=4), server_default='auto', nullable=False))


def downgrade() -> None:
    op.drop_column('profiles', 'ui_language_mode')

"""own API keys per learner, server owner flag

Revision ID: a7c41e2b9d10
Revises: de53cae07632
Create Date: 2026-12-07 20:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = 'a7c41e2b9d10'
down_revision: Union[str, Sequence[str], None] = 'de53cae07632'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('users', sa.Column('server_keys', sa.Boolean(), server_default='false', nullable=False))
    # Until now every account used the server's keys. The owner is the first account created;
    # the rest now bring their own.
    op.execute("UPDATE users SET server_keys = true WHERE id = (SELECT id FROM users ORDER BY created_at LIMIT 1)")
    op.create_table('user_api_keys',
    sa.Column('user_id', sa.UUID(), nullable=False),
    sa.Column('provider', sa.String(length=20), nullable=False),
    sa.Column('ciphertext', sa.Text(), nullable=False),
    sa.Column('last4', sa.String(length=8), nullable=False),
    sa.Column('verified_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('user_id', 'provider')
    )


def downgrade() -> None:
    op.drop_table('user_api_keys')
    op.drop_column('users', 'server_keys')

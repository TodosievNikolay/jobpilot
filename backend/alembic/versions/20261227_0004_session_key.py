"""session key

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-27
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0004"
down_revision: str | None = "0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Accounts that exist get an empty key, which is what their tokens carry: nobody is signed out.
    with op.batch_alter_table("users") as batch:
        batch.add_column(
            sa.Column("session_key", sa.String(length=32), nullable=False, server_default="")
        )
    with op.batch_alter_table("users") as batch:
        batch.alter_column("session_key", existing_type=sa.String(length=32), server_default=None)


def downgrade() -> None:
    with op.batch_alter_table("users") as batch:
        batch.drop_column("session_key")

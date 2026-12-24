"""cover letters

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-24
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0003"
down_revision: str | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

NEW_COLUMNS = (("users", "about"), ("vacancies", "cover_letter"))


def upgrade() -> None:
    for table, column in NEW_COLUMNS:
        # The default is only there to fill the rows that exist; the application always sends
        # a value, like for the other text columns.
        with op.batch_alter_table(table) as batch:
            batch.add_column(sa.Column(column, sa.Text(), nullable=False, server_default=""))
        with op.batch_alter_table(table) as batch:
            batch.alter_column(column, existing_type=sa.Text(), server_default=None)


def downgrade() -> None:
    for table, column in reversed(NEW_COLUMNS):
        with op.batch_alter_table(table) as batch:
            batch.drop_column(column)

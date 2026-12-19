"""follow-up reminders

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-19
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0002"
down_revision: str | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

INDEX = "ix_vacancies_owner_id_follow_up_at"


def upgrade() -> None:
    # batch mode: a plain ALTER on PostgreSQL, a table rebuild on SQLite
    with op.batch_alter_table("vacancies") as batch:
        batch.add_column(sa.Column("follow_up_at", sa.Date(), nullable=True))
        batch.create_index(INDEX, ["owner_id", "follow_up_at"])


def downgrade() -> None:
    with op.batch_alter_table("vacancies") as batch:
        batch.drop_index(INDEX)
        batch.drop_column("follow_up_at")

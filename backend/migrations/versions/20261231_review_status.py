"""Fit every supported assessment decision, including needs_information."""

import sqlalchemy as sa
from alembic import op

revision = "0004"
down_revision = "0003"


def upgrade() -> None:
    op.alter_column("assessments", "review_status", existing_type=sa.String(16), type_=sa.String(32))


def downgrade() -> None:
    if op.get_bind().scalar(
        sa.text("SELECT EXISTS (SELECT 1 FROM assessments WHERE length(review_status) > 16)")
    ):
        raise RuntimeError("A saved review would be truncated. The previous schema cannot hold it.")
    op.alter_column("assessments", "review_status", existing_type=sa.String(32), type_=sa.String(16))

import uuid

from sqlalchemy.orm import Session

from app.core.logging import request_id_var
from app.models import AuditEvent


def record(
    db: Session, user_id: uuid.UUID | None, action: str, resource_type: str, resource_id: object = None,
    *, patient_id: uuid.UUID | None = None, outcome: str = "success", **detail: object,
) -> None:  # fmt: skip
    """Adds an audit row to the caller's transaction, so an action and its audit commit together."""
    db.add(
        AuditEvent(
            user_id=user_id, action=action, resource_type=resource_type, patient_id=patient_id, outcome=outcome,
            resource_id=str(resource_id) if resource_id else None, request_id=request_id_var.get(), detail=detail,
        )
    )  # fmt: skip

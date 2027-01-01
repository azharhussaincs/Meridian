"""What is running and how it is set up, for administrators. Reports whether secrets are set, never their values."""

import logging
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.ai.providers import select_provider
from app.core.config import get_settings
from app.core.redis import get_redis
from app.models import (
    Assessment,
    AuditEvent,
    ClinicalDocument,
    LLMSummary,
    ModelVersion,
    Patient,
    User,
    UserSession,
    utcnow,
)
from app.security.deps import Db, Principal, require
from app.security.passwords import verify_password
from app.security.permissions import Perm
from app.worker import celery

router = APIRouter(prefix="/system", tags=["Administration"])
log = logging.getLogger(__name__)


def _check(name: str, probe) -> dict:
    try:
        ok, note = probe()
    except Exception as exc:
        log.warning("health probe failed", extra={"probe": name, "error_type": type(exc).__name__})
        ok, note = False, "Not reachable"
    return {"name": name, "ok": ok, "note": note}


def _demo_password_in_use(db: Session) -> bool:
    s = get_settings()
    stored = db.scalar(
        select(User.password_hash).where(User.username == s.demo_admin_username.lower(), User.is_active)
    )
    return bool(stored and s.demo_admin_password and verify_password(s.demo_admin_password, stored))


@router.get("/status")
def status(db: Db, _: Annotated[Principal, Depends(require(Perm.USERS_MANAGE))]):
    s = get_settings()
    provider, reason = select_provider()
    model = db.scalar(select(ModelVersion).where(ModelVersion.is_active))

    def database():
        return True, f"PostgreSQL {db.scalar(text('show server_version')).split()[0]}"

    def cache():
        return bool(get_redis().ping()), "Answering"

    def worker():
        if s.tasks_eager:
            return True, "Tasks run inside the API"
        found = celery.control.ping(timeout=1.0, limit=1)
        return bool(
            found
        ), "Answering" if found else "No worker answered. Uploads, summaries and training will wait."

    def language_model():
        if provider:
            return True, f"{provider.model} through {provider.name}"
        return False, f"{reason} Answers are excerpts from the record."

    def count(table) -> int:
        return db.scalar(select(func.count()).select_from(table)) or 0

    return {
        "checked_at": utcnow(),
        "environment": s.environment,
        "demo_admin_password_in_use": _demo_password_in_use(db),
        "services": [
            _check("Database", database),
            _check("Cache and task queue", cache),
            _check("Background worker", worker),
            _check("Risk model", lambda: (bool(model), model.version if model else "No model is active")),
            _check("Language model", language_model),
        ],
        "records": {
            "patients": count(Patient), "documents": count(ClinicalDocument), "assessments": count(Assessment),
            "ai_texts": count(LLMSummary), "audit_events": count(AuditEvent), "users": count(User),
            "active_sessions": db.scalar(
                select(func.count()).select_from(UserSession)
                .where(UserSession.revoked_at.is_(None), UserSession.expires_at > utcnow())
            ),
        },
        "security": {
            "access_token_minutes": s.access_token_minutes, "refresh_token_days": s.refresh_token_days,
            "cookie_secure": s.cookie_secure, "login_attempts_per_minute": s.login_rate_limit,
            "email_configured": bool(s.smtp_host),
        },
        "ai": {
            "setting": s.llm_provider, "external_allowed": s.allow_external_llm,
            "embedding_model": s.embedding_model if s.embedding_provider == "sentence-transformers" else "Word hashing",
            "requests_per_minute": s.ai_rate_limit,
        },
        "uploads": {"max_mb": s.max_upload_mb, "types": ["PDF", "TXT", "CSV", "JSON"]},
    }  # fmt: skip

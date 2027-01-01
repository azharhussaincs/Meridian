import uuid
from collections.abc import Callable
from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import get_db
from app.core.errors import AppError
from app.models import User, UserSession, utcnow
from app.security.permissions import Perm
from app.security.ratelimit import enforce
from app.security.tokens import decode_access_token

Db = Annotated[Session, Depends(get_db)]
_bearer = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class Principal:
    user: User
    session_id: uuid.UUID

    def can(self, perm: Perm) -> bool:
        return perm.value in self.user.permission_codes


def get_principal(
    db: Db, creds: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)]
) -> Principal:
    if creds is None:
        raise AppError(401, "unauthenticated", "Please sign in")
    user_id, session_id = decode_access_token(creds.credentials)
    session = db.get(UserSession, session_id)
    if not session or session.revoked_at or session.expires_at < utcnow() or session.user_id != user_id:
        raise AppError(401, "unauthenticated", "Your session has ended. Please sign in again.")
    user = db.get(User, user_id)
    if not user or not user.is_active:
        raise AppError(401, "unauthenticated", "This account is not active")
    enforce("api", str(user_id), get_settings().api_rate_limit)
    return Principal(user, session_id)


CurrentPrincipal = Annotated[Principal, Depends(get_principal)]


def require(*perms: Perm) -> Callable[..., Principal]:
    def dependency(principal: CurrentPrincipal) -> Principal:
        if not all(principal.can(p) for p in perms):
            raise AppError(403, "forbidden", "Your role does not allow this action")
        return principal

    return dependency


def client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"

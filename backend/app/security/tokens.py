import uuid
from datetime import UTC, datetime, timedelta

import jwt

from app.core.config import get_settings
from app.core.errors import AppError

ALGORITHM = "HS256"
ISSUER = "clinical-risk-platform"


def create_access_token(user_id: uuid.UUID, session_id: uuid.UUID) -> str:
    settings = get_settings()
    now = datetime.now(UTC)
    claims = {
        "sub": str(user_id), "sid": str(session_id), "iss": ISSUER, "iat": now,
        "exp": now + timedelta(minutes=settings.access_token_minutes),
    }  # fmt: skip
    return jwt.encode(claims, settings.jwt_secret, ALGORITHM)


def decode_access_token(token: str) -> tuple[uuid.UUID, uuid.UUID]:
    try:
        claims = jwt.decode(
            token, get_settings().jwt_secret, [ALGORITHM], issuer=ISSUER,
            options={"require": ["exp", "sub", "sid", "iss"]},
        )  # fmt: skip
        return uuid.UUID(claims["sub"]), uuid.UUID(claims["sid"])
    except (jwt.PyJWTError, ValueError) as exc:
        raise AppError(401, "unauthenticated", "Your session has expired. Please sign in again.") from exc

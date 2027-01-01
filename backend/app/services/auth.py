import logging
import smtplib
from datetime import timedelta
from email.message import EmailMessage

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AppError
from app.models import PasswordResetToken, User, UserSession, utcnow
from app.security.passwords import hash_password, hash_token, new_token, verify_password
from app.security.tokens import create_access_token
from app.services import audit

log = logging.getLogger(__name__)
REFRESH_GRACE = timedelta(seconds=20)
SHORT_SESSION = timedelta(hours=12)


def find_user(db: Session, name: str) -> User | None:
    """Usernames cannot contain an @, so a name matches one account at most."""
    name = name.lower()
    return db.scalar(select(User).where(User.email == name if "@" in name else User.username == name))


def is_remembered(session: UserSession) -> bool:
    """Sessions that were not remembered are created with the short lifetime."""
    return session.expires_at - session.created_at > SHORT_SESSION


def login(
    db: Session, user: User | None, password: str, user_agent: str | None, remember: bool = True
) -> tuple[User, str, str]:  # fmt: skip
    valid = verify_password(password, user.password_hash if user else None)
    if not user or not valid or not user.is_active:
        audit.record(db, user.id if user else None, "auth.login", "user", user and user.id, outcome="denied")
        db.commit()
        raise AppError(401, "invalid_credentials", "Username or password is incorrect")
    refresh = new_token()
    now = utcnow()
    session = UserSession(
        user_id=user.id, refresh_hash=hash_token(refresh), last_used_at=now, user_agent=(user_agent or "")[:300],
        created_at=now, expires_at=now + (timedelta(days=get_settings().refresh_token_days) if remember else SHORT_SESSION),
    )  # fmt: skip
    db.add(session)
    db.flush()
    audit.record(db, user.id, "auth.login", "session", session.id)
    db.commit()
    return user, create_access_token(user.id, session.id), f"{session.id}.{refresh}"


def refresh_session(db: Session, cookie: str | None) -> tuple[User, str, str, bool]:
    expired = AppError(401, "unauthenticated", "Your session has expired. Please sign in again.")
    try:
        session_id, token = (cookie or "").split(".", 1)
        session = db.get(UserSession, session_id, with_for_update=True)
    except Exception as exc:
        raise expired from exc
    if not session or session.revoked_at or session.expires_at < utcnow():
        raise expired
    digest = hash_token(token)
    # A page reload can drop the response that carried the new cookie, so the last token stays valid briefly.
    in_grace = digest == session.previous_hash and utcnow() - session.last_used_at < REFRESH_GRACE
    if session.refresh_hash != digest and not in_grace:
        session.revoked_at = utcnow()
        audit.record(db, session.user_id, "auth.refresh_reuse", "session", session.id, outcome="denied")
        db.commit()
        raise expired
    user = db.get(User, session.user_id)
    if not user or not user.is_active:
        raise expired
    replacement = new_token()
    if not in_grace:
        session.previous_hash = session.refresh_hash
        session.last_used_at = utcnow()
    session.refresh_hash = hash_token(replacement)
    db.commit()
    return (
        user,
        create_access_token(user.id, session.id),
        f"{session.id}.{replacement}",
        is_remembered(session),
    )


def logout(db: Session, user: User, session_id) -> None:
    db.execute(update(UserSession).where(UserSession.id == session_id).values(revoked_at=utcnow()))
    audit.record(db, user.id, "auth.logout", "session", session_id)
    db.commit()


def request_password_reset(db: Session, email: str) -> None:
    """Behaves the same whether or not the account exists."""
    user = db.scalar(select(User).where(User.email == email.lower(), User.is_active))
    if not user:
        return
    token = new_token()
    db.add(
        PasswordResetToken(
            user_id=user.id, token_hash=hash_token(token), expires_at=utcnow() + timedelta(minutes=30)
        )
    )
    audit.record(db, user.id, "auth.reset_requested", "user", user.id)
    db.commit()
    _send_reset_link(user.email, f"{get_settings().public_app_url}/reset-password#{token}")


def _send_reset_link(email: str, link: str) -> None:
    settings = get_settings()
    if not settings.smtp_host:
        if settings.environment == "production":
            log.error("password reset requested but SMTP is not configured")
        else:
            log.info("development password reset link: %s", link)
        return
    message = EmailMessage()
    message["Subject"], message["From"], message["To"] = "Reset your password", settings.smtp_from, email
    message.set_content(f"Use this link within 30 minutes to choose a new password:\n\n{link}\n")
    try:
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as smtp:
            smtp.starttls()
            if settings.smtp_user:
                smtp.login(settings.smtp_user, settings.smtp_password or "")
            smtp.send_message(message)
    except (OSError, smtplib.SMTPException) as exc:
        log.error("password reset email failed", extra={"error_type": type(exc).__name__})


def reset_password(db: Session, token: str, password: str) -> None:
    row = db.scalar(
        select(PasswordResetToken).where(PasswordResetToken.token_hash == hash_token(token)).with_for_update()
    )
    if not row or row.used_at or row.expires_at < utcnow():
        raise AppError(400, "invalid_token", "This reset link is invalid or has expired")
    row.used_at = utcnow()
    db.get(User, row.user_id).password_hash = hash_password(password)
    db.execute(
        update(UserSession)
        .where(UserSession.user_id == row.user_id, UserSession.revoked_at.is_(None))
        .values(revoked_at=utcnow())
    )
    audit.record(db, row.user_id, "auth.password_reset", "user", row.user_id)
    db.commit()


def change_password(db: Session, user: User, session_id, current: str, new: str) -> None:
    """Needs the current password, and signs the person out everywhere else."""
    if not verify_password(current, user.password_hash):
        audit.record(db, user.id, "auth.password_change", "user", user.id, outcome="denied")
        db.commit()
        raise AppError(422, "wrong_password", "The current password is incorrect")
    user.password_hash = hash_password(new)
    db.execute(
        update(UserSession)
        .where(
            UserSession.user_id == user.id, UserSession.id != session_id, UserSession.revoked_at.is_(None)
        )
        .values(revoked_at=utcnow())
    )  # fmt: skip
    audit.record(db, user.id, "auth.password_change", "user", user.id)
    db.commit()

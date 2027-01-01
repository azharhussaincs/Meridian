from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Cookie, Request, Response

from app.core.config import get_settings
from app.core.db import SessionLocal
from app.core.errors import AppError
from app.models import User
from app.schemas.api import ChangePasswordIn, ForgotIn, LoginIn, ResetIn, TokenOut, UserOut
from app.security.deps import CurrentPrincipal, Db, client_ip
from app.security.ratelimit import enforce
from app.services import auth

router = APIRouter(prefix="/auth", tags=["Authentication"])
COOKIE = "refresh_token"
PATH = "/api/v1/auth"


def user_out(user: User) -> UserOut:
    return UserOut(
        id=user.id, email=user.email, username=user.username, full_name=user.full_name, title=user.title, role=user.role.name,
        permissions=sorted(user.permission_codes),
    )  # fmt: skip


def _set_cookie(response: Response, value: str, remember: bool) -> None:
    """Without `remember`, the cookie has no lifetime, so the browser drops it when it closes."""
    s = get_settings()
    response.set_cookie(
        COOKIE,
        value,
        max_age=s.refresh_token_days * 86400 if remember else None,
        path=PATH,
        httponly=True,
        secure=s.cookie_secure,
        samesite="strict",
    )


def _check_origin(request: Request) -> None:
    """The refresh cookie is SameSite=Strict; this also rejects cross-origin posts from older browsers."""
    origin = request.headers.get("origin")
    if origin and origin not in get_settings().cors_list:
        raise AppError(403, "forbidden_origin", "Request origin is not allowed")


@router.post("/login", response_model=TokenOut)
def login(body: LoginIn, request: Request, response: Response, db: Db):
    limit = get_settings().login_rate_limit
    enforce("login-ip", client_ip(request), limit * 3, fail_closed=True)
    found = auth.find_user(db, body.username)
    # One limit per account, whether the username or the email address was typed.
    enforce("login", found.email if found else body.username.lower(), limit, fail_closed=True)
    user, access, refresh = auth.login(
        db, found, body.password, request.headers.get("user-agent"), body.remember
    )
    _set_cookie(response, refresh, body.remember)
    return TokenOut(access_token=access, user=user_out(user))


@router.post("/refresh", response_model=TokenOut)
def refresh(
    request: Request, response: Response, db: Db, refresh_token: Annotated[str | None, Cookie()] = None
):
    _check_origin(request)
    user, access, token, remember = auth.refresh_session(db, refresh_token)
    _set_cookie(response, token, remember)
    return TokenOut(access_token=access, user=user_out(user))


@router.post("/logout", status_code=204)
def logout(response: Response, db: Db, principal: CurrentPrincipal):
    auth.logout(db, principal.user, principal.session_id)
    response.delete_cookie(COOKIE, path=PATH)


@router.get("/me", response_model=UserOut)
def me(principal: CurrentPrincipal):
    return user_out(principal.user)


@router.post("/change-password", status_code=204)
def change_password(body: ChangePasswordIn, db: Db, principal: CurrentPrincipal):
    enforce("change-password", str(principal.user.id), 5, fail_closed=True)
    auth.change_password(db, principal.user, principal.session_id, body.current_password, body.new_password)


def _reset_in_background(email: str) -> None:
    with SessionLocal() as db:
        auth.request_password_reset(db, email)


@router.post("/forgot-password", status_code=202)
def forgot_password(body: ForgotIn, request: Request, tasks: BackgroundTasks):
    enforce("forgot", client_ip(request), 5, fail_closed=True)
    tasks.add_task(_reset_in_background, body.email)  # after the response, so timing reveals nothing
    return {"message": "If an account exists for that address, a reset link has been sent."}


@router.post("/reset-password", status_code=204)
def reset_password(body: ResetIn, request: Request, db: Db):
    enforce("reset", client_ip(request), 10, fail_closed=True)
    auth.reset_password(db, body.token, body.password)

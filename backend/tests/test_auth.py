import re
from datetime import timedelta

import pytest

from tests.conftest import PASSWORD

A = "/api/v1/auth"


def creds(name="clinician", password=PASSWORD):
    return {"email": f"{name}@demo.example.com", "password": password}


def test_login_gives_same_answer_for_unknown_user_and_wrong_password(anonymous):
    wrong = anonymous.post(f"{A}/login", json=creds(password="not-the-password"))
    unknown = anonymous.post(f"{A}/login", json=creds("nobody"))
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json()["error"]["message"] == unknown.json()["error"]["message"]


def test_refresh_cookie_is_protected_and_token_is_not_in_body(anonymous):
    r = anonymous.post(f"{A}/login", json=creds())
    cookie = r.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=strict" in cookie and "path=/api/v1/auth" in cookie
    assert "refresh" not in r.text


@pytest.mark.parametrize("header", [None, "Bearer nonsense", "Basic abc"])
def test_protected_routes_reject_bad_credentials(anonymous, header):
    headers = {"Authorization": header} if header else {}
    assert anonymous.get("/api/v1/patients", headers=headers).status_code == 401


def test_token_signed_with_other_key_or_expired_is_rejected(anonymous, login):
    import jwt

    good = login("clinician").headers["Authorization"].split()[1]
    claims = jwt.decode(good, options={"verify_signature": False})
    forged = jwt.encode(claims, "x" * 48, algorithm="HS256")
    expired = jwt.encode(claims | {"exp": claims["iat"] - 10}, "t" * 48, algorithm="HS256")
    unsigned = jwt.encode(claims, None, algorithm="none")
    for token in (forged, expired, unsigned):
        assert anonymous.get(f"{A}/me", headers={"Authorization": f"Bearer {token}"}).status_code == 401


def test_refresh_rotates_and_late_reuse_revokes_the_session(anonymous, db):
    from sqlalchemy import update

    from app.models import UserSession, utcnow

    anonymous.post(f"{A}/login", json=creds())
    first = anonymous.cookies["refresh_token"]
    r = anonymous.post(f"{A}/refresh")
    assert r.status_code == 200
    second = anonymous.cookies["refresh_token"]
    assert first != second
    # Outside the short grace window, the old token means it was copied: the whole session ends.
    db.execute(
        update(UserSession)
        .where(UserSession.id == first.split(".")[0])
        .values(last_used_at=utcnow() - timedelta(minutes=5))
    )
    db.commit()
    anonymous.cookies.clear()
    assert anonymous.post(f"{A}/refresh", headers={"Cookie": f"refresh_token={first}"}).status_code == 401
    assert anonymous.post(f"{A}/refresh", headers={"Cookie": f"refresh_token={second}"}).status_code == 401
    access = r.json()["access_token"]
    assert anonymous.get(f"{A}/me", headers={"Authorization": f"Bearer {access}"}).status_code == 401


def test_interrupted_reload_can_retry_with_previous_token(anonymous):
    anonymous.post(f"{A}/login", json=creds())
    first = anonymous.cookies["refresh_token"]
    anonymous.post(f"{A}/refresh")
    anonymous.cookies.clear()
    assert anonymous.post(f"{A}/refresh", headers={"Cookie": f"refresh_token={first}"}).status_code == 200


def test_refresh_rejects_foreign_origin(anonymous):
    anonymous.post(f"{A}/login", json=creds())
    assert anonymous.post(f"{A}/refresh", headers={"Origin": "https://evil.example"}).status_code == 403


def test_logout_ends_the_session_immediately(login):
    c = login("nurse")
    assert c.post(f"{A}/logout").status_code == 204
    assert c.get(f"{A}/me").status_code == 401


def test_password_reset_works_once_and_signs_out(anonymous, login, monkeypatch):
    from app.services import auth

    links = []
    monkeypatch.setattr(auth, "_send_reset_link", lambda email, link: links.append(link))
    session = login("clinician3")
    known = anonymous.post(f"{A}/forgot-password", json={"email": "clinician3@demo.example.com"})
    unknown = anonymous.post(f"{A}/forgot-password", json={"email": "nobody@demo.example.com"})
    assert known.status_code == unknown.status_code and known.json() == unknown.json()
    assert len(links) == 1
    token = re.search(r"#(.+)$", links[0])[1]
    assert (
        anonymous.post(f"{A}/reset-password", json={"token": token, "password": "short"}).status_code == 422
    )
    assert (
        anonymous.post(f"{A}/reset-password", json={"token": token, "password": PASSWORD}).status_code < 300
    )
    assert (
        anonymous.post(f"{A}/reset-password", json={"token": token, "password": PASSWORD}).status_code == 400
    )
    assert session.get(f"{A}/me").status_code == 401


def test_login_rate_limit(anonymous, monkeypatch):
    from app.core.config import get_settings
    from app.core.redis import get_redis

    get_redis().flushdb()
    monkeypatch.setattr(get_settings(), "login_rate_limit", 3)
    body = {"email": "limited@demo.example.com", "password": "wrong"}
    codes = [anonymous.post(f"{A}/login", json=body).status_code for _ in range(5)]
    assert codes[:3] == [401] * 3 and codes[-1] == 429


def test_passwords_are_hashed(db):
    from sqlalchemy import select

    from app.models import User

    for h in db.scalars(select(User.password_hash)):
        assert h.startswith("$argon2id$") and PASSWORD not in h


def test_username_or_email_opens_the_same_account(anonymous):
    by_name = anonymous.post(f"{A}/login", json={"username": "Admin", "password": PASSWORD})
    by_email = anonymous.post(f"{A}/login", json={"username": "admin@demo.example.com", "password": PASSWORD})
    assert by_name.status_code == by_email.status_code == 200
    assert by_name.json()["user"]["id"] == by_email.json()["user"]["id"]
    assert by_name.json()["user"]["role"] == "admin" and by_name.json()["user"]["username"] == "admin"
    # Accounts without a username cannot be opened by guessing the first part of the address.
    assert (
        anonymous.post(f"{A}/login", json={"username": "clinician", "password": PASSWORD}).status_code == 401
    )
    assert anonymous.post(f"{A}/login", json={"username": "", "password": PASSWORD}).status_code == 422


def test_demo_administrator_is_set_up_once_and_a_changed_password_is_kept(db, monkeypatch):
    from sqlalchemy import func, select

    from app import seed
    from app.core.config import get_settings
    from app.models import User
    from app.security.passwords import hash_password, verify_password

    monkeypatch.setattr(get_settings(), "demo_admin_password", "admin")
    before = db.scalar(select(func.count()).select_from(User))
    user = db.scalar(select(User).where(User.email == "admin@demo.example.com"))
    user.username = None  # as in a database from before usernames existed
    db.flush()
    seed.seed_access(db)
    assert user.username == "admin" and user.role.name == "admin"
    assert user.password_hash.startswith("$argon2id$") and verify_password("admin", user.password_hash)
    user.password_hash = hash_password("a-new-and-longer-one")
    db.flush()
    seed.seed_access(db)
    assert verify_password("a-new-and-longer-one", user.password_hash)
    assert db.scalar(select(func.count()).select_from(User)) == before
    db.rollback()


def test_production_refuses_the_demo_administrator_password():
    from pydantic import ValidationError

    from app.core.config import Settings

    safe = {"environment": "production", "cookie_secure": True, "jwt_secret": "p" * 48, "database_url": "postgresql+psycopg://x:y@h/d"}  # fmt: skip
    with pytest.raises(ValidationError, match="DEMO_ADMIN_PASSWORD"):
        Settings(_env_file=None, **safe, demo_admin_password="admin")
    assert Settings(_env_file=None, **safe, demo_admin_password="").environment == "production"


def test_login_limit_is_shared_by_username_and_email(anonymous, monkeypatch):
    from app.core.config import get_settings
    from app.core.redis import get_redis

    get_redis().flushdb()
    monkeypatch.setattr(get_settings(), "login_rate_limit", 2)
    names = ["admin", "admin@demo.example.com", "admin", "ADMIN@demo.example.com"]
    codes = [
        anonymous.post(f"{A}/login", json={"username": n, "password": "wrong"}).status_code for n in names
    ]
    get_redis().flushdb()
    assert codes[:2] == [401, 401] and codes[-1] == 429


def test_a_sign_in_that_is_not_remembered_ends_with_the_browser(anonymous):
    r = anonymous.post(f"{A}/login", json={"username": "admin", "password": PASSWORD, "remember": False})
    assert "max-age" not in r.headers["set-cookie"].lower()
    assert "max-age" not in anonymous.post(f"{A}/refresh").headers["set-cookie"].lower()
    r = anonymous.post(f"{A}/login", json={"username": "admin", "password": PASSWORD, "remember": True})
    assert "max-age=604800" in r.headers["set-cookie"].lower()
    assert "max-age=604800" in anonymous.post(f"{A}/refresh").headers["set-cookie"].lower()


def test_change_password_needs_the_current_one_and_ends_other_sessions(login):
    here, elsewhere = login("clinician2"), login("clinician2")
    url, new = f"{A}/change-password", "another-long-passphrase"
    assert here.post(url, json={"current_password": "wrong", "new_password": new}).status_code == 422
    assert here.post(url, json={"current_password": PASSWORD, "new_password": "short"}).status_code == 422
    assert here.post(url, json={"current_password": PASSWORD, "new_password": new}).status_code == 204
    assert here.get(f"{A}/me").status_code == 200 and elsewhere.get(f"{A}/me").status_code == 401
    assert here.post(url, json={"current_password": new, "new_password": PASSWORD}).status_code == 204

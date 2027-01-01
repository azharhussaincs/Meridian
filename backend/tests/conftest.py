"""The first worker builds one database with the real migrations and seeder. Every worker then tests its own copy."""

import os
import shutil
import tempfile
from pathlib import Path

import pytest
from dotenv import dotenv_values
from sqlalchemy import create_engine, make_url, text

WORKER = os.environ.get("PYTEST_XDIST_WORKER", "main")
WORKER_NUMBER = int(WORKER.removeprefix("gw")) if WORKER.startswith("gw") else {"e2e": 14}.get(WORKER, 0)
_file = dotenv_values(Path(__file__).resolve().parents[2] / ".env")
# Workers inherit the environment changed below, so the original address is kept under its own name.
os.environ.setdefault("TEST_DATABASE_URL", os.environ.get("DATABASE_URL") or _file["DATABASE_URL"])
_base = make_url(os.environ["TEST_DATABASE_URL"])
_url = _base.set(database=f"crp_test_{WORKER}")
_redis = (os.environ.get("REDIS_URL") or _file.get("REDIS_URL") or "redis://127.0.0.1:6390/0").rsplit("/", 1)[
    0
]
_tmp = tempfile.TemporaryDirectory(prefix="crp-test-")
PASSWORD = "test-only-passphrase"
# Tests read a copy of the trained model, so they can never write into the project's model folder.
shutil.copytree(Path(__file__).resolve().parents[2] / "models" / "trained", f"{_tmp.name}/models/trained")

# Set before the application is imported, because settings are read once.
os.environ |= {
    "OMP_NUM_THREADS": "1", "OPENBLAS_NUM_THREADS": "1",  # parallel workers must not each use every core
    "ENVIRONMENT": "test", "DATABASE_URL": _url.render_as_string(hide_password=False),
    "REDIS_URL": f"{_redis}/{1 + WORKER_NUMBER}", "JWT_SECRET": "t" * 48, "COOKIE_SECURE": "false",
    "DEMO_USER_PASSWORD": PASSWORD, "DEMO_ADMIN_USERNAME": "admin", "DEMO_ADMIN_PASSWORD": PASSWORD, "LLM_PROVIDER": "offline", "ALLOW_EXTERNAL_LLM": "false",
    "EMBEDDING_PROVIDER": "hashing", "TASKS_EAGER": "true", "UPLOAD_DIR": f"{_tmp.name}/uploads",
    "DATA_DIR": f"{_tmp.name}/data", "MODELS_DIR": f"{_tmp.name}/models", "CORS_ORIGINS": "http://localhost:5180", "SMTP_HOST": "", "ERROR_WEBHOOK_URL": "",
    "LOGIN_RATE_LIMIT": "1000", "AI_RATE_LIMIT": "1000", "API_RATE_LIMIT": "100000",
}  # fmt: skip


RUN = os.environ.get("PYTEST_XDIST_TESTRUNUID", "local")[:8]
TEMPLATE = f"crp_test_template_{RUN}"


def _drop(connection, name: str) -> None:
    connection.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))


def _build() -> None:
    from alembic import command
    from alembic.config import Config

    from app import seed
    from app.bootstrap import ensure_model
    from app.core.config import REPO_ROOT
    from app.core.db import engine

    command.upgrade(Config(REPO_ROOT / "backend" / "alembic.ini"), "head")
    ensure_model()
    seed.run(24)
    engine.dispose()


def prepare() -> None:
    from app.core.redis import get_redis

    get_redis().flushdb()
    admin = create_engine(_base, isolation_level="AUTOCOMMIT")
    with admin.connect() as c:
        # Workers take turns: PostgreSQL cannot copy one database twice at the same moment.
        c.execute(text("SELECT pg_advisory_lock(727401)"))
        _drop(c, _url.database)
        shared = WORKER.startswith("gw")  # only parallel workers share a template, and only within one run
        if shared and c.scalar(text("SELECT 1 FROM pg_database WHERE datname = :n"), {"n": TEMPLATE}):
            c.execute(text(f'CREATE DATABASE "{_url.database}" TEMPLATE "{TEMPLATE}"'))
        else:
            c.execute(text(f'CREATE DATABASE "{_url.database}"'))
            _build()
            if shared:
                c.execute(text(f'CREATE DATABASE "{TEMPLATE}" TEMPLATE "{_url.database}"'))
        c.execute(text("SELECT pg_advisory_unlock(727401)"))
    admin.dispose()


def cleanup() -> None:
    from app.core.db import engine

    engine.dispose()
    admin = create_engine(_base, isolation_level="AUTOCOMMIT")
    with admin.connect() as c:
        _drop(c, _url.database)
    admin.dispose()


@pytest.fixture(scope="session")
def database():
    prepare()
    yield
    cleanup()


def pytest_sessionfinish(session):
    if hasattr(session.config, "workerinput") or not getattr(session.config.option, "numprocesses", None):
        return
    admin = create_engine(_base, isolation_level="AUTOCOMMIT")
    with admin.connect() as c:
        for name in c.scalars(
            text("SELECT datname FROM pg_database WHERE datname LIKE 'crp_test_template_%'")
        ).all():
            _drop(c, name)
    admin.dispose()


@pytest.fixture
def db(database):
    from app.core.db import SessionLocal

    with SessionLocal() as session:
        yield session


@pytest.fixture
def anonymous(database):
    from fastapi.testclient import TestClient

    from app.main import app

    return TestClient(app, base_url="http://localhost")


@pytest.fixture
def login(database):
    """login("nurse") returns a client signed in as that demo user."""
    from fastapi.testclient import TestClient

    from app.main import app

    def make(name: str) -> TestClient:
        client = TestClient(app, base_url="http://localhost")
        r = client.post(
            "/api/v1/auth/login", json={"email": f"{name}@demo.example.com", "password": PASSWORD}
        )
        assert r.status_code == 200, r.text
        client.headers["Authorization"] = f"Bearer {r.json()['access_token']}"
        return client

    return make


@pytest.fixture
def patient_id(login):
    """Finds a seeded patient by record number, as an administrator."""
    admin = login("admin")

    def find(mrn: str) -> str:
        return admin.get("/api/v1/patients", params={"q": mrn}).json()["items"][0]["id"]

    return find

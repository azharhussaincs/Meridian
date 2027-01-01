import logging
import re
import time
import uuid
from contextlib import asynccontextmanager
from threading import Thread

from fastapi import APIRouter, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import select, text

from app.api import ai, analytics, assessments, auth, patients, records, system
from app.core.config import get_settings
from app.core.db import SessionLocal
from app.core.errors import install_error_handlers
from app.core.logging import configure_logging, request_id_var
from app.core.redis import get_redis
from app.models import ModelVersion
from app.rag import embeddings

configure_logging()
settings = get_settings()
log = logging.getLogger("app.request")


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Load the embedding model in the background so the first question is not slow and startup is not blocked.
    Thread(target=embeddings.warm_up, daemon=True).start()
    yield


app = FastAPI(
    lifespan=lifespan,
    title="Clinical Risk Assessment API", version="1.0.0",
    description="Research prototype for clinical decision support. Synthetic data only. Not a medical device.",
    docs_url=None if settings.environment == "production" else "/docs",
    redoc_url=None,
    openapi_url=None if settings.environment == "production" else "/openapi.json",
)  # fmt: skip
install_error_handlers(app)
app.add_middleware(
    CORSMiddleware, allow_origins=settings.cors_list, allow_credentials=True, allow_methods=["GET", "POST", "PUT", "PATCH"],
    allow_headers=["Authorization", "Content-Type"], expose_headers=["X-Request-ID", "Content-Disposition"],
)  # fmt: skip


@app.middleware("http")
async def request_context(request: Request, call_next):
    supplied = request.headers.get("x-request-id", "")
    request_id = supplied if re.fullmatch(r"[\w-]{8,64}", supplied) else uuid.uuid4().hex
    token = request_id_var.set(request_id)
    started = time.perf_counter()
    length = request.headers.get("content-length", "0")
    try:
        if length.isdigit() and int(length) > (settings.max_upload_mb + 1) * 1024 * 1024:
            response = JSONResponse(
                {
                    "error": {
                        "code": "too_large",
                        "message": "The request is too large",
                        "request_id": request_id,
                    }
                },
                413,
            )
        else:
            response = await call_next(request)
        response.headers["X-Request-ID"] = request_id
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["X-Frame-Options"] = "DENY"
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        extra = {
            "method": request.method,
            "path": request.url.path,
            "status": response.status_code,
            "duration_ms": round((time.perf_counter() - started) * 1000, 1),
        }
        if not request.url.path.startswith("/health"):
            log.info("request", extra=extra)
        return response
    finally:
        request_id_var.reset(token)


api = APIRouter(prefix="/api/v1")
for module in (auth, patients, records, assessments, ai, analytics, system):
    api.include_router(module.router)
app.include_router(api)


@app.get("/health/live", tags=["Health"])
def live():
    return {"status": "ok"}


@app.get("/health/ready", tags=["Health"])
def ready():
    checks: dict[str, bool] = {}
    try:
        with SessionLocal() as db:
            db.execute(text("select 1"))
            checks["database"] = True
            checks["model"] = db.scalar(select(ModelVersion.id).where(ModelVersion.is_active)) is not None
    except Exception:
        checks.setdefault("database", False)
    try:
        checks["redis"] = bool(get_redis().ping())
    except Exception:
        checks["redis"] = False
    ok = all(checks.values())
    return JSONResponse({"status": "ok" if ok else "degraded", "checks": checks}, 200 if ok else 503)

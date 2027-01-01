import logging

import httpx
from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

from app.core.config import get_settings
from app.core.logging import request_id_var

log = logging.getLogger(__name__)


class AppError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def not_found(what: str = "Resource") -> AppError:
    return AppError(404, "not_found", f"{what} not found")


def _body(code: str, message: str, details: object = None) -> dict:
    error = {"code": code, "message": message, "request_id": request_id_var.get()}
    if details is not None:
        error["details"] = details
    return {"error": error}


def report_error(exc: Exception) -> None:
    """Monitoring hook: sends the error type and request ID only, never message text or patient data."""
    url = get_settings().error_webhook_url
    if not url:
        return
    try:
        httpx.post(
            url, json={"error_type": type(exc).__name__, "request_id": request_id_var.get()}, timeout=3
        )
    except httpx.HTTPError:
        log.warning("error webhook unreachable")


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    def handle_app(_: Request, exc: AppError):
        return JSONResponse(_body(exc.code, exc.message), exc.status)

    @app.exception_handler(HTTPException)
    def handle_http(_: Request, exc: HTTPException):
        return JSONResponse(_body("http_error", str(exc.detail)), exc.status_code, headers=exc.headers)

    @app.exception_handler(RequestValidationError)
    def handle_validation(_: Request, exc: RequestValidationError):
        details = [{"field": ".".join(map(str, e["loc"][1:])), "message": e["msg"]} for e in exc.errors()]
        return JSONResponse(
            _body("validation_error", "Some fields are invalid", jsonable_encoder(details)), 422
        )

    @app.exception_handler(Exception)
    def handle_unexpected(_: Request, exc: Exception):
        log.error("unhandled error", exc_info=exc, extra={"error_type": type(exc).__name__})
        report_error(exc)
        return JSONResponse(_body("internal_error", "An unexpected error occurred"), 500)

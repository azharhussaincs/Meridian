import logging
import time

import redis

from app.core.errors import AppError
from app.core.redis import get_redis

log = logging.getLogger(__name__)


def enforce(scope: str, identity: str, limit: int, window: int = 60, *, fail_closed: bool = False) -> None:
    """Fixed-window limiter. Sign-in fails closed if Redis is down; ordinary reads fail open and are logged."""
    key = f"rl:{scope}:{identity}:{int(time.time()) // window}"
    try:
        pipe = get_redis().pipeline()
        pipe.incr(key)
        pipe.expire(key, window)
        count = pipe.execute()[0]
    except redis.RedisError as exc:
        log.warning("rate limiter unavailable", extra={"error_type": type(exc).__name__})
        if fail_closed:
            raise AppError(503, "unavailable", "Sign-in is temporarily unavailable") from exc
        return
    if count > limit:
        raise AppError(429, "rate_limited", "Too many requests. Please wait a minute and try again.")

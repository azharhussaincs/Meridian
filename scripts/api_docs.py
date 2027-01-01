"""Rewrites docs/API.md from the running code. From backend/: .venv/bin/python ../scripts/api_docs.py"""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.main import app  # noqa: E402
from app.security.deps import require  # noqa: E402
from app.security.permissions import ROLES, Perm  # noqa: E402

INTRO = """# API

Generated from the code by `scripts/api_docs.py`. In development, <http://localhost:8010/docs> has full request and
response schemas and lets you try each call.

- All paths start with `/api/v1` except the health checks. Send `Authorization: Bearer <access token>` from
  `POST /auth/login`. Tokens last 15 minutes; `POST /auth/refresh` uses the cookie to issue another.
- Records outside the user's access return 404, exactly like records that do not exist. A missing permission returns 403.
- Errors look like `{"error": {"code", "message", "request_id", "details": [{"field", "message"}]}}`.
- `POST /ai/ask` and `POST /ai/summarize` may return `status: "queued"`. Poll `GET /ai/summaries/{id}` until it is
  `ready` or `failed`.

"""


def permissions(dependant) -> set[Perm]:
    found = set()
    for d in dependant.dependencies:
        if getattr(d.call, "__qualname__", "").startswith(require.__name__):
            found |= {p for c in d.call.__closure__ or () for p in _perms(c.cell_contents)}
        found |= permissions(d)
    return found


def _perms(value) -> list[Perm]:
    return [v for v in value if isinstance(v, Perm)] if isinstance(value, tuple | list | set | frozenset) else []


def routes(items, prefix=""):
    for r in items:
        if hasattr(r, "dependant") and getattr(r, "include_in_schema", False):
            yield prefix + r.path, r
        elif hasattr(r, "original_router"):
            yield from routes(r.original_router.routes, prefix + r.include_context.prefix)


lines = [INTRO, "| Method | Path | Needs |\n|---|---|---|\n"]
count = 0
for path, route in routes(app.routes):
    needs = ", ".join(f"`{p.value}`" for p in sorted(permissions(route.dependant)))
    public = path.startswith("/health") or path.rsplit("/", 1)[-1] in {"login", "refresh", "forgot-password", "reset-password"}
    for method in sorted(route.methods):
        lines.append(f"| {method} | `{path.removeprefix('/api/v1')}` | {needs or ('nothing' if public else 'sign-in')} |\n")
        count += 1
assert count == sum(len(m) for m in app.openapi()["paths"].values()), "some routes were not listed"
lines.append("\n## Roles\n\n| Permission | " + " | ".join(ROLES) + " |\n|---" * 1 + "|---" * len(ROLES) + "|\n")
for p in Perm:
    lines.append(f"| `{p.value}` | " + " | ".join("yes" if p in granted else "" for _, granted in ROLES.values()) + " |\n")
(ROOT / "docs" / "API.md").write_text("".join(lines))
print(count, "routes")

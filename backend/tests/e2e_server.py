"""Serves the API for the browser tests on its own throwaway database: python -m tests.e2e_server"""

import os

os.environ["PYTEST_XDIST_WORKER"] = "e2e"

from tests.conftest import cleanup, prepare  # noqa: E402  (sets the test environment first)

os.environ["CORS_ORIGINS"] = "http://localhost:5181"

if __name__ == "__main__":
    import uvicorn

    prepare()
    try:
        uvicorn.run("app.main:app", host="127.0.0.1", port=8011, log_level="warning")
    finally:
        cleanup()

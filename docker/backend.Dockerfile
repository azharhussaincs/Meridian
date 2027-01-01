FROM python:3.12-slim AS build
RUN pip install --no-cache-dir --disable-pip-version-check uv==0.14.0
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never UV_HTTP_TIMEOUT=300
WORKDIR /app/backend
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --frozen --no-dev --no-cache
# The embedding model is stored in the image, so no download happens while the service runs.
RUN HF_HOME=/opt/hf .venv/bin/python -c "from sentence_transformers import SentenceTransformer as S; S('sentence-transformers/all-MiniLM-L6-v2', device='cpu')"

FROM python:3.12-slim
RUN useradd --uid 10001 --no-create-home clinical \
  && mkdir -p /app/backend/uploads /app/models /app/data /tmp/home \
  && chown -R clinical /app/backend/uploads /app/models /app/data /tmp/home
ENV PATH=/app/backend/.venv/bin:$PATH PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 \
    HF_HOME=/opt/hf HF_HUB_OFFLINE=1 HOME=/tmp/home
WORKDIR /app/backend
COPY --from=build --chown=clinical /opt/hf /opt/hf
COPY --from=build /app/backend/.venv .venv
COPY backend/ ./
# The image has no git, which MLflow would otherwise warn about.
ENV GIT_PYTHON_REFRESH=quiet
USER clinical
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]

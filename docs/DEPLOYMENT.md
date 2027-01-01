# Deployment

## Development

`./start.sh` in the project folder does all of this. The steps below are for running one part by hand, for example the API
with automatic reload.

Needs Docker, Python 3.12 with [uv](https://docs.astral.sh/uv/), and Node 22 or newer. Create `.env` as in the README, then
start PostgreSQL and Redis:

```bash
docker compose up -d
```

Install, then migrate, train and seed (does nothing that is already done):

```bash
cd backend && uv sync && uv run python -m app.bootstrap
```

```bash
npm --prefix frontend ci
```

Run each in its own terminal:

```bash
cd backend && uv run uvicorn app.main:app --port 8010 --reload
```

```bash
cd backend && uv run celery -A app.worker worker --loglevel warning --concurrency 1
```

```bash
npm --prefix frontend run dev
```

The app is at <http://localhost:5180> and interactive API documentation at <http://localhost:8010/docs>.

## Commands

Run from `backend/`.

| Task | Command |
|---|---|
| Apply migrations | `uv run alembic upgrade head` |
| Create a migration | `uv run alembic revision --autogenerate -m "what changed"` |
| Train, evaluate and activate | `uv run python -m app.ml.train` |
| Train and evaluate without activating | `uv run python -m app.ml.train --no-register` |
| Seed synthetic patients (skipped if some exist) | `uv run python -m app.seed --patients 140` |

Each training run evaluates once on held-out patients and writes `models/evaluation/<version>.json`. Runs are logged with
MLflow in `models/mlruns`. Administrators can also train from the Model Intelligence page; that never activates the result.

## Containers

`docker compose --profile app up --build -d` runs six services. `setup` migrates, trains and seeds, then exits; the others
wait for it. Only the web port is published, on 127.0.0.1.

`./start.sh --docker` runs the same command and waits until the app answers.

Containers and the development servers both use port 5180, and the same database volume. Run one or the other, or set
`FRONTEND_PORT` with a matching `CORS_ORIGINS`.

They share the database but keep model files and uploads separately. After switching from one to the other, run setup again
so that a model is available: `start.sh` and Docker do this; by hand, run `python -m app.bootstrap`. Files uploaded in one
cannot be downloaded in the other, although their extracted text remains.

## Language model

`LLM_PROVIDER=auto` uses the first available of Anthropic, OpenAI and Ollama. Hosted providers also need
`ALLOW_EXTERNAL_LLM=true`, because patient text leaves the computer.

| Provider | Settings |
|---|---|
| Anthropic | `ANTHROPIC_API_KEY`, optional `ANTHROPIC_MODEL` |
| OpenAI | `OPENAI_API_KEY`, `OPENAI_MODEL` |
| Ollama | `OLLAMA_MODEL`, `OLLAMA_BASE_URL` |
| Hugging Face, on this computer | `LLM_PROVIDER=huggingface`, `HF_MODEL` |
| None | `LLM_PROVIDER=offline` |

- **Tested:** Ollama with `qwen2.5:7b` was run for real. Anthropic and OpenAI were tested only against simulated responses,
  because no keys were available. Try them with synthetic data first.
- **Anthropic:** the default, Claude Opus 5.6, needs 30-day data retention. Organisations with zero retention should set
  `ANTHROPIC_MODEL=claude-opus-5-5`. If the model declines a request, Anthropic may answer with a fallback model.
- **Speed:** on a laptop without a GPU, one answer took 4 minutes and one summary 12. Excerpts appear within a few seconds regardless.
- **Ollama and containers:** by default Ollama listens only on 127.0.0.1, which containers cannot reach. The app then uses
  excerpts. To connect them, make Ollama listen on the Docker bridge address with `OLLAMA_HOST`, and keep that port closed
  to your network.
- **Hugging Face and containers:** the image blocks model downloads. Set `HF_HUB_OFFLINE=0` and mount a cache at `/opt/hf`.

## Production settings

These make the setup safer; they do not make it fit for real patients (see [Security](SECURITY.md)).

- `ENVIRONMENT=production`. Startup then refuses insecure cookies and the example database password, and hides `/docs`.
- `COOKIE_SECURE=true` behind a TLS proxy, with `CORS_ORIGINS` and `PUBLIC_APP_URL` set to the public address.
- Configure nginx `realip` for that proxy in `docker/nginx.conf`. Otherwise all users share one address for rate limits.
- `SMTP_*` for password resets.
- Leave `DEMO_ADMIN_PASSWORD` empty (the API does not start in production with it set), and change the password of an existing
  `admin` account. `admin` / `admin` is for the isolated class demonstration only.
- Leave `DEMO_USER_PASSWORD` empty so demonstration accounts are not created.
- Keep secrets in a secret manager instead of `.env`.
- Monitor `/health/ready`, which checks the database, Redis and the model.
- Back up the `pgdata`, `uploads` and `models` volumes together.

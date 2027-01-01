#!/usr/bin/env bash
# Starts Meridian Clinical Risk. Run ./start.sh --help for the options.
set -Eeuo pipefail
umask 077
# shellcheck source=scripts/lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/scripts/lib.sh"

usage() {
  cat <<'TEXT'
Starts the Meridian Clinical Risk platform.

Usage: ./start.sh [--dev | --docker] [--retrain]

  --dev       Default. Runs the API, worker and web app on this computer, with
              PostgreSQL and Redis in Docker. Code changes to the web app show at
              once. Restart to pick up changes to the API or worker.
  --docker    Builds and runs everything in Docker.
  --retrain   Trains a new model and puts it into use before starting. Without
              this, a model is trained only if none exists.
  --help      Shows this text.

Safe to run again: services that already run are left alone. The database is
never reset. The two modes share one database and one web address, so only one
can run at a time.

Stop with ./stop.sh
TEXT
}

MODE=dev RETRAIN=''
for arg in "$@"; do
  case $arg in
    --dev) MODE=dev ;;
    --docker) MODE=docker ;;
    --retrain) RETRAIN=1 ;;
    -h | --help) usage; exit 0 ;;
    *) usage >&2; printf '\n' >&2; echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done
[[ " $* " == *" --dev "* && " $* " == *" --docker "* ]] && fail "Choose either --dev or --docker."

STARTED=()          # services this run started
STARTED_DATABASES='' # set when this run started PostgreSQL or Redis
STARTED_APP=''      # set when this run started the app containers
DONE=''
cleanup() {
  local code=$? name i
  trap - EXIT INT TERM HUP
  if [[ -z $DONE && $code -ne 0 ]]; then
    if ((${#STARTED[@]})) || [[ -n $STARTED_APP$STARTED_DATABASES ]]; then
      echo "Undoing what this run started. Data is kept." >&2
      for ((i = ${#STARTED[@]} - 1; i >= 0; i--)); do
        name=${STARTED[i]}
        stop_service "$name" || true
      done
      [[ -z $STARTED_APP ]] || compose stop setup backend worker frontend >/dev/null 2>&1 || true
      if [[ -n $STARTED_DATABASES ]]; then
        compose stop postgres redis >/dev/null 2>&1 || true
      fi
    fi
  fi
  unlock
  exit "$code"
}
trap cleanup EXIT
trap 'echo; echo "Interrupted." >&2; exit 130' INT
trap 'exit 143' TERM HUP

cd "$ROOT"
API_PORT=$(setting BACKEND_PORT 8010)
WEB_PORT=$(setting FRONTEND_PORT 5180)
DB_PORT=$(setting POSTGRES_PORT 5544)
REDIS_PORT=$(setting REDIS_PORT 6390)
WEB_URL="http://localhost:$WEB_PORT"
API_URL="http://127.0.0.1:$API_PORT"

# --- Checks ------------------------------------------------------------------------------------------------------
check_settings() {
  [[ -f .env ]] || fail "There is no .env file. Run: cp .env.example .env   then set the values that README.md lists."
  local key
  for key in POSTGRES_USER POSTGRES_PASSWORD POSTGRES_DB DATABASE_URL JWT_SECRET DEMO_USER_PASSWORD; do
    [[ -n $(setting "$key") ]] || fail "$key is empty in .env. README.md explains how to set it."
  done
  key=$(setting JWT_SECRET)
  ((${#key} >= 32)) || fail "JWT_SECRET in .env is too short. It needs at least 32 characters. .env.example shows how to make one."
  ok "Settings found in .env"
}

check_tools() {
  have curl || fail "curl is not installed."
  check_docker
  ok "Docker is running"
  [[ $MODE == dev ]] || return 0
  have node || fail "Node.js is not installed. Version 22 or newer is needed. Or use: ./start.sh --docker"
  [[ $(node -p 'process.versions.node.split(".")[0]') -ge 22 ]] || fail "Node.js $(node -v) is too old. Version 22 or newer is needed."
  if [[ ! -x backend/.venv/bin/python ]]; then
    info "Installing Python packages. The first time can take several minutes."
    if have uv; then
      (cd backend && uv sync --frozen) >"$LOG_DIR/install.log" 2>&1 || fail "Installing Python packages failed. See logs/install.log"
    elif have python3.12; then
      { python3.12 -m venv backend/.venv && backend/.venv/bin/pip install -r requirements.txt; } >"$LOG_DIR/install.log" 2>&1 || {
        rm -rf backend/.venv
        fail "Installing Python packages failed. See logs/install.log"
      }
    else
      fail "Python packages need uv (https://docs.astral.sh/uv/) or Python 3.12, and neither is installed. Or use: ./start.sh --docker"
    fi
  fi
  if [[ ! -x frontend/node_modules/.bin/vite ]]; then
    info "Installing web packages"
    npm --prefix frontend ci >"$LOG_DIR/install.log" 2>&1 || fail "Installing web packages failed. See logs/install.log"
  fi
  ok "Python and web packages are installed"
}

# need_port PORT SETTING WHAT
need_port() {
  if port_busy "$1"; then
    fail "Port $1, needed for $3, is in use by $(port_owner "$1"). Stop that program, or change $2 in .env."
  fi
}

check_mode() {
  local name
  if [[ $MODE == dev ]] && app_containers_up; then
    fail "The Docker version is already running at $WEB_URL. To switch: ./stop.sh   then ./start.sh"
  fi
  if [[ $MODE == docker ]]; then
    for name in "${SERVICES[@]}"; do
      if pid_of "$name" >/dev/null; then fail "The local version is already running. To switch: ./stop.sh   then ./start.sh --docker"; fi
    done
  fi
}

check_ports() {
  container_up postgres || need_port "$DB_PORT" POSTGRES_PORT PostgreSQL
  container_up redis || need_port "$REDIS_PORT" REDIS_PORT Redis
  if [[ $MODE == dev ]]; then
    pid_of backend >/dev/null || need_port "$API_PORT" BACKEND_PORT "the API"
    pid_of frontend >/dev/null || need_port "$WEB_PORT" FRONTEND_PORT "the web app"
  else
    container_up frontend || need_port "$WEB_PORT" FRONTEND_PORT "the web app"
  fi
  ok "Ports are free, or already used by this project"
}

# --- Steps -------------------------------------------------------------------------------------------------------
start_databases() {
  local was_running=1
  container_up postgres && container_up redis || was_running=''
  if [[ -z $was_running ]]; then
    STARTED_DATABASES=1
  fi
  compose up -d --wait postgres redis >"$LOG_DIR/docker.log" 2>&1 || {
    tail -n 15 "$LOG_DIR/docker.log" >&2
    fail "PostgreSQL or Redis did not start. See logs/docker.log"
  }
  ok "PostgreSQL on port $DB_PORT, Redis on port $REDIS_PORT"
}

in_backend() { (cd backend && .venv/bin/python -m "$@") >>"$LOG_DIR/setup.log" 2>&1; }

prepare_data() {
  info "Checking the database, the model and the synthetic patients. Training a first model takes a few minutes."
  : >"$LOG_DIR/setup.log"
  in_backend app.bootstrap || {
    tail -n 15 "$LOG_DIR/setup.log" >&2
    fail "Preparing the database or the model failed. See logs/setup.log"
  }
  if [[ -n $RETRAIN ]]; then
    info "Training a new model. This takes a few minutes."
    in_backend app.ml.train || {
      tail -n 15 "$LOG_DIR/setup.log" >&2
      fail "Training failed. The previous model stays in use. See logs/setup.log"
    }
    ok "New model trained and in use"
  fi
  ok "Database is up to date and a model is in use"
}

# wait_for NAME SECONDS CHECK...  Stops early if the process ends.
wait_for() {
  local name=$1 limit=$2 end
  shift 2
  end=$((SECONDS + limit))
  until "$@"; do
    if ! pid_of "$name" >/dev/null; then
      tail -n 15 "$LOG_DIR/$name.log" >&2
      fail "The $name stopped while starting. See logs/$name.log"
    fi
    if ((SECONDS >= end)); then
      tail -n 15 "$LOG_DIR/$name.log" >&2
      fail "The $name was not ready after $limit seconds. See logs/$name.log"
    fi
    sleep 0.5
  done
}
api_ready() { [[ $(http_code "$API_URL/health/ready") == 200 ]]; }
# 401 comes from the API itself, so it proves that the web app reaches it. It needs no sign-in.
web_ready() { [[ $(http_code "$WEB_URL/") == 200 && $(http_code "$WEB_URL/api/v1/patients") == 401 ]]; }
worker_ready() { (cd backend && .venv/bin/celery -A app.worker inspect ping -d "$WORKER_NAME" --timeout 3) >/dev/null 2>&1; }

start_local() {
  local name
  for name in "${SERVICES[@]}"; do
    if pid_of "$name" >/dev/null; then
      info "The $name is already running"
      continue
    fi
    rm -f "$(pid_file "$name")"
    STARTED+=("$name")
    case $name in
      backend) launch backend "$ROOT/backend" .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port "$API_PORT" ;;
      worker) launch worker "$ROOT/backend" .venv/bin/celery -A app.worker worker --hostname "$WORKER_NAME" --loglevel info --concurrency 1 ;;
      frontend) launch frontend "$ROOT/frontend" env API_URL="$API_URL" node node_modules/vite/bin/vite.js --port "$WEB_PORT" --strictPort ;;
    esac
  done
  wait_for backend 90 api_ready
  ok "API is ready"
  wait_for frontend 60 web_ready
  ok "Web app is ready and reaches the API"
  wait_for worker 90 worker_ready
  ok "Worker is ready"
}

start_docker() {
  local end
  container_up postgres && container_up redis || STARTED_DATABASES=1
  if app_containers_up; then info "The app is already running. It is rebuilt if the code changed."; else STARTED_APP=1; fi
  info "Building the images. The first time can take several minutes."
  compose build >"$LOG_DIR/docker.log" 2>&1 || {
    tail -n 20 "$LOG_DIR/docker.log" >&2
    fail "The build failed. See logs/docker.log"
  }
  ok "Images are built"
  if [[ -n $RETRAIN ]]; then
    info "Training a new model. This takes a few minutes."
    compose run --rm setup sh -c 'python -m app.bootstrap && python -m app.ml.train' >"$LOG_DIR/setup.log" 2>&1 || {
      tail -n 15 "$LOG_DIR/setup.log" >&2
      fail "Training failed. The previous model stays in use. See logs/setup.log"
    }
    ok "New model trained and in use"
  fi
  info "Starting. If there is no model yet, training one takes a few minutes."
  compose up -d >>"$LOG_DIR/docker.log" 2>&1 || {
    compose logs --tail 15 setup backend >&2 || true
    fail "The containers did not start. See logs/docker.log, or run: docker compose --profile app logs"
  }
  end=$((SECONDS + 180))
  until web_ready && worker_healthy; do
    if ((SECONDS >= end)); then
      compose ps >&2 || true
      fail "The app was not ready after 3 minutes. Run: docker compose --profile app logs"
    fi
    sleep 2
  done
  ok "API, worker and web app are ready"
}
worker_healthy() { compose exec -T worker sh -c 'celery -A app.worker inspect ping -d celery@$HOSTNAME --timeout 5' >/dev/null 2>&1; }

patient_count() {
  # The container already knows its own user and database, so no password is needed or shown.
  # shellcheck disable=SC2016
  compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select count(*) from patients"' 2>/dev/null || true
}

check_llm() {
  local url
  case $(setting LLM_PROVIDER auto) in
    auto | ollama)
      url=$(setting OLLAMA_BASE_URL http://localhost:11434)
      if [[ $(http_code "$url/api/tags") == 200 ]]; then
        ok "Ollama is reachable, for written explanations"
      else
        warn "Ollama is not reachable. Risk scores work. Without another provider, answers are excerpts from the record."
      fi
      ;;
  esac
}

# --- Run ---------------------------------------------------------------------------------------------------------
lock
WORKER_NAME="meridian-dev@$(hostname)"
step "Checking"
check_settings
check_tools
check_mode
check_ports

if [[ $MODE == dev ]]; then
  step "Starting the databases"
  start_databases
  step "Preparing data"
  if pid_of backend >/dev/null && [[ -z $RETRAIN ]] && api_ready; then ok "Already prepared"; else prepare_data; fi
  step "Starting the app"
  start_local
  LOGS="tail -f logs/backend.log logs/worker.log logs/frontend.log"
  API_SHOWN="$API_URL/docs"
else
  step "Starting in Docker"
  start_docker
  LOGS="docker compose --profile app logs -f backend worker frontend"
  API_SHOWN="$WEB_URL/api/v1 (through the web app only)"
fi
patients=$(patient_count)
[[ $patients =~ ^[1-9][0-9]*$ ]] || fail "The database has no patients. See logs/setup.log, or: docker compose --profile app logs setup"
ok "$patients patients in the database"
check_llm
DONE=1

cat <<TEXT

${BOLD}Meridian Clinical Risk is running${RESET}

  Web app   $WEB_URL
  API       $API_SHOWN
  Sign in   admin, with DEMO_ADMIN_PASSWORD from .env
            clinician@demo.example.com, with DEMO_USER_PASSWORD from .env
  Logs      $LOGS
  Stop      ./stop.sh

All patients are synthetic. Not for clinical use.
TEXT

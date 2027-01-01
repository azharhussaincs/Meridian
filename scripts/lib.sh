# Shared by start.sh and stop.sh. Not meant to be run directly.
# shellcheck shell=bash

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
RUN_DIR="$ROOT/.run"
LOG_DIR="$ROOT/logs"
SERVICES=(backend worker frontend)

if [[ -t 1 && -z ${NO_COLOR:-} ]]; then
  BOLD=$'\e[1m' DIM=$'\e[2m' RED=$'\e[31m' GREEN=$'\e[32m' YELLOW=$'\e[33m' RESET=$'\e[0m'
else
  BOLD='' DIM='' RED='' GREEN='' YELLOW='' RESET=''
fi
step() { printf '%s%s%s\n' "$BOLD" "$*" "$RESET"; }
ok()   { printf '  %sok%s    %s\n' "$GREEN" "$RESET" "$*"; }
info() { printf '  %s%s%s\n' "$DIM" "$*" "$RESET"; }
warn() { printf '  %swarn%s  %s\n' "$YELLOW" "$RESET" "$*" >&2; }
fail() { printf '%serror%s   %s\n' "$RED" "$RESET" "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

# Reads one setting from .env without running the file as a script. Never prints it.
setting() {
  local value=''
  if [[ -f "$ROOT/.env" ]]; then
    value=$(sed -n "s/^[[:space:]]*$1=//p" "$ROOT/.env" | tail -n 1 | tr -d '\r')
    value=${value%%[[:space:]]#*}
    value=${value%"${value##*[![:space:]]}"}
    if [[ $value =~ ^\"(.*)\"$ || $value =~ ^\'(.*)\'$ ]]; then value=${BASH_REMATCH[1]}; fi
  fi
  printf '%s' "${value:-${2:-}}"
}

compose() { docker compose --project-directory "$ROOT" -f "$ROOT/docker-compose.yml" --profile app "$@"; }
running_containers() { compose ps --status running --services 2>/dev/null | grep . || true; }
container_up() { running_containers | grep -qx "$1"; }
app_containers_up() { running_containers | grep -qxE 'backend|worker|frontend|setup'; }

check_docker() {
  have docker || fail "Docker is not installed. See https://docs.docker.com/get-docker/"
  docker compose version >/dev/null 2>&1 || fail "Docker Compose v2 is missing. Install the Docker Compose plugin."
  docker info >/dev/null 2>&1 || fail "Docker is not running, or this user may not use it. Start Docker and try again."
}

# --- Processes ---------------------------------------------------------------------------------------------------
# A PID file holds the PID and the time that process started. Both must match before a process counts as ours, so a
# PID that the system has since given to another program is never touched.
pid_file() { printf '%s/%s.pid' "$RUN_DIR" "$1"; }
started_at() { LC_ALL=C ps -o lstart= -p "$1" 2>/dev/null | tr -s ' ' | sed 's/^ //; s/ $//'; }

# Prints the PID of a service when it is running and is ours.
pid_of() {
  local file pid stamp
  file=$(pid_file "$1")
  [[ -f $file ]] || return 1
  { read -r pid; read -r stamp; } <"$file" || return 1
  [[ $pid =~ ^[0-9]+$ && -n $stamp && $(started_at "$pid") == "$stamp" ]] || return 1
  [[ $(ps -o state= -p "$pid" 2>/dev/null) != Z* ]] || return 1
  printf '%s' "$pid"
}

# launch NAME DIRECTORY COMMAND...  Runs in its own process group, with output in logs/NAME.log.
launch() {
  local name=$1 dir=$2 log="$LOG_DIR/$1.log" pid stamp
  shift 2
  [[ -f $log ]] && mv -f "$log" "$log.1"
  set -m
  (cd "$dir" && exec "$@") </dev/null >"$log" 2>&1 &
  pid=$!
  set +m
  disown "$pid"
  stamp=$(started_at "$pid")
  printf '%s\n%s\n' "$pid" "$stamp" >"$(pid_file "$name")"
}

# Asks the service to finish, then ends whatever is left of its own process group.
stop_service() {
  local name=$1 pid i
  if ! pid=$(pid_of "$name"); then
    rm -f "$(pid_file "$name")"
    return 1
  fi
  kill -TERM "$pid" 2>/dev/null || true
  for ((i = 0; i < 100; i++)); do
    pid_of "$name" >/dev/null || break
    sleep 0.2
  done
  if kill -0 -- "-$pid" 2>/dev/null; then
    kill -TERM -- "-$pid" 2>/dev/null || true
    sleep 1
    kill -KILL -- "-$pid" 2>/dev/null || true
    sleep 0.2
  fi
  if pid_of "$name" >/dev/null; then return 2; fi
  rm -f "$(pid_file "$name")"
}

port_busy() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
port_owner() {
  local owner=''
  if have ss; then
    owner=$(ss -ltnpH "sport = :$1" 2>/dev/null | sed -n 's/.*users:(("\([^"]*\)",pid=\([0-9]*\).*/\1, PID \2/p' | head -n 1)
  elif have lsof; then
    owner=$(lsof -nP -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | awk 'NR==2 {print $1 ", PID " $2}')
  fi
  printf '%s' "${owner:-another program}"
}
http_code() { curl -s -o /dev/null -m 5 -w '%{http_code}' "$1" 2>/dev/null || true; }

# Only one start or stop at a time. A lock left by a run that no longer exists is taken over.
LOCKED=''
lock() {
  local owner
  mkdir -p "$RUN_DIR" "$LOG_DIR"
  chmod 700 "$RUN_DIR" "$LOG_DIR"
  if ! mkdir "$RUN_DIR/lock" 2>/dev/null; then
    owner=$(cat "$RUN_DIR/lock/pid" 2>/dev/null || true)
    if [[ -n $owner ]] && kill -0 "$owner" 2>/dev/null; then
      fail "start.sh or stop.sh is already running (PID $owner). Wait for it to finish."
    fi
  fi
  echo $$ >"$RUN_DIR/lock/pid"
  LOCKED=1
}
unlock() { [[ -z $LOCKED ]] || rm -rf "$RUN_DIR/lock"; }

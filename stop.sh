#!/usr/bin/env bash
# Stops Meridian Clinical Risk. Run ./stop.sh --help for the options.
set -Eeuo pipefail
# shellcheck source=scripts/lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/scripts/lib.sh"

usage() {
  cat <<'TEXT'
Stops the Meridian Clinical Risk platform. Patient data, models and uploads are kept.

Usage: ./stop.sh [--docker]

  (no option)  Stops the whole project: local mode, Docker mode and the
               databases, however they were started.
  --docker     The same. Accepted so that it matches ./start.sh --docker.
  --help       Shows this text.

Only processes and containers of this project are stopped.
TEXT
}

for arg in "$@"; do
  case $arg in
    --docker) ;;
    -h | --help) usage; exit 0 ;;
    *) usage >&2; printf '\n' >&2; echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

cd "$ROOT"
trap unlock EXIT
trap 'echo; echo "Interrupted. Run ./stop.sh again to finish." >&2; exit 130' INT
trap 'exit 143' TERM HUP
lock

problems=0 stopped=0
step "Stopping"
for name in frontend worker backend; do
  code=0
  stop_service "$name" || code=$?
  case $code in
    0) ok "Stopped the $name"; stopped=1 ;;
    1) ;; # it was not running in local mode
    *) warn "The $name did not stop"; problems=1 ;;
  esac
done

if have docker && docker info >/dev/null 2>&1; then
  running=$(running_containers | paste -sd ' ' -)
  if [[ -n $running ]]; then
    # "stop" keeps the containers and their data. "down -v" would delete the database.
    if compose stop >"$LOG_DIR/docker.log" 2>&1 && [[ -z $(running_containers) ]]; then
      ok "Stopped the containers: $running"
      stopped=1
    else
      tail -n 10 "$LOG_DIR/docker.log" >&2
      warn "Some containers did not stop. See logs/docker.log"
      problems=1
    fi
  fi
else
  warn "Docker is not reachable, so containers could not be checked."
  problems=1
fi

echo
if ((problems)); then
  echo "${RED}Some parts may still be running.${RESET} See the messages above." >&2
  exit 1
fi
if ((stopped)); then
  echo "${BOLD}Meridian Clinical Risk has stopped.${RESET} All data is kept. Start again with ./start.sh"
else
  echo "Nothing was running."
fi

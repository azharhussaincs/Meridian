#!/usr/bin/env bash
# Runs every fast check in parallel. Needs `docker compose up -d` for PostgreSQL and Redis.
# Browser journeys are separate: npm --prefix frontend run test:e2e
set -u
cd "$(dirname "$0")/.."
logs=$(mktemp -d)
declare -A jobs
start() { local name=$1; shift; ("$@") >"$logs/$name" 2>&1 & jobs[$name]=$!; }
start lint      bash -c 'cd backend && .venv/bin/ruff check .'
start backend   bash -c "cd backend && .venv/bin/python -m pytest -n ${WORKERS:-4}"
start types     bash -c 'cd frontend && npx tsc --noEmit'
start frontend  bash -c 'cd frontend && npx vitest run'
failed=0
for name in "${!jobs[@]}"; do
  if wait "${jobs[$name]}"; then echo "pass  $name"; else echo "FAIL  $name"; tail -40 "$logs/$name"; failed=1; fi
done
rm -r "$logs"
exit $failed

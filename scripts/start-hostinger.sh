#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
mkdir -p logs

if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi

echo "[nwma] starting web on ${PORT:-3000} and worker..."
npm run start > logs/web.log 2>&1 &
WEB_PID=$!
npm run worker > logs/worker.log 2>&1 &
WORKER_PID=$!

term() {
  echo "[nwma] stopping..."
  kill "$WEB_PID" "$WORKER_PID" 2>/dev/null || true
  wait "$WEB_PID" "$WORKER_PID" 2>/dev/null || true
  exit 0
}
trap term SIGINT SIGTERM

# If either exits, stop both so host can restart
while kill -0 "$WEB_PID" 2>/dev/null && kill -0 "$WORKER_PID" 2>/dev/null; do
  sleep 2
done

echo "[nwma] a process exited; stopping both"
kill "$WEB_PID" "$WORKER_PID" 2>/dev/null || true
wait "$WEB_PID" "$WORKER_PID" 2>/dev/null || true
exit 1

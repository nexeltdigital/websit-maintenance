#!/usr/bin/env bash
# Hostinger cron entry point: processes queued/scheduled scans.
# Preferred (no worker runtime needed): set CRON_SECRET in hbuilds/config/.env
# and call this script from cron every 5 minutes:
#   bash /home/USER/domains/DOMAIN/hbuilds/last-source/scripts/hostinger-cron-worker.sh
#
# It will call the deployed app's internal cron endpoint, which runs scans
# inside the Next.js app process. Falls back to local worker:once if CRON_SECRET
# is not configured.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
mkdir -p logs
LOG="$ROOT/logs/worker-cron.log"
LOCK="$ROOT/logs/worker-cron.lock"

echo "----- $(date -u +%Y-%m-%dT%H:%M:%SZ) scan cron -----" >>"$LOG"

# Prevent overlapping cron runs.
exec 9>"$LOCK"
if ! flock -n 9; then
  echo "Another scan cron is running; skipping." >>"$LOG"
  exit 0
fi

BASE="$(cd "$ROOT/.." && pwd)"
if [ -f "$BASE/config/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$BASE/config/.env"
  set +a
fi

CRON_SECRET="${CRON_SECRET:-}"
APP_URL="${APP_URL:-}"
SCAN_BATCH_MAX="${WORKER_ONCE_MAX:-${SCAN_BATCH_MAX:-2}}"

if [ -n "$CRON_SECRET" ] && [ -n "$APP_URL" ]; then
  APP_URL="${APP_URL%/}"
  # APP_URL is sometimes stored without a scheme.
  case "$APP_URL" in
    http://*|https://*) ;;
    *) APP_URL="https://$APP_URL" ;;
  esac
  URL="$APP_URL/api/internal/cron/scans?max=$SCAN_BATCH_MAX"
  echo "Calling $APP_URL/api/internal/cron/scans" >>"$LOG"
  HTTP_CODE=$(curl -sS -m 280 -o "$ROOT/logs/worker-cron-last.json" -w "%{http_code}" \
    -H "Authorization: Bearer $CRON_SECRET" \
    "$URL" 2>>"$LOG" || true)
  echo "HTTP $HTTP_CODE" >>"$LOG"
  tail -c 2000 "$ROOT/logs/worker-cron-last.json" >>"$LOG" 2>/dev/null || true
  echo "" >>"$LOG"
  if [ "$HTTP_CODE" -ge 200 ] && [ "$HTTP_CODE" -lt 300 ]; then
    exit 0
  fi
  echo "Cron endpoint failed (HTTP $HTTP_CODE), falling back to local worker:once" >>"$LOG"
fi

# Fallback: local worker:once (legacy). Requires node_modules/tsx in last-source.
if [ ! -e "$ROOT/.env" ] && [ -f "$BASE/config/.env" ]; then
  ln -sf ../config/.env "$ROOT/.env"
  echo "Restored .env symlink" >>"$LOG"
fi
if [ ! -x "$ROOT/node_modules/.bin/tsx" ]; then
  echo "Restoring node_modules/tsx..." >>"$LOG"
  if [ -d "$BASE/current/nodejs/node_modules" ]; then
    rm -rf "$ROOT/node_modules"
    cp -a "$BASE/current/nodejs/node_modules" "$ROOT/node_modules"
  fi
  if [ ! -x "$ROOT/node_modules/.bin/tsx" ]; then
    export PATH=/opt/alt/alt-nodejs22/root/usr/bin:/opt/alt/alt-nodejs20/root/usr/bin:$PATH
    npm install --no-save --ignore-scripts --no-package-lock tsx@4.20.6 >>"$LOG" 2>&1 || true
  fi
fi

if ! command -v node >/dev/null 2>&1; then
  for nvm_dir in "$HOME/.nvm" "/usr/local/nvm"; do
    if [ -s "$nvm_dir/nvm.sh" ]; then
      # shellcheck disable=SC1091
      . "$nvm_dir/nvm.sh"
      nvm use --silent default >/dev/null 2>&1 || true
      break
    fi
  done
fi

if ! command -v node >/dev/null 2>&1; then
  for node_bin in \
    /opt/alt/alt-nodejs22/root/usr/bin \
    /opt/alt/alt-nodejs20/root/usr/bin \
    /opt/alt/alt-nodejs18/root/usr/bin \
    /opt/alt/alt-nodejs24/root/usr/bin; do
    if [ -x "$node_bin/node" ]; then
      export PATH="$node_bin:$PATH"
      break
    fi
  done
fi

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: node not found in cron PATH" >>"$LOG"
  exit 1
fi

run_once() {
  if [ -x "$ROOT/node_modules/.bin/tsx" ]; then
    "$ROOT/node_modules/.bin/tsx" src/worker/once.ts >>"$LOG" 2>&1
  else
    npx --no-install tsx src/worker/once.ts >>"$LOG" 2>&1
  fi
}

for attempt in 1 2 3 4 5; do
  if run_once; then
    exit 0
  fi
  if [ "$attempt" -lt 5 ]; then
    echo "worker:once failed (attempt $attempt), retrying..." >>"$LOG"
    rm -rf "$HOME/.cache/prisma-nodejs" "$HOME/.cache/prisma/master" 2>/dev/null || true
    sleep 2
  fi
done
echo "worker:once failed after 5 attempts" >>"$LOG"
exit 1

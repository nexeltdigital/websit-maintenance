#!/usr/bin/env bash
# Hostinger cron entry point: processes queued scans once, then exits.
# Add this as a cron job (every 5 minutes):
#   bash /home/USER/domains/DOMAIN/public_html/scripts/hostinger-cron-worker.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
mkdir -p logs
LOG="$ROOT/logs/worker-cron.log"

echo "----- $(date -u +%Y-%m-%dT%H:%M:%SZ) worker:once -----" >>"$LOG"

# Cron uses a minimal PATH; make Node available when present.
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

# Prisma library engine can panic transiently on Hostinger; retry up to 5 attempts.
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
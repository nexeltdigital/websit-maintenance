#!/usr/bin/env bash
# Hostinger cron entry point: sends the daily maintenance report email.
# Add this as a daily cron job (recommended: 09:00 Asia/Kolkata):
#   bash /home/USER/domains/DOMAIN/hbuilds/last-source/scripts/hostinger-daily-report.sh
#
# Requires CRON_SECRET and APP_URL in hbuilds/config/.env, plus SMTP_* /
# NOTIFY_EMAIL_TO for actual email delivery. Set FORCE_DAILY_REPORT=1 to ignore
# the "already sent today" de-duplication.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
mkdir -p logs
LOG="$ROOT/logs/daily-report.log"

echo "----- $(date -u +%Y-%m-%dT%H:%M:%SZ) daily report cron -----" >>"$LOG"

BASE="$(cd "$ROOT/.." && pwd)"
if [ -f "$BASE/config/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$BASE/config/.env"
  set +a
fi

CRON_SECRET="${CRON_SECRET:-}"
APP_URL="${APP_URL:-}"
FORCE_DAILY_REPORT="${FORCE_DAILY_REPORT:-}"

if [ -z "$CRON_SECRET" ] || [ -z "$APP_URL" ]; then
  echo "ERROR: CRON_SECRET or APP_URL missing in config/.env" >>"$LOG"
  exit 1
fi

APP_URL="${APP_URL%/}"
# APP_URL is sometimes stored without a scheme (e.g. domain.hostingersite.com).
case "$APP_URL" in
  http://*|https://*) ;;
  *) APP_URL="https://$APP_URL" ;;
esac
URL="$APP_URL/api/internal/cron/daily-report"
if [ "$FORCE_DAILY_REPORT" = "1" ] || [ "$FORCE_DAILY_REPORT" = "true" ]; then
  URL="$URL?force=1"
fi

echo "Calling $URL" >>"$LOG"
HTTP_CODE=$(curl -sS -m 120 -o "$ROOT/logs/daily-report-last.json" -w "%{http_code}" \
  -H "Authorization: Bearer $CRON_SECRET" \
  "$URL" 2>>"$LOG" || true)
echo "HTTP $HTTP_CODE" >>"$LOG"
tail -c 4000 "$ROOT/logs/daily-report-last.json" >>"$LOG" 2>/dev/null || true
echo "" >>"$LOG"

if [ "$HTTP_CODE" -ge 200 ] && [ "$HTTP_CODE" -lt 300 ]; then
  exit 0
fi
exit 1

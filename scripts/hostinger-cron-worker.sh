#!/usr/bin/env bash
# hPanel Custom command: bash /home/.../hbuilds/last-source/scripts/hostinger-cron-worker.sh
# Set the schedule separately. The app and its database own locking and processing.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="${HOSTINGER_ENV_FILE:-$ROOT/../config/.env}"
NODE="${NODE_BINARY:-/opt/alt/alt-nodejs22/root/bin/node}"
if [[ ! -x "$NODE" ]]; then NODE="$(command -v node)"; fi
# Parse dotenv syntax without executing assignments as shell code or exposing secrets in argv.
exec "$NODE" --env-file="$ENV_FILE" --input-type=module - <<'JS'
const secret = process.env.CRON_SECRET?.trim();
const host = process.env.APP_URL?.trim();
if (!secret || !host) {
  console.error("Missing CRON_SECRET or APP_URL");
  process.exit(1);
}
const url = new URL("/api/internal/cron/scans", host.includes("://") ? host : "https://" + host);
if (url.protocol !== "https:") throw new Error("Cron requires HTTPS");
url.searchParams.set("max", process.env.WORKER_ONCE_MAX || "2");
const deadline = Date.now() + 8 * 60_000;
try {
  do {
    const response = await fetch(url, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(280000),
      headers: { Authorization: "Bearer " + secret },
    });
    const data = await response.json().catch(() => null);
    console.log(new Date().toISOString(), "HTTP", response.status,
      "claimed", data?.claimed, "processed", data?.processed, data?.reports ?? {});
    if (!response.ok || !data?.ok) process.exitCode = 1;
    if (!data?.claimed) break;
    // Continue draining the same run without re-checking reports for each pair of sites.
    url.searchParams.set("drain", "1");
  } while (Date.now() < deadline);
} catch {
  console.error("Cron request failed or timed out. Check the application runtime logs.");
  process.exitCode = 1;
}
JS

# Hostinger worker setup (scan processing)

Scans are created instantly but **processed by a worker**. If the worker is not
running, scans stay `QUEUED` / `RUNNING` forever. Hostinger shared/Node hosting
usually keeps only the web process alive, so use one of the options below.

Pick the app directory first (the folder that contains `package.json`):

```bash
find ~/domains -maxdepth 3 -name package.json -not -path "*/node_modules/*"
cd ~/domains/<your-domain>/public_html   # or wherever package.json is
```

---

## Option 1 — SSH background worker (quick test)

Works until the process is killed by a server restart or hosting idle cleanup.
Useful to confirm scans complete.

```bash
cd ~/domains/<your-domain>/public_html
git pull origin main
npm install
mkdir -p logs

# detach from the SSH session
setsid nohup npm run worker > logs/worker.log 2>&1 < /dev/null &
sleep 3
tail -n 40 logs/worker.log
```

Expected log line:

```text
Nexelt Website Manager Agent worker ready
```

Check it is alive:

```bash
pgrep -af "worker/index.ts"
```

Stop it:

```bash
pkill -f "worker/index.ts"
```

If it disappears after you close SSH / after a while, use Option 2 or 3.

---

## Option 2 — Hostinger cron job (recommended for shared hosting)

`npm run worker:once` processes a few queued scans and exits. A cron job runs it
every 5 minutes, so you do not need a long-running process.

1. Create `.env` in the app directory with the same values as the Hostinger
   environment variables (cron does not inherit panel env vars):

   ```env
   NODE_ENV=production
   APP_URL=https://your-domain.com
   DATABASE_URL="mysql://USER:PASS@HOST:3306/DB"
   REDIS_URL="rediss://default:PASS@HOST:6379"
   AUTH_SECRET="same-value-as-panel"
   APP_ENCRYPTION_KEY="same-value-as-panel"
   WORKER_ONCE_MAX=2
   ```

2. Test it manually:

   ```bash
   cd ~/domains/<your-domain>/public_html
   bash scripts/hostinger-cron-worker.sh
   tail -n 40 logs/worker-cron.log
   ```

3. hPanel → **Advanced → Cron Jobs** → add a job:

   - Command:
     `bash /home/USER/domains/<your-domain>/public_html/scripts/hostinger-cron-worker.sh`
   - Schedule: every 5 minutes (`*/5 * * * *`)

   Replace `/home/USER/...` with the real absolute path from `pwd`.

Notes:

- Each run handles up to `WORKER_ONCE_MAX` scans (default 2). Set it to `1` if
  your plan kills cron jobs quickly.
- Scans older than `WORKER_ONCE_STALE_MINUTES` (default 20) that are stuck in
  `RUNNING` are requeued automatically.
- Scheduled daily/weekly scans are also created and processed by this cron run.

---

## Option 3 — Separate worker service (most reliable)

Best if Hostinger cannot keep a second process alive or you want screenshots /
Lighthouse without loading the web server.

Deploy the same repo to any Node host (VPS, Render, Railway, Fly.io) and run:

 ```bash
 npm install
 npx prisma generate
 npm run worker
 ```

Use exactly the same `DATABASE_URL`, `REDIS_URL`, `AUTH_SECRET`,
`APP_ENCRYPTION_KEY` as the Hostinger app. Do **not** run a second web server
there.

---

## Chrome for screenshots + Lighthouse

Playwright/Lighthouse need Chrome/Chromium. Without it, scans still complete but
page-rendering, screenshots and Lighthouse checks are marked as unavailable.

Check for a browser:

```bash
which google-chrome chromium chromium-browser 2>/dev/null
```

If found, set its path in `.env` / panel env:

```env
CHROME_PATH=/usr/bin/chromium
```

You can also try installing a Chromium build without root:

```bash
npx playwright-core install chromium
```

then point `CHROME_PATH` at the downloaded binary path printed by the command.
Shared hosting may block this or miss system libraries; in that case scans will
run HTTP-only checks or you should use Option 3 on a VPS.

---

## Verify a scan

1. In the app, open a website → **Scan**.
2. Status should change `QUEUED → RUNNING → COMPLETED` (or `FAILED` with a
   reason).
3. If still `QUEUED` after 5–10 minutes:

   ```bash
   bash scripts/hostinger-diagnose.sh
   tail -n 60 logs/worker.log          # Option 1
   tail -n 60 logs/worker-cron.log     # Option 2
   ```

   - `redis=error`: fix `REDIS_URL` (must be reachable, e.g. Upstash `rediss://`).
   - `db=error`: fix `DATABASE_URL`.
   - Worker log shows `Redis error` / `ECONNREFUSED`: Redis is not reachable from
     the server.
   - Nothing in the log: cron is not running or the path is wrong.

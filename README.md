# Nexelt Website Manager Agent

AI-assisted website maintenance and monitoring for agencies managing large client portfolios. Nexelt Website Manager Agent inventories client websites, runs **read-only** technical audits, tracks issues through a maintenance workflow, produces white-label PDF/CSV reports and keeps an auditable record of every scan.

> **Safety-first by design:** scans never write to, log in to, or modify a client website. A website must be explicitly authorized by an administrator before the scanner will make a single request to it.

---

## Contents

- [Features](#features)
- [Architecture](#architecture)
- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Environment variables](#environment-variables)
- [Running the app](#running-the-app)
- [First login and inventory import](#first-login-and-inventory-import)
- [Scanning model and safety](#scanning-model-and-safety)
- [AI analysis](#ai-analysis)
- [Reports](#reports)
- [Notifications](#notifications)
- [WordPress monitoring plugin](#wordpress-monitoring-plugin)
- [Roles and permissions](#roles-and-permissions)
- [API overview](#api-overview)
- [Database and migrations](#database-and-migrations)
- [Testing](#testing)
- [Production deployment](#production-deployment)
- [Troubleshooting](#troubleshooting)
- [Project layout](#project-layout)
- [Limitations](#limitations)

---

## Features

### Portfolio inventory
- Add, edit, archive-by-delete and search websites.
- Import 221+ websites in one CSV/XLSX upload (up to 2,000 rows and 10 MB per file).
- Filter by status, technology, client and authorization; sort by health, last scan, issue count or name.
- Assign a developer, set scan frequency, tags and internal notes.
- Per-site authorization gate and monitoring switch.

### Automated scanning
- Availability, HTTP status, response time and redirect chain validation.
- DNS resolution, TLS certificate validity/expiry, HSTS and security headers.
- Broken internal and external links (paced, bounded, deduplicated).
- `robots.txt`, `sitemap.xml`, favicon, soft-404 detection.
- Playwright browser snapshot: title/meta/canonical/H1, images without alt text, forms, console and JavaScript errors, failed requests, duplicate IDs, screenshots.
- Lighthouse mobile audit: performance, accessibility, SEO, best practices, LCP, CLS, INP/TBT, TTFB, speed index, large images, unused CSS/JS, render-blocking resources, compression and cache signals.
- Technology-aware audits:
  - **WordPress**: version exposure, REST API/user enumeration, login surface, plugin/theme signals, WooCommerce and Elementor checks, curated advisory matching, optional signed plugin data.
  - **Laravel**: debug mode, exposed `.env`/logs, health endpoints, security headers, session/cookie hints.
  - **Core PHP**: exposed files, error disclosure, PHP session/header hints.
  - **Static HTML**: metadata, accessibility basics, mixed content, cache/compression hints.
- Every result is stored as `PASS`, `FAIL`, `WARN`, `INFO`, `SKIP` or `ERROR`. A check is never reported as passed when it could not be verified.

### Issue management
- Deduplicated issues using a fingerprint of check key + normalized URL.
- Severity, status, assignee, comments, resolution notes and activity history.
- Rescan from an issue to verify whether a fix actually worked.
- Recurring issues reopen rather than duplicate.

### Scheduling and workers
- BullMQ + Redis queue with configurable concurrency, rate limiting and retries.
- Scheduler checks for due scans every five minutes and avoids double-queueing.
- Optional daily summary job.
- Progress updates and per-scan logs for the UI.

### Reports
- Portfolio, client, website, daily and weekly reports.
- Branded PDF via PDFKit, plus CSV export.
- Report snapshots are persisted in the database and on disk, so a historical deliverable remains reproducible.
- Download links are authenticated and path-traversal protected.

### Notifications
- In-app notification inbox with unread counts.
- Optional console, email (SMTP), Slack webhook and generic webhook delivery.
- Events: site down, SSL expiry, security findings, critical issue, performance regression, scan failure, completed scan and daily summary.
- Duplicate suppression window to avoid alert storms.

### Security and operations
- Custom JWT session stored in an HttpOnly, SameSite=Lax cookie (`jose`).
- Passwords hashed with bcrypt (cost 12).
- RBAC: `VIEWER` < `DEVELOPER` < `ADMIN`.
- AES-256-GCM encryption for WordPress integration secrets.
- Zod validation on mutating APIs.
- Login rate limiting backed by Redis.
- SSRF protection: URL validation, private/loopback/link-local blocking, port allow-list, redirect re-validation.
- Audit log for admin and report actions.
- Dark mode, responsive layout, accessible focus states.

---

## Architecture

```
 Next.js 15 App Router (UI + Route Handlers)
 ├─ React 19, TanStack Query, Tailwind, Recharts, Lucide
 ├─ API routes: auth, websites, scans, issues, reports, notifications, settings, users, audit logs
 ├─ Prisma → PostgreSQL
 └─ BullMQ producer → Redis
                         │
                         ▼
              Node worker (tsx)
              ├─ BullMQ scan worker
              ├─ Scheduler (due scans, daily summary)
              ├─ Playwright (system Chrome)
              ├─ Lighthouse (mobile)
              └─ AI analysis (OpenAI / Gemini / OpenRouter, optional)
```

Both the web process and the worker use the same Prisma schema and Redis instance. The web process does not run scans inline; it only enqueues jobs.

### Scan execution flow

1. A user requests a scan, or the scheduler finds a due website.
2. The API verifies the user, the site's `authorized` flag and that no scan is already active.
3. A `Scan` row and a BullMQ job are created; the UI polls progress.
4. The worker validates the URL again (SSRF), fetches the homepage, runs the modular checks, launches Playwright and Lighthouse, then runs technology-specific audits.
5. Findings are converted to deduplicated issues, a health score is calculated, screenshots are stored and notifications are emitted.
6. The AI layer produces a brief. If the provider is unavailable, the deterministic brief is used and the error is recorded.
7. The report/dashboard surfaces the verified data only.

---

## Requirements

- **Node.js 22+** and npm 10+
- **PostgreSQL 15+**
- **Redis 6+**
- **Google Chrome** (or Chromium/Edge) for Playwright and Lighthouse
- Optional: SMTP account, Slack webhook, AI API key

`docker-compose.yml` is included for Postgres/Redis if you prefer containers, but Docker is not required.

---

## Quick start

```bash
# 1. Install dependencies
npm install

# 2. Create your environment file
copy .env.example .env      # Windows
# cp .env.example .env      # macOS/Linux

# 3. Edit .env:
#    - DATABASE_URL
#    - AUTH_SECRET (openssl rand -base64 48)
#    - APP_ENCRYPTION_KEY (node -e "console.log(require('crypto').randomBytes(32).toString('base64'))")
#    - CHROME_PATH if Chrome is not auto-detected

# 4. Create the database (example)
createdb nexelt-website-manager-agent

# 5. Generate Prisma client, apply migrations and seed
npm run setup

# 6. Start the web app
npm run dev

# 7. In a second terminal, start the scan worker
npm run worker
```

Open <http://localhost:3000>. The seed creates an administrator from `SEED_ADMIN_*` (default `admin@nexelt-website-manager-agent.local` / `ChangeMe123!`). Change the password immediately outside local development.

### Windows notes

Chrome is usually at:

```
C:\Program Files\Google\Chrome\Application\chrome.exe
```

Set `CHROME_PATH` accordingly. The scanner also attempts auto-detection of Chrome/Edge.

---

## Environment variables

See [`.env.example`](./.env.example) for the complete commented list. Key values:

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `REDIS_URL` | Yes | Redis for BullMQ and rate limiting |
| `AUTH_SECRET` | Yes | JWT signing secret; ≥32 chars in production |
| `AUTH_SESSION_HOURS` | No | Session lifetime (default 12) |
| `APP_ENCRYPTION_KEY` | Yes | Base64 32-byte key for AES-256-GCM secrets |
| `APP_URL` | No | Public URL used in integration instructions |
| `SCAN_CONCURRENCY` | No | Parallel scans per worker (default 2) |
| `SCAN_REQUESTS_PER_MINUTE` | No | Outbound pacing budget (default 30) |
| `SCAN_PAGE_TIMEOUT_MS` | No | HTTP/browser timeout (default 45000) |
| `SCAN_MAX_PAGES` | No | Crawled pages per site (default 8) |
| `SCAN_MAX_LINKS` | No | Links checked per site (default 60) |
| `SCAN_SCREENSHOTS` | No | Capture screenshots (default true) |
| `SCAN_ALLOW_HTTP` | No | Allow non-HTTPS targets (default false) |
| `SCAN_ALLOWED_PORTS` | No | Allowed ports (default 80,443) |
| `SSRF_ALLOW_PRIVATE` | No | **Never enable in production** |
| `CHROME_PATH` | No | Chrome executable path |
| `LIGHTHOUSE_ENABLED` | No | Enable performance audits (default true) |
| `AI_PROVIDER` | No | `none`, `openai`, `gemini`, `openrouter` |
| `AI_MODEL` | No | Provider model name |
| `AI_API_KEY` | No | Provider API key |
| `AI_BASE_URL` | No | Override API base URL |
| `NOTIFICATION_CHANNELS` | No | Comma-separated `console,email,slack,webhook` |
| `SMTP_*`, `NOTIFY_EMAIL_TO` | No | Email delivery |
| `SLACK_WEBHOOK_URL` | No | Slack delivery |
| `GENERIC_WEBHOOK_URL` | No | Generic JSON webhook |
| `SEED_ADMIN_*` | No | Seed administrator credentials |
| `SEED_DEMO_WEBSITES` | No | Add reserved-domain demo records (default true) |

Platform settings (scan limits, thresholds, AI provider/model, notification channels, default frequency) can also be changed in **Settings** and are stored in the database. Environment values remain the source for secrets and hard runtime defaults.

---

## Running the app

```bash
# development web app
npm run dev

# development worker with reload
npm run worker:dev

# production build and start
npm run build
npm run start

# production worker
npm run worker
```

The worker must be running for queued scans, scheduled scans, retries and daily summaries. Without it, scans remain `QUEUED`.

---

## First login and inventory import

1. Sign in with the seeded admin account.
2. Open **Settings → Users** and create developer/viewer accounts.
3. Open **Websites → Import CSV / Excel**.
4. Download the CSV template or upload your own file.

Accepted columns (aliases are handled):

| Column | Required | Notes |
| --- | --- | --- |
| `name` | Yes | Website display name |
| `url` | Yes | Full URL; `https://` is added if missing |
| `clientName` | Yes | Client/company |
| `technology` | No | WordPress, Elementor, WooCommerce, Laravel, Core PHP, Static, Other |
| `hostingProvider` | No | Free text |
| `serverType` | No | Free text |
| `frequency` | No | Daily, Weekly, Monthly, Manual |
| `assignedDeveloperEmail` | No | Must match an existing user |
| `notes` | No | Internal note; do not store passwords |
| `tags` | No | Comma/semicolon separated |

Import behaviour:
- Duplicates inside the file are skipped.
- Existing URLs are skipped unless **Update existing** is selected.
- Imported sites are **not authorized** by default. Only opt in when every client has explicitly approved monitoring.
- Every import is written to the audit log.

---

## Scanning model and safety

- **Authorization gate:** `authorized=false` sites cannot be queued manually, by bulk scan or by the scheduler.
- **Monitoring gate:** scheduled scans require `monitoringEnabled=true` and a non-null `nextScanAt`.
- **Read-only:** the scanner only performs GET requests and browser page loads. It never submits forms, logs in, changes content or changes settings.
- **SSRF protection:** private, loopback, link-local and metadata addresses are rejected; redirects are re-validated; ports are restricted.
- **Pacing:** outbound request budget, per-request timeouts, maximum pages and maximum links.
- **Conservative results:** timeouts, blocked requests and unsupported checks become `ERROR`/`SKIP`, never `PASS`.
- **Deduplication:** findings are matched by a SHA-256 fingerprint of check key and normalized affected URL.
- **Health score:** weighted deductions from open findings, with CRITICAL/HIGH/MEDIUM/LOW weights; a confirmed down site scores 0.

### Health score

| Severity | Deduction per open issue |
| --- | --- |
| CRITICAL | 25 |
| HIGH | 12 |
| MEDIUM | 5 |
| LOW | 2 |

Warnings count at half weight. The score is clamped to 0–100. A website that is confirmed down is scored 0 regardless of other findings.

---

## AI analysis

AI is optional.

- Providers: OpenAI-compatible APIs, Google Gemini, OpenRouter.
- The prompt includes the verified findings only and explicitly forbids inventing issues or claiming fixes were applied.
- The model returns a summary, recurring patterns and top priorities.
- If the provider fails or no key is configured, a deterministic rule-based brief is generated locally and the provider error is surfaced in the scan detail.
- Provider and model can be selected in **Settings → AI analysis**; the API key remains in the environment.

Recommended models (subject to provider availability):
- OpenAI: `gpt-4o-mini`
- Gemini: `gemini-2.0-flash`
- OpenRouter: `openai/gpt-4o-mini`

---

## Reports

Generate from **Reports → New report**:

- **Portfolio** — all websites with health, issues, performance and status.
- **Client** — one client's portfolio.
- **Website** — a single site's detail and recommendations.
- **Daily / Weekly** — period summaries with scans, new fixes and critical findings.

Formats: PDF (branded) and CSV. Files are stored under `storage/reports/` and the snapshot is stored in the `Report` row. Downloads require an authenticated session and are audited.

Period dates are interpreted as server-local dates for the start/end of day and stored as UTC timestamps.

---

## Notifications

Configure channels in **Settings → Notifications** and credentials in `.env`.

- In-app notifications are always stored.
- Optional delivery: console, email (SMTP), Slack incoming webhook, generic webhook.
- A cooldown suppresses repeated alerts of the same type for the same website.
- Alert types: down, SSL expiry, security, critical issue, performance degradation, scan failure, completed scan, daily summary.

---

## WordPress monitoring plugin

The optional plugin adds facts that cannot be verified from outside: installed plugin versions and available updates, theme updates, PHP version, database size and backup freshness from a backup plugin filter.

1. Open a WordPress website in Nexelt Website Manager Agent.
2. Click **Generate secret** in the WordPress monitoring plugin section.
3. Copy the secret immediately (it is shown once).
4. Install `wordpress-plugin/nexelt-website-manager-agent-monitor.php`.
5. Add to `wp-config.php`:

   ```php
   define( 'NEXELT-WEBSITE-MANAGER-AGENT_SHARED_SECRET', 'the-secret-from-nexelt-website-manager-agent' );
   ```

6. Activate the plugin.

Request contract:

```
GET /wp-json/nexelt-website-manager-agent/v1/status
X-NWMA-Timestamp: 2026-12-02T09:00:00.000Z
X-NWMA-Signature: hex(hmac_sha256(secret, timestamp + "\n" + "/wp-json/nexelt-website-manager-agent/v1/status"))
```

The plugin rejects requests older than five minutes, invalid signatures and replayed signatures. It only reads data and supports a `nexelt-website-manager-agent_backup_status` filter for backup integrations. The secret is encrypted at rest with AES-256-GCM.

---

## Roles and permissions

| Capability | Viewer | Developer | Admin |
| --- | --- | --- | --- |
| View dashboard, websites, scans, issues, reports | ✓ | ✓ | ✓ |
| Comment, assign and update issues | — | ✓ | ✓ |
| Queue scans and generate reports | — | ✓ | ✓ |
| Create/edit websites | — | ✓ | ✓ |
| Authorize/revoke scanning | — | — | ✓ |
| Import inventory | — | — | ✓ |
| Delete websites | — | — | ✓ |
| Platform settings | Read-only | Read-only | ✓ |
| User management | — | — | ✓ |
| Audit log | — | — | ✓ |

---

## API overview

All endpoints except `POST /api/auth/login` and `GET /api/health` require the `nwma_session` cookie. Responses use JSON. Errors have the shape:

```json
{ "error": { "message": "Human readable", "code": "machine_code", "details": {} } }
```

| Method | Endpoint | Role | Purpose |
| --- | --- | --- | --- |
| POST | `/api/auth/login` | Public | Sign in; sets HttpOnly cookie |
| POST | `/api/auth/logout` | Any | Clear session |
| GET | `/api/auth/me` | Any | Current user, AI summary, maintenance window |
| GET | `/api/dashboard` | Any | Counts, charts, recent scans, top issues |
| GET | `/api/websites` | Any | Paginated list, search/filter/sort, facets |
| POST | `/api/websites` | Developer | Create website |
| GET | `/api/websites/import` | Any | Download CSV template |
| POST | `/api/websites/import` | Admin | CSV/XLSX import |
| POST | `/api/websites/bulk-scan` | Developer | Queue selected/all authorized sites |
| GET | `/api/websites/[id]` | Any | Website record |
| PATCH | `/api/websites/[id]` | Developer/Admin | Update; authorization admin-only |
| DELETE | `/api/websites/[id]` | Admin | Delete website and history |
| GET | `/api/websites/[id]/detail` | Any | Latest scan, scans, issues, trend, counts |
| POST | `/api/websites/[id]/scan` | Developer | Queue a manual scan |
| POST | `/api/websites/[id]/integration` | Admin | Generate/rotate WordPress secret |
| GET | `/api/scans` | Any | Paginated scan history |
| GET | `/api/scans/[id]` | Any | Scan detail with checks and issues |
| GET | `/api/scans/[id]/screenshot` | Any | Stored screenshot image |
| GET | `/api/issues` | Any | Paginated issues, search/filter/facets |
| GET | `/api/issues/[id]` | Any | Issue, comments, events, source scan |
| PATCH | `/api/issues/[id]` | Developer | Status/severity/assignee/notes |
| POST | `/api/issues/[id]/comments` | Developer | Add comment |
| POST | `/api/issues/[id]/rescan` | Developer | Queue verification scan |
| GET | `/api/reports` | Any | Report list |
| POST | `/api/reports` | Developer | Generate PDF/CSV report |
| GET | `/api/reports/[id]/download` | Any | Authenticated download |
| GET | `/api/notifications` | Any | Inbox with unread count |
| POST | `/api/notifications/read` | Any | Mark all or selected read |
| GET | `/api/settings` | Any | Platform settings + runtime summary |
| PATCH | `/api/settings` | Admin | Update platform settings |
| GET | `/api/users` | Admin | List users |
| POST | `/api/users` | Admin | Create user |
| PATCH | `/api/users/[id]` | Admin | Update role/status/password |
| GET | `/api/audit-logs` | Admin | Paginated audit log |
| GET | `/api/health` | Public | Liveness/readiness summary |

---

## Database and migrations

```bash
npm run db:generate   # generate Prisma client
npm run db:migrate    # create a new migration in development
npm run db:deploy     # apply committed migrations
npm run db:seed       # seed admin/settings/demo records
npm run db:studio     # inspect data
```

The initial migration is committed under `prisma/migrations/`. The seed:
- creates or updates the administrator from `SEED_ADMIN_*`;
- writes default platform settings without overwriting existing settings;
- optionally adds three reserved-domain demo records (`example.com`, `example.org`, `example.net`) that are **unauthorized and not monitored**;
- never creates fake scans, issues, scores or reports.

---

## Testing

```bash
npm run typecheck
npm test
```

The test command runs `tests/*.test.ts` with Node's test runner via `tsx`. Tests cover:
- SSRF URL validation (private ranges, protocols, ports, redirects);
- health score weighting and clamping;
- issue fingerprint stability and URL normalization;
- import row normalization;
- report CSV generation and escaping.

Add tests alongside the relevant module as new checks are introduced.

---

## Production deployment

### Build

```bash
npm ci
npx prisma generate
npx prisma migrate deploy
npm run build
```

### Processes

Run two long-lived processes:

```bash
# Web (behind a reverse proxy)
npm run start

# Worker (one or more instances)
npm run worker
```

Use a process manager (systemd, PM2, Docker, Kubernetes) with restart-on-failure. The worker scales horizontally; BullMQ coordinates jobs through Redis.

### Reverse proxy

Terminate TLS at the proxy and forward to the Next.js port. Ensure:
- `APP_URL` matches the public HTTPS URL;
- cookies are `Secure` automatically when `NODE_ENV=production`;
- request body limits allow 10 MB imports;
- timeouts allow report generation.

### Storage

Persist `storage/reports/` and `storage/screenshots/`. These directories are gitignored and must be on durable storage or a mounted volume. Back up PostgreSQL and the storage directories together for reproducible reports.

### Production checklist

- [ ] Strong `AUTH_SECRET` and `APP_ENCRYPTION_KEY`
- [ ] `NODE_ENV=production`
- [ ] PostgreSQL backups enabled
- [ ] Redis persistence/HA as appropriate
- [ ] `SSRF_ALLOW_PRIVATE=false`
- [ ] `SCAN_ALLOW_HTTP=false` unless a client explicitly needs HTTP
- [ ] Chrome/Lighthouse installed on worker hosts
- [ ] SMTP/Slack credentials tested
- [ ] Seed admin password changed
- [ ] Only authorized websites enabled for scanning
- [ ] Log aggregation for web and worker
- [ ] Alerting on worker health
- [ ] Report/screenshot storage backed up
- [ ] Restrict network egress if required by policy

---

## Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Scans stay `QUEUED` | Worker not running / Redis unavailable | Start `npm run worker`; check `REDIS_URL` |
| `Chrome not found` / Lighthouse unavailable | Chrome path wrong | Set `CHROME_PATH`; verify Lighthouse can launch Chrome |
| AI section shows rule-based only | Provider disabled or missing key | Set `AI_PROVIDER`/`AI_API_KEY`, or select provider in Settings |
| Email/Slack alerts not delivered | Channel disabled or credentials missing | Check Settings channel toggles and `.env` |
| `ECONNREFUSED` on login | Postgres down | Start PostgreSQL and verify `DATABASE_URL` |
| Import rejects file | >10 MB, >2,000 rows, or unreadable format | Split the file; use CSV/XLSX |
| Scan blocked for a site | Site not authorized | Admin must authorize after confirming permission |
| Report download 410 | File missing from storage | Regenerate the report |

Logs: web output in the terminal running `npm run start`; worker output in the terminal running `npm run worker`.

---

## Project layout

```
prisma/
  schema.prisma          # data model
  migrations/            # committed migrations
  seed.ts                # conservative seed
src/
  app/
    (app)/               # authenticated UI
      page.tsx           # dashboard
      websites/          # inventory + detail
      issues/            # issue board + detail modal
      scans/             # scan history + detail modal
      reports/           # report generation/list
      notifications/     # inbox
      settings/          # scanning, AI, notifications, users, runtime
      audit-logs/        # admin audit trail
    api/                 # route handlers
    login/               # login page
  components/
    ui/                  # primitives, table, modal, toast
    layout/              # app shell, sidebar, header widgets
  lib/
    scanner/             # checks, browser, lighthouse, technology audits, runner
    reports/             # report data + PDF/CSV renderers
    ai/                  # provider calls + deterministic fallback
    auth.ts, api.ts, settings.ts, notifications.ts, queue.ts, ...
  worker/                # BullMQ worker + scheduler
wordpress-plugin/
  nexelt-website-manager-agent-monitor.php  # optional signed read-only plugin
tests/                   # unit tests
storage/                 # generated screenshots/reports (gitignored)
```

---

## Limitations

- Lighthouse lab metrics are not field Core Web Vitals; INP is approximated from lab data when the run does not expose field INP.
- Plugin versions, PHP version, database size and backup freshness cannot be verified without the optional WordPress plugin; these checks report `SKIP`.
- Laravel/PHP runtime internals (queue workers, scheduler, OPcache) are not verifiable from outside and are reported as `SKIP`.
- Link crawling is bounded by configuration; it is not a full-site crawler.
- AI output is advisory and evidence-bound; it never modifies a website.
- Reports reflect the data snapshot at generation time.

---

## License

Proprietary. WordPress plugin component is GPL-2.0-or-later to remain compatible with WordPress licensing requirements.

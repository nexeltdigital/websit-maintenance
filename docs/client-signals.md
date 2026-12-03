# Client signals: RUM, feedback, bug reports and payment checks

This module adds Alert91-style client-facing monitoring to the existing Nexelt
Website Manager Agent without changing the product name or removing existing
features.

## What it adds

- **Embeddable monitor** (`/monitor.js`) that reports anonymous Core Web Vitals:
  LCP, FCP, CLS, INP and TTFB. Values are aggregated as p75 over 30 days.
- **Client feedback widget** with an NPS score (0–10) and optional comment.
- **Bug report widget** with page URL, optional name/email and a notification to
  the maintenance team.
- **Payment gateway watchdog** that checks a configured HTTPS gateway URL on
  every scan without sending credentials or creating a transaction.
- **Dashboard and website-detail intelligence**: NPS, response volume, open bug
  reports, RUM sample count and per-vital ratings.

Branding stays unchanged. Everything is exposed inside the existing app as
"Client signals".

## Database upgrade

For a fresh database, import `prisma/mysql-init.sql` in phpMyAdmin, or run:

```bash
npx prisma migrate deploy
npm run db:seed
```

For an existing Hostinger MySQL database, run these once in phpMyAdmin:

```text
prisma/mysql-add-client-signals.sql
prisma/mysql-fix-long-text.sql
```

The first script adds `Website.publicKey`, the optional payment gateway fields,
the new notification types and three tables: `RumMetric`, `FeedbackResponse`
and `BugReport`. Existing websites receive a random public key automatically.
Opening a website detail page also backfills a missing key.

The second script widens scanner, AI, comment and notification text columns from
`VARCHAR(191)` to `TEXT`. Without it, a scan can finish its checks and then fail
while saving a long recommendation or error message.

## Install the monitor on a client website

Open **Websites → [website] → Client signals**. Copy the embed snippet:

```html
<script defer src="https://your-app-domain/monitor.js?key=PUBLIC_KEY&widget=1"></script>
```

Place it before `</body>`.

- Core Web Vitals are collected as soon as the snippet loads.
- `widget=1` adds the floating **Feedback** button with NPS and bug-report forms.
- Remove `widget=1` to collect performance data only.
- The key is an unguessable per-website public identifier. It is not a secret
  that grants access to the dashboard.

## Public endpoints

All client endpoints accept JSON bodies as `text/plain` (for `sendBeacon`) or
`application/json`, and return CORS headers.

| Endpoint | Purpose |
| --- | --- |
| `POST /api/public/rum` | Anonymous Core Web Vitals measurements |
| `POST /api/public/feedback` | NPS score, optional comment |
| `POST /api/public/bug-report` | Client bug report |

They are rate-limited by website key and client IP. The app's middleware keeps
`/monitor.js` and `/api/public/*` public while every dashboard/API route still
requires the normal session.

## Payment gateway monitoring

Edit a website and set:

- **Payment gateway** — display name, for example `Razorpay` or `PayU`.
- **Gateway monitoring URL** — HTTPS status/API URL, for example
  `https://api.razorpay.com/v1/`.

If only a known gateway name is supplied, a sensible default URL is used. The
scanner performs a read-only reachability check:

- `2xx`/`3xx`, and `401`/`403` are treated as reachable.
- Network errors and `5xx` are critical.
- `404`/`410` are high severity and usually indicate a wrong monitoring URL.

No credentials are sent and no payment is attempted.

## Privacy and safety

- No cookies, form values or order data are read by `monitor.js`.
- Only anonymous performance numbers, an optional score/comment and optional
  reporter contact details are stored.
- Scan checks continue to use the SSRF-safe fetch path and read-only requests.
- Notification delivery uses the existing notification settings and channels.

## Verify locally

```bash
npx tsc --noEmit
npm test
npm run build
npm run dev
```

Then sign in, open a website, select **Client signals** and use the embed
snippet on any local page. To test without a browser, post directly:

```bash
curl -X POST http://localhost:3000/api/public/rum \
  -H "Content-Type: text/plain" \
  -d '{"key":"PUBLIC_KEY","metrics":[{"name":"LCP","value":2200}]}'
```

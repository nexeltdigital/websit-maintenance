# WebsiteChecker on Hostinger Business

## Incident observed on 24 December 2026

hPanel had a five-minute schedule and a command starting with the same schedule.
The 16:35 run reported `timeout: failed to run command ‘*/5’: No such file or directory`.
The shell script never started. The former script only invoked the scan endpoint.
The daily and three-hour report checks depended on the web process.

The daily summaries appeared on 16, 18, 20 and 24 December at 15:41, 17:41, 17:45 and
15:24 IST respectively. No summary appeared on 21–23 December. Scan history jumped from
manual records on 16 December to scheduled scans on 24 December. The latest deployed
commit was `5edb410`. Runtime logs showed the web timer starting at 16:23 and skipping
the already-created report. Historical process exit times and inbox receipt remain unknown.

## Activation after approval

1. Back up MySQL. Keep the existing app, database, Redis, authentication and encryption
   settings. Apply [the additive migration](../prisma/migrations/20261224120000_whatsapp_delivery/migration.sql)
   once. If Prisma tracks all three previous migrations use `npm run db:deploy`.
   For a manually initialized database run only the linked CREATE TABLE in phpMyAdmin.
   Keep all previous rows. Do not seed or reset production.
2. Keep Node 22.x and the existing build and start commands. Configure the environment
   below and deploy through the existing workflow. Pushing to main can trigger auto-deploy.
3. Open **Advanced → Cron Jobs**. Replace the malformed job with a single **Custom**
   job after the script is deployed. Enter only the following in **Command to run**.

   ```bash
   bash /home/u761683328/domains/kindly-lightsalmon-marten-08.hostingersite.com/hbuilds/last-source/scripts/hostinger-cron-worker.sh
   ```

   Set **Minute** to every 10 minutes (`*/10`) and **Hour**, **Day**, **Month**, **Weekday**
   to every (`*`). The schedule is `*/10 * * * *`. Keep it out of the command field.
   hPanel uses UTC. 07:00 IST is 01:30 UTC and 09:00 IST is 03:30 UTC.
4. Under **Settings → Scanning**, keep `Asia/Kolkata`, `07:00` for scheduled sites and
   `09:00` for email. Keep outbound notifications and daily digest enabled.
   Each site retains its daily, weekly, monthly or manual schedule. The 9 AM summary
   reflects completed and outstanding work at that time. The three-hour downtime and
   six-hour batch completion cooldowns still apply.
5. Check **View Output** for HTTP 200, counts and report status after the next run.
   Failed daily email handoff, missing WhatsApp credentials or a failed daily WhatsApp
   summary returns HTTP 503 and is retried on the next scheduled check. Verify scheduled
   history, the in-app summary and inbox receipt. Avoid forced sends.

The script uses Node 22 to read `hbuilds/config/.env` and POST to the protected route.
It processes batches for up to eight minutes plus the last request in flight. A new cron
run wakes the app after inactivity. No separate worker or report cron is required.
A killed batch's database lease expires after five minutes. Abandoned scans are requeued
after the stale interval. See [Hostinger's Node.js cron guide](https://www.hostinger.com/support/how-to-run-cron-jobs-for-node-js-websites-at-hostinger/).

## Server variables

```dotenv
NODE_ENV=production
APP_URL=https://kindly-lightsalmon-marten-08.hostingersite.com
IN_PROCESS_SCANS=false
WORKER_ONCE_MAX=2
WORKER_ONCE_STALE_MINUTES=20
WHATSAPP_PROVIDER=meta
```

Keep `CRON_SECRET` nonempty and identical for the app and cron. Preserve `DATABASE_URL`,
`REDIS_URL`, `AUTH_SECRET`, `APP_ENCRYPTION_KEY`, `NOTIFY_EMAIL_TO`, optional
`NOTIFY_EMAIL_CC` and `SMTP_FROM`. No SMTP host was visible in hPanel. With an empty
`SMTP_HOST`, Nodemailer uses `SENDMAIL_PATH` (default `/usr/sbin/sendmail`).
If that executable is unavailable or mail is rejected, set the existing provider's
`SMTP_HOST`, `SMTP_PORT` (465 TLS or 587 STARTTLS), `SMTP_USER`, `SMTP_PASSWORD`
and authorized sender. Acceptance alone cannot establish inbox delivery.

## WhatsApp delivery (Nexelt or Meta)

### Nexelt campaign provider

Set `WHATSAPP_PROVIDER=nexelt` and configure these server variables:

```dotenv
WHATSAPP_PROVIDER=nexelt
NEXELT_API_URL=https://backend.api-wa.co/campaign/nexelt-digital/api/v2
NEXELT_API_KEY=
NEXELT_USER_NAME=WebsiteChecker
WHATSAPP_DAILY_TEMPLATE=website_daily
WHATSAPP_REPORT_TIME=09:00
WHATSAPP_TIMEZONE=Asia/Kolkata
```

One POST per recipient goes to `NEXELT_API_URL` with `apiKey`, `campaignName` (`website_daily`),
`destination` (E.164 with `+`), `userName` and exactly four `templateParams` strings in order:
date (YYYY-MM-DD in `WHATSAPP_TIMEZONE`), total websites, websites UP, websites DOWN.
Counts come from the latest `Website` rows (`authorized: true`); sites with `UNKNOWN` status
or a stale last scan are counted as neither UP nor DOWN, so `total = up + down + unknown`.
The existing 10-minute cron checks `WHATSAPP_REPORT_TIME` in `WHATSAPP_TIMEZONE` and
`WhatsAppDelivery` rows keyed by `daily:<date>` prevent duplicate sends across restarts.
Only the daily campaign is sent in Nexelt mode; incident templates remain Meta-only.

### Required database table (migration)

`Settings > Notifications` reads and writes `WhatsAppDelivery` rows. If the deployed MariaDB
is missing that table, `/api/settings/whatsapp` previously returned a generic
"Internal server error" and the WhatsApp section could not render. Apply the additive
migration before enabling WhatsApp:

```bash
npx prisma migrate deploy
# or, from the app directory with DATABASE_URL set:
mysql "$DATABASE_URL" < prisma/migrations/20261224120000_whatsapp_delivery/migration.sql
```

The settings page now reports the missing table explicitly instead of a generic 500.
A fresh deployment must run `prisma generate` (included in `npm run build`) so the
Prisma client includes the `WhatsAppDelivery` model.

### Meta Cloud API

Keep WhatsApp disabled until production sends are approved. Configure secrets only on
the server. See [Meta's template API](https://www.postman.com/meta/whatsapp-business-platform/request/o65u5m5/send-message-template-text).

* `WHATSAPP_PHONE_NUMBER_ID` is the numeric sender ID in Meta API Setup.
* `WHATSAPP_GRAPH_VERSION` is a supported Graph version including the v prefix, e.g. `v27.0` (latest as of December 2026).
* `WHATSAPP_ACCESS_TOKEN` is a system user token with `whatsapp_business_messaging` for that number.
* `WHATSAPP_APP_SECRET` validates Meta's signed callbacks.
* `WHATSAPP_VERIFY_TOKEN` is a separate random value shared with Meta for webhook verification.

Configure [webhooks](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/) at
`https://kindly-lightsalmon-marten-08.hostingersite.com/api/public/whatsapp`. Subscribe the
WhatsApp Business Account to the `messages` field. Redact query strings in proxy access
logs. Accepted requests become sent, delivered, read or failed through
[status callbacks](https://www.postman.com/meta/whatsapp-business-platform/request/rgtfq23/message-status-update-notifications).

### Meta console setup checklist

1. **Meta Business Manager** → create/use a Business Account, then **developers.facebook.com → Create App → Connect with customers through WhatsApp**.
2. **App Dashboard → WhatsApp → API Setup**: choose the Business Account, connect and verify a dedicated business sender phone number, and finish display-name approval.
3. For real team numbers, switch the App to **Live** and complete **Business Verification** plus a payment method in Business Manager. In Development mode, only up to five test numbers added in the App Dashboard can receive messages.
4. **Business Settings → System users**: create an Admin system user, generate a permanent token with `whatsapp_business_messaging` (plus `whatsapp_business_management` if managing assets), and assign the WhatsApp Business Account and phone number to that user. This is `WHATSAPP_ACCESS_TOKEN`. A temporary token from API Setup is fine only for a short-lived test.
5. Get `WHATSAPP_PHONE_NUMBER_ID` from API Setup / WhatsApp Manager, and `WHATSAPP_APP_SECRET` from **App Settings → Basic**. Choose your own random `WHATSAPP_VERIFY_TOKEN`.
6. Put the values in Hostinger's app environment (`hbuilds/config/.env` / Environment Variables)
   so the running Next.js app can read them; the cron script itself only needs `CRON_SECRET`
   and `APP_URL` from `hbuilds/config/.env`. Sending requires `WHATSAPP_PHONE_NUMBER_ID`,
   `WHATSAPP_GRAPH_VERSION` (already `v27.0` in `.env.example`) and `WHATSAPP_ACCESS_TOKEN`;
   `WHATSAPP_APP_SECRET` and `WHATSAPP_VERIFY_TOKEN` enable signed delivery receipts.
   Never paste tokens or secrets into chat, tickets or source control.
7. **App Dashboard → WhatsApp → Configuration**: Callback URL
   `https://kindly-lightsalmon-marten-08.hostingersite.com/api/public/whatsapp`,
   Verify token = your `WHATSAPP_VERIFY_TOKEN`, subscribe to the `messages` webhook field, and ensure the WhatsApp Business Account is subscribed to the app.
8. Submit the five body-only templates below for approval in **WhatsApp Manager → Message Templates** (Utility category, English (US) `en_US`, positional `{{1}}…` text variables, no header/footer/buttons, valid sample values for every variable).
9. After deploy and migration, open **Settings → Notifications**: keep outbound notifications on, enter opted-in international recipient numbers, confirm template names and language, **Save WhatsApp**, click **Send Test WhatsApp**, check **Recent deliveries** for `delivered`, and only then tick **Enable WhatsApp**.

Enter the approved template names and language in **Settings → Notifications → WhatsApp
Cloud API**. Names are editable; use the following default names and parameter order.

| Default name | Example body |
| --- | --- |
| website_daily | Website report for {{1}}. Sites monitored {{2}}, scans completed in 24 hours {{3}}, sites down {{4}}, open issues {{5}}. Review the dashboard for details. |
| website_down | We could not reach {{1}} at {{2}} on two checks. Please review the site. |
| website_recovery | {{1}} at {{2}} is responding again. Monitoring continues. |
| website_ssl | The certificate for {{1}} at {{2}} expires on {{3}} UTC. Days remaining {{4}}. Please review renewal. |
| website_test | This is a test of your WebsiteChecker alerts. No action is needed. |

Enter up to 20 opted-in international numbers with country codes. Save WhatsApp settings.
The test button asks for confirmation and sends to all saved recipients. Failed requests
and negative receipts get up to three retries after 10, 20 and 40 minutes at the next
scheduler check. A timeout can be ambiguous if Meta accepted a message before disconnecting.
Disabling WhatsApp cancels pending retries. Logs show the latest 20 deliveries with masked
numbers. A failed homepage check triggers a second request after five seconds. Recovery
follows a confirmed incident. SSL reminders use the configured warning window, once per IST day.

## Local verification

Run `npm test` and `npm run typecheck`. To include database integration tests, point
`WEBSITECHECKER_TEST_DATABASE` at an empty migrated database named `websitechecker_qa`
on 127.0.0.1 with an explicit port. Tests use local SMTP and mocked Meta and website requests.

## Changed files

Paths are relative to the existing WebsiteChecker project.

```text
.env.example
docs/hostinger-worker.md
prisma/schema.prisma
prisma/migrations/20261224120000_whatsapp_delivery/migration.sql
scripts/hostinger-cron-worker.sh
src/app/(app)/settings/page.tsx
src/app/(app)/settings/whatsapp.tsx
src/app/api/internal/cron/daily-report/route.ts
src/app/api/internal/cron/scans/route.ts
src/app/api/issues/[id]/rescan/route.ts
src/app/api/public/whatsapp/route.ts
src/app/api/settings/route.ts
src/app/api/settings/whatsapp/route.ts
src/app/api/websites/[id]/scan/route.ts
src/app/api/websites/bulk-scan/route.ts
src/lib/daily-report.ts
src/lib/lease.ts
src/lib/notifications.ts
src/lib/queue.ts
src/lib/scan-batch.ts
src/lib/scanner/runner.ts
src/lib/scans.ts
src/lib/scheduler.ts
src/lib/settings.ts
src/lib/whatsapp.ts
src/worker/index.ts
src/worker/once.ts
tests/scheduling.test.ts
```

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

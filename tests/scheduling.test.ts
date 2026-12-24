import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type AddressInfo } from "node:net";
import { once } from "node:events";
import { createHmac } from "node:crypto";

test("WhatsApp recipient normalization, defaults and credential isolation", async () => {
  const { whatsappSchema, whatsappDefaults } = await import("../src/lib/whatsapp");
  assert.equal(whatsappDefaults.enabled, false);
  const valid = { ...whatsappDefaults, enabled: true, recipients: ["+919876543210", "919876543210"] };
  assert.deepEqual(whatsappSchema.parse(valid).recipients, ["+919876543210"]);
  for (const patch of [{ recipients: [] }, { recipients: ["123"] }, { accessToken: "invalid" }, { templates: {} }]) {
    assert.equal(whatsappSchema.safeParse({ ...valid, ...patch }).success, false);
  }
});

test("07:00 IST scan schedule preserves manual and weekly choices", async () => {
  const { nextScanFromFrequency } = await import("../src/lib/utils");
  const now = new Date("2026-12-24T01:30:00Z");
  const options = { timezone: "Asia/Kolkata", time: "07:00" };
  assert.equal(nextScanFromFrequency("DAILY", now, options)?.toISOString(), "2026-12-25T01:30:00.000Z");
  assert.equal(nextScanFromFrequency("WEEKLY", now, options)?.toISOString(), "2026-12-31T01:30:00.000Z");
  assert.equal(nextScanFromFrequency("MANUAL", now, options), null);
});

test("unsigned WhatsApp webhooks are refused", async () => {
  const hook = await import("../src/app/api/public/whatsapp/route");
  assert.equal((await hook.POST(new Request("https://example.invalid", { method: "POST" }))).status, 403);
});

const database = process.env.WEBSITECHECKER_TEST_DATABASE;
test("isolated MariaDB, local SMTP and mocked Meta", { skip: !database }, async t => {
  assert.match(database!, /^mysql:\/\/[^/]*@127\.0\.0\.1:\d+\/websitechecker_qa$/);
  let reject = true;
  const messages: string[] = [];
  const smtp = createServer(socket => {
    socket.write("220 local.test ESMTP\r\n");
    let buffer = "";
    let data = false;
    socket.on("data", chunk => {
      buffer += chunk.toString();
      if (data) {
        if (buffer.endsWith("\r\n.\r\n")) {
          if (!reject) messages.push(buffer);
          socket.write(reject ? "451 temporary failure\r\n" : "250 queued\r\n");
          buffer = "";
          data = false;
        }
        return;
      }
      while (buffer.includes("\r\n")) {
        const command = buffer.slice(0, buffer.indexOf("\r\n"));
        buffer = buffer.slice(command.length + 2);
        if (command === "DATA") { data = true; socket.write("354 continue\r\n"); }
        else if (command === "QUIT") socket.end("221 done\r\n");
        else socket.write("250 OK\r\n");
      }
    });
  });
  smtp.listen(0, "127.0.0.1");
  await once(smtp, "listening");
  t.after(() => { smtp.close(); });
  Object.assign(process.env, {
    DATABASE_URL: database, NODE_ENV: "test", REDIS_URL: "", CRON_SECRET: "test-only",
    SMTP_HOST: "127.0.0.1", SMTP_PORT: String((smtp.address() as AddressInfo).port),
    SMTP_USER: "", SMTP_PASSWORD: "", SMTP_FROM: "from@example.invalid",
    NOTIFY_EMAIL_TO: "to@example.invalid", NOTIFY_EMAIL_CC: "copy@example.invalid",
    WHATSAPP_ACCESS_TOKEN: "mock-only", WHATSAPP_PHONE_NUMBER_ID: "1234", WHATSAPP_GRAPH_VERSION: "v23.0",
    WHATSAPP_APP_SECRET: "fixture", WHATSAPP_VERIFY_TOKEN: "fixture-verify",
    SCAN_ALLOW_HTTP: "true", SSRF_ALLOW_PRIVATE: "true", SCAN_ALLOWED_PORTS: "80", SCAN_SCREENSHOTS: "false",
    SCAN_REQUESTS_PER_MINUTE: "60000", LIGHTHOUSE_ENABLED: "false", AI_PROVIDER: "none",
  });
  const { prisma: db } = await import("../src/lib/db");
  const { defaultSettings, updateSettings } = await import("../src/lib/settings");
  const { queueWebsite, claimScan, requeueStaleScans } = await import("../src/lib/scans");
  const { runScheduledReports } = await import("../src/lib/scheduler");
  const wa = await import("../src/lib/whatsapp");
  const hook = await import("../src/app/api/public/whatsapp/route");
  const cron = await import("../src/app/api/internal/cron/scans/route");
  const { withLease } = await import("../src/lib/lease");
  assert.deepEqual(await Promise.all([db.website.count(), db.setting.count(), db.notification.count(), db.whatsAppDelivery.count()]), [0, 0, 0, 0]);
  t.after(async () => {
    await db.website.deleteMany();
    await db.notification.deleteMany();
    await db.setting.deleteMany();
    await db.whatsAppDelivery.deleteMany();
    await db.$disconnect();
  });
  const settings = await updateSettings({ ...defaultSettings, notificationChannels: ["email"], dailyDigestTime: "00:00" });
  const site = await db.website.create({ data: { name: "Fixture", url: "http://127.0.0.1", clientName: "Test", frequency: "DAILY", authorized: true } });
  const config = { ...wa.whatsappDefaults, enabled: true, recipients: ["919876543210"] };
  const calls: string[] = [];
  let failMeta = false;
  let failedProbes = 0;
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    if (url.startsWith("http://127.0.0.1")) { failedProbes++; throw new Error("fixture offline"); }
    assert.equal(url, "https://graph.facebook.com/v23.0/1234/messages");
    const message = JSON.parse(String(options.body));
    assert.equal(message.type, "template");
    calls.push(message.template.name);
    return failMeta ? Response.json({ error: { code: 130429, message: "sensitive" } }, { status: 429 }) :
      Response.json({ messages: [{ id: "wamid." + calls.length }] });
  });

  await t.test("SMTP failure retries once with HTML, To and CC, and suppresses concurrent repeats", async () => {
    assert.equal((await runScheduledReports()).daily, "failed");
    reject = false;
    await Promise.all([runScheduledReports(), runScheduledReports()]);
    assert.equal((await runScheduledReports()).daily, "already sent recently");
    assert.equal(messages.length, 1);
    assert.match(messages[0], /To: to@example.invalid/);
    assert.match(messages[0], /Cc: copy@example.invalid/);
    assert.match(messages[0], /text\/html/);
    assert.equal(await db.notification.count({ where: { type: "DAILY_SUMMARY" } }), 1);
  });

  await t.test("WhatsApp daily event is absent at 08:59 IST and unique at 09:00 IST even without email", async sub => {
    await db.setting.create({ data: { key: "whatsapp", value: config } });
    await updateSettings({ dailyDigest: false });
    sub.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-24T03:29:00Z") });
    const where = { eventKey: "daily:2026-12-24" };
    await runScheduledReports();
    assert.equal(await db.whatsAppDelivery.count({ where }), 0);
    sub.mock.timers.tick(60000);
    await Promise.all([runScheduledReports(), runScheduledReports()]);
    assert.equal(await db.whatsAppDelivery.count({ where }), 1);
    await db.whatsAppDelivery.deleteMany({ where });
    calls.length = 0;
    await updateSettings({ dailyDigest: true });
  });

  await t.test("cross-process exclusion, stale recovery and claim races", async () => {
    await withLease("test", async () => assert.equal(await withLease("test", async () => true), undefined));
    const results = await Promise.all(Array.from({ length: 4 }, () => queueWebsite(site.id, { settings })));
    assert.equal(results.filter(r => r?.created).length, 1);
    const id = results.find(r => r?.created)!.id;
    const claims = await Promise.all([claimScan(id, site.id), claimScan(id, site.id)]);
    assert.equal(claims.filter(Boolean).length, 1);
    const stale = new Date(Date.now() - 3600000);
    await db.scan.update({ where: { id }, data: { startedAt: stale } });
    await requeueStaleScans();
    assert.equal((await db.scan.findUniqueOrThrow({ where: { id } })).status, "RUNNING");
    await db.scanJob.updateMany({ where: { jobId: id }, data: { updatedAt: stale } });
    await requeueStaleScans();
    assert.equal((await db.scan.findUniqueOrThrow({ where: { id } })).status, "QUEUED");
  });

  await t.test("cron authorization and real scan runner with two failed local probes", async () => {
    const url = "https://example.invalid/api/internal/cron/scans";
    assert.equal((await cron.POST(new Request(url))).status, 401);
    const response = await cron.POST(new Request(url, { headers: { Authorization: "Bearer test-only" } }));
    const result = await response.json();
    assert.equal(result.processed, 1, JSON.stringify(result));
    assert.equal(failedProbes, 2);
    assert.equal(calls.filter(n => n === "website_down").length, 1);
    assert.equal(await db.scan.count(), 1);
    assert.equal(await claimScan(result.results[0].scanId, site.id), false);
    assert.equal((await runScheduledReports()).down, "accepted");
    assert.equal((await runScheduledReports()).down, "already sent recently");
  });

  await t.test("daily summary, recovery, SSL cooldown, retry, signed delivery and out-of-order events", async () => {
    await wa.scheduledWhatsApp();
    await wa.scheduledWhatsApp();
    const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit" }).format(new Date()));
    assert.equal(calls.filter(x => x === "website_daily").length, hour >= 9 ? 1 : 0);
    const input = { website: { ...site, sslExpiresAt: new Date(Date.now() + 86400000) }, scanId: "recovered",
      previouslyDown: true, confirmedDown: false, sslWarningDays: 21 };
    await wa.scanWhatsApp(input);
    await wa.scanWhatsApp({ ...input, previouslyDown: false });
    assert.equal(calls.filter(n => n === "website_recovery").length, 1);
    assert.equal(calls.filter(n => n === "website_ssl").length, 1);
    failMeta = true;
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    await db.whatsAppDelivery.deleteMany({ where: { eventKey: `daily:${today}` } });
    await wa.enqueueWhatsApp(config, "daily", today, [today, "1", "1", "0", "0"]);
    assert.equal(await wa.scheduledWhatsApp(), "failed");
    failMeta = false;
    await db.whatsAppDelivery.updateMany({ where: { eventKey: `daily:${today}` }, data: { nextAttempt: new Date(0) } });
    assert.equal(await wa.scheduledWhatsApp(), "checked");
    await db.whatsAppDelivery.deleteMany({ where: { eventKey: `daily:${today}` } });
    failMeta = true;
    await wa.enqueueWhatsApp(config, "test", "retry", []);
    await wa.flushWhatsApp(config);
    const row = await db.whatsAppDelivery.findFirstOrThrow({ where: { kind: "test" } });
    assert.equal(row.status, "retry");
    assert.equal(row.errorCode, "META_130429");
    failMeta = false;
    await db.whatsAppDelivery.update({ where: { id: row.id }, data: { nextAttempt: new Date(0) } });
    await Promise.all([wa.flushWhatsApp(config), wa.flushWhatsApp(config)]);
    const sent = await db.whatsAppDelivery.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(sent.attempts, 2);
    assert.equal(sent.status, "accepted");
    await wa.recordWhatsAppStatus(sent.messageId!, "failed", 130429);
    await wa.recordWhatsAppStatus(sent.messageId!, "failed", 130429);
    assert.equal((await db.whatsAppDelivery.findUniqueOrThrow({ where: { id: row.id } })).status, "retry");
    const body = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: "1234" },
      statuses: [{ id: sent.messageId, status: "delivered" }, { id: sent.messageId, status: "sent" }] } }] }] });
    const signature = "sha256=" + createHmac("sha256", "fixture").update(body).digest("hex");
    const res = await hook.POST(new Request("https://example.invalid", { method: "POST", body, headers: { "x-hub-signature-256": signature } }));
    assert.equal(res.status, 200);
    assert.equal((await db.whatsAppDelivery.findUniqueOrThrow({ where: { id: row.id } })).status, "delivered");
  });
});

import test from "node:test";
import assert from "node:assert/strict";

test("Nexelt daily counts use latest results and never miscount unknown or stale sites", async () => {
  const { buildNexeltDailyCounts, dailyTemplateParams } = await import("../src/lib/nexelt");
  const now = new Date("2026-12-24T03:30:00Z"); // 09:00 IST
  const sites = [
    { status: "HEALTHY", frequency: "DAILY", lastScanAt: new Date(now.getTime() - 3_600_000) },
    { status: "WARNING", frequency: "WEEKLY", lastScanAt: new Date(now.getTime() - 24 * 3_600_000) },
    { status: "CRITICAL", frequency: "MONTHLY", lastScanAt: new Date(now.getTime() - 10 * 24 * 3_600_000) },
    { status: "DOWN", frequency: "DAILY", lastScanAt: new Date(now.getTime() - 3_600_000) },
    { status: "UNKNOWN", frequency: "DAILY", lastScanAt: null },
    { status: "HEALTHY", frequency: "DAILY", lastScanAt: new Date(now.getTime() - 72 * 3_600_000) }, // stale
    { status: "HEALTHY", frequency: "MANUAL", lastScanAt: new Date(now.getTime() - 72 * 3_600_000) },
  ];
  const counts = buildNexeltDailyCounts(sites, "Asia/Kolkata", now);
  assert.equal(counts.date, "2026-12-24");
  assert.equal(counts.total, 7);
  assert.equal(counts.up, 4);
  assert.equal(counts.down, 1);
  assert.equal(counts.unknown, 2);
  assert.equal(counts.up + counts.down + counts.unknown, counts.total);
  assert.deepEqual(dailyTemplateParams(counts), ["2026-12-24", "7", "4", "1"]);
  assert.equal(dailyTemplateParams(counts).length, 4);
  assert.ok(dailyTemplateParams(counts).every(p => typeof p === "string"));
});

test("report time and timezone gate 09:00 IST and delayed cron runs", async () => {
  const { localMinutes } = await import("../src/lib/nexelt");
  assert.deepEqual(localMinutes("Asia/Kolkata", new Date("2026-12-24T03:29:00Z")), { date: "2026-12-24", minutes: 539 });
  assert.deepEqual(localMinutes("Asia/Kolkata", new Date("2026-12-24T03:30:00Z")), { date: "2026-12-24", minutes: 540 });
  assert.deepEqual(localMinutes("Asia/Kolkata", new Date("2026-12-24T04:35:00Z")), { date: "2026-12-24", minutes: 605 });
  assert.deepEqual(localMinutes("Asia/Kolkata", new Date("2026-12-24T18:30:00Z")), { date: "2026-12-25", minutes: 0 });
});

test("Nexelt payload, timeout, failure codes and provider config isolation", async () => {
  const { env } = await import("../src/lib/env");
  const nexelt = await import("../src/lib/nexelt");
  const whatsapp = await import("../src/lib/whatsapp");

  env.whatsapp.provider = "nexelt";
  env.whatsapp.nexelt.apiKey = "unit-test-key-never-logged";
  env.whatsapp.nexelt.apiUrl = "https://backend.api-wa.co/campaign/nexelt-digital/api/v2";
  env.whatsapp.nexelt.userName = "WebsiteChecker";
  env.whatsapp.dailyTemplate = "website_daily";
  env.whatsapp.meta.accessToken = "";
  env.whatsapp.meta.phoneNumberId = "";
  env.whatsapp.meta.graphVersion = "";
  assert.equal(whatsapp.configured(), true, "Nexelt mode must not require Meta credentials");

  const requests: Array<{ url: string; init: RequestInit }> = [];
  const originalFetch = globalThis.fetch;
  let mode: "ok" | "http500" | "timeout" | "network" = "ok";
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), init: init ?? {} });
    if (mode === "ok") return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
    if (mode === "http500") return new Response("error", { status: 500 });
    if (mode === "timeout") {
      const error = new Error("timed out");
      error.name = "TimeoutError";
      throw error;
    }
    throw new Error("network down");
  }) as typeof fetch;
  const logs: unknown[][] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => { logs.push(args); };
  try {
    const params = ["2026-12-24", "130", "128", "2"];
    const ok = await nexelt.sendNexeltTemplate({ destination: "+919876543210", campaignName: "website_daily", templateParams: params });
    assert.deepEqual(ok, { status: "accepted", errorCode: null });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, "https://backend.api-wa.co/campaign/nexelt-digital/api/v2");
    assert.equal(requests[0].init.method, "POST");
    const body = JSON.parse(String(requests[0].init.body));
    assert.deepEqual(body, {
      apiKey: "unit-test-key-never-logged",
      campaignName: "website_daily",
      destination: "+919876543210",
      userName: "WebsiteChecker",
      templateParams: params,
    });
    const headers = requests[0].init.headers as Record<string, string>;
    assert.equal(headers.Authorization, undefined);
    assert.equal(headers["Content-Type"], "application/json");

    mode = "http500";
    assert.deepEqual(await nexelt.sendNexeltTemplate({ destination: "+919876543210", campaignName: "website_daily", templateParams: params }),
      { status: "retry", errorCode: "NEXELT_HTTP_500" });
    mode = "timeout";
    assert.deepEqual(await nexelt.sendNexeltTemplate({ destination: "+919876543210", campaignName: "website_daily", templateParams: params }),
      { status: "retry", errorCode: "NEXELT_TIMEOUT" });
    mode = "network";
    assert.deepEqual(await nexelt.sendNexeltTemplate({ destination: "+919876543210", campaignName: "website_daily", templateParams: params }),
      { status: "retry", errorCode: "NEXELT_NETWORK" });
    assert.equal(JSON.stringify(logs).includes("unit-test-key-never-logged"), false, "API key must never be logged");
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
  }

  const invalid = whatsapp.whatsappSchema.safeParse({
    ...whatsapp.whatsappDefaults, enabled: true, recipients: ["+919876543210"],
  });
  assert.equal(invalid.success, true);
  assert.deepEqual(invalid.data?.recipients, ["+919876543210"]);
  env.whatsapp.provider = "meta";
});

test("130 monitored websites: missing/unknown scan is counted as UNKNOWN, never as UP", async () => {
  const { buildNexeltDailyCounts, dailyTemplateParams } = await import("../src/lib/nexelt");
  const now = new Date("2026-12-25T03:30:00Z"); // 09:00 IST
  const sites = [];
  for (let i = 0; i < 129; i++) {
    sites.push({ status: "HEALTHY", frequency: "DAILY", lastScanAt: new Date(now.getTime() - 2 * 3_600_000) });
  }
  // The 130th monitored site exists but has no completed scan evidence.
  sites.push({ status: "UNKNOWN", frequency: "DAILY", lastScanAt: null });

  const counts = buildNexeltDailyCounts(sites, "Asia/Kolkata", now);
  assert.equal(counts.date, "2026-12-25");
  assert.equal(counts.total, 130);
  assert.equal(counts.up, 129);
  assert.equal(counts.down, 0);
  assert.equal(counts.unknown, 1);
  assert.equal(counts.up + counts.down + counts.unknown, counts.total);
  assert.deepEqual(dailyTemplateParams(counts), ["2026-12-25", "130", "129", "0"]);
  assert.equal(dailyTemplateParams(counts).length, 4);
});

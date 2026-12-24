import test from "node:test";
import assert from "node:assert/strict";

// Set Nexelt mode before any module reads env; no Meta credentials are supplied.
process.env.WHATSAPP_PROVIDER = "nexelt";
process.env.NEXELT_API_KEY = "unit-test-key-never-logged";
delete process.env.WHATSAPP_ACCESS_TOKEN;
delete process.env.WHATSAPP_PHONE_NUMBER_ID;
delete process.env.WHATSAPP_VERIFY_TOKEN;
delete process.env.WHATSAPP_APP_SECRET;

type Stub = {
  setting: { findUnique: () => Promise<unknown> };
  whatsAppDelivery: {
    findFirst: () => Promise<unknown>;
    findMany: () => Promise<unknown>;
  };
};

const stub: Stub = {
  setting: {
    findUnique: async () => ({
      key: "whatsapp",
      value: {
        enabled: false,
        recipients: ["919876543210"], // legacy digits-only format
        language: "en_US",
        templates: { daily: "website_daily", down: "website_down", recovery: "website_recovery", ssl: "website_ssl", test: "website_test" },
      },
    }),
  },
  whatsAppDelivery: {
    findFirst: async () => { throw Object.assign(new Error("Table `websitechecker.WhatsAppDelivery` does not exist"), { code: "P2021" }); },
    findMany: async () => [],
  },
};

// The lazy Prisma proxy picks this up from globalThis in non-production.
(globalThis as unknown as { prisma: Stub }).prisma = stub;

test("missing WhatsAppDelivery table reports remediation instead of a generic 500", async () => {
  const { getWhatsAppOverview, isMissingDeliverySchema, configured, provider } = await import("../src/lib/whatsapp");
  const p2021 = Object.assign(new Error("Table does not exist"), { code: "P2021" });
  const staleClient = new TypeError("Cannot read properties of undefined (reading 'findFirst')");
  assert.equal(isMissingDeliverySchema(p2021), true);
  assert.equal(isMissingDeliverySchema(staleClient), true);
  assert.equal(isMissingDeliverySchema(new Error("Connection refused")), false);

  assert.equal(provider(), "nexelt");
  assert.equal(configured(), true, "Nexelt mode must not require Meta credentials");

  const overview = await getWhatsAppOverview();
  assert.equal(overview.schemaReady, false);
  assert.match(overview.schemaMessage ?? "", /20261224120000_whatsapp_delivery/);
  assert.deepEqual(overview.settings.recipients, ["+919876543210"]);
  assert.deepEqual(overview.logs, []);
  assert.equal(overview.provider, "nexelt");
  assert.equal(overview.webhook, false);
  assert.equal(JSON.stringify(overview).includes("unit-test-key-never-logged"), false);
});

test("overview masks recipients when delivery table is available", async () => {
  const { getWhatsAppOverview } = await import("../src/lib/whatsapp");
  stub.whatsAppDelivery.findFirst = async () => ({ id: "row-1" });
  stub.whatsAppDelivery.findMany = async () => [{
    id: "row-1", kind: "daily", recipient: "+919876543210", status: "accepted",
    attempts: 1, errorCode: null, updatedAt: new Date("2026-12-24T03:30:00Z"),
  }];
  const overview = await getWhatsAppOverview();
  assert.equal(overview.schemaReady, true);
  assert.equal(overview.schemaMessage, null);
  assert.equal(overview.logs.length, 1);
  assert.equal(overview.logs[0].recipient, "****3210");
});

import { randomUUID } from "node:crypto";
import type { WhatsAppDelivery } from "@prisma/client";
import { z } from "zod";
import { prisma } from "./db";
import { env } from "./env";
import {
  dailyTemplateParams,
  loadNexeltDailyCounts,
  localMinutes,
  maskRecipient,
  nexeltConfigured,
  sendNexeltTemplate,
} from "./nexelt";
import { getSettings } from "./settings";
import { zonedNow } from "./utils";
import type { DailyReportData } from "./daily-report";

const template = z.string().trim().regex(/^[a-z0-9_]{1,128}$/);
const e164 = z.string().trim().regex(/^\+?[1-9]\d{7,14}$/).transform(n => "+" + n.replace(/^\+/, ""));
export const whatsappSchema = z.object({
  enabled: z.boolean(),
  recipients: z.array(e164).max(20).transform(numbers => [...new Set(numbers)]),
  language: z.string().trim().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/),
  templates: z.object({ daily: template, down: template, recovery: template, ssl: template, test: template }),
}).strict().refine(s => !s.enabled || s.recipients.length > 0, "Add a recipient before enabling WhatsApp");

export type WhatsAppSettings = z.infer<typeof whatsappSchema>;
type Kind = keyof WhatsAppSettings["templates"];
export const whatsappDefaults: WhatsAppSettings = {
  enabled: false, recipients: [], language: "en_US",
  templates: { daily: "website_daily", down: "website_down", recovery: "website_recovery", ssl: "website_ssl", test: "website_test" },
};

export function provider(): "meta" | "nexelt" {
  return env.whatsapp.provider === "nexelt" ? "nexelt" : "meta";
}

/** Older settings stored digits-only numbers; normalise them to +E.164 on read. */
export function normalizeStoredSettings(value: unknown): WhatsAppSettings {
  const raw = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const normalized = Array.isArray(raw.recipients)
    ? { ...raw, recipients: raw.recipients.map(n => typeof n === "string" && /^\d+$/.test(n.trim()) ? "+" + n.trim() : n) }
    : raw;
  return whatsappSchema.parse(normalized);
}

export async function getWhatsAppSettings() {
  const row = await prisma.setting.findUnique({ where: { key: "whatsapp" } });
  return row ? normalizeStoredSettings(row.value) : whatsappDefaults;
}

/** True only when the Prisma client and the deployed MariaDB table are in sync. */
export function isMissingDeliverySchema(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  if (code === "P2021" || code === "P2022") return true;
  const message = error instanceof Error ? error.message : "";
  if (/WhatsAppDelivery|whatsAppDelivery/i.test(message) &&
    /(does not exist|Cannot read properties of undefined|is not a function|Unknown table|Table .* not found|no such table)/i.test(message)) {
    return true;
  }
  // Stale Prisma client (generated before WhatsAppDelivery model) throws a
  // TypeError when the model delegate is missing. The probe in
  // whatsAppSchemaReady() only calls the delivery delegate, so this is safe.
  if (error instanceof TypeError &&
    /(Cannot read properties of undefined|is not a function|undefined)/i.test(message) &&
    /(findFirst|findMany|findUnique|createMany|updateMany|count)/.test(message)) {
    return true;
  }
  return false;
}

export const WHATSAPP_SCHEMA_MESSAGE =
  "WhatsApp delivery table is missing in the database. Apply prisma/migrations/20261224120000_whatsapp_delivery/migration.sql (npx prisma migrate deploy) and redeploy.";

export async function whatsAppSchemaReady(): Promise<{ ready: boolean; message: string | null }> {
  try {
    await prisma.whatsAppDelivery.findFirst({ select: { id: true }, take: 1 });
    return { ready: true, message: null };
  } catch (error) {
    if (isMissingDeliverySchema(error)) return { ready: false, message: WHATSAPP_SCHEMA_MESSAGE };
    throw error;
  }
}

export type WhatsAppOverview = {
  settings: WhatsAppSettings;
  provider: "meta" | "nexelt";
  configured: boolean;
  webhook: boolean;
  schemaReady: boolean;
  schemaMessage: string | null;
  logs: Array<{ id: string; kind: string; recipient: string; status: string; attempts: number; errorCode: string | null; updatedAt: string }>;
};

/** Never throws a generic 500 for a missing delivery table; reports the exact remediation. */
export async function getWhatsAppOverview(): Promise<WhatsAppOverview> {
  const settings = await getWhatsAppSettings();
  const base = {
    settings,
    provider: provider(),
    configured: configured(),
    webhook: provider() === "meta" && webhookConfigured(),
  };
  const check = await whatsAppSchemaReady();
  if (!check.ready) return { ...base, schemaReady: false, schemaMessage: check.message, logs: [] };
  const rows = await prisma.whatsAppDelivery.findMany({
    select: { id: true, kind: true, recipient: true, status: true, attempts: true, errorCode: true, updatedAt: true },
    orderBy: { updatedAt: "desc" }, take: 20,
  });
  return {
    ...base, schemaReady: true, schemaMessage: null,
    logs: rows.map(row => ({ ...row, recipient: maskRecipient(row.recipient), updatedAt: row.updatedAt.toISOString() })),
  };
}

export function configured(): boolean {
  if (provider() === "nexelt") return nexeltConfigured();
  const meta = env.whatsapp.meta;
  return Boolean(meta.accessToken && /^\d+$/.test(meta.phoneNumberId) && /^v\d+\.\d+$/.test(meta.graphVersion));
}

export function webhookConfigured(): boolean {
  const meta = env.whatsapp.meta;
  return Boolean(meta.appSecret && meta.verifyToken);
}

export function reportMinutes(): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(env.whatsapp.reportTime);
  return match ? Number(match[1]) * 60 + Number(match[2]) : 540;
}

function ist() {
  const now = zonedNow("Asia/Kolkata");
  return { hour: now.hour, date: [now.year, now.month, now.day].map(n => String(n).padStart(2, "0")).join("-") };
}

export async function enqueueWhatsApp(
  settings: WhatsAppSettings,
  kind: Kind,
  key: string,
  params: string[],
  recipients: string[] = settings.recipients
) {
  if (!settings.enabled || recipients.length === 0) return;
  const eventKey = `${kind}:${key}`;
  const parameters = params.map(s => s.replace(/\s+/g, " ").trim().slice(0, 300));
  await prisma.whatsAppDelivery.createMany({
    data: recipients.map(recipient => ({ eventKey, recipient, kind, parameters })),
    skipDuplicates: true,
  });
  return eventKey;
}

type DeliveryResult = {
  status: "accepted" | "retry" | "failed";
  errorCode: string | null;
  nextAttempt: Date | null;
  messageId?: string | null;
};

const maxAttempts = 4;
function failure(attempts: number, errorCode: string): DeliveryResult {
  const retry = attempts < maxAttempts;
  return {
    status: retry ? "retry" : "failed",
    nextAttempt: retry ? new Date(Date.now() + 600_000 * 2 ** (attempts - 1)) : null,
    errorCode,
    messageId: null,
  };
}

async function sendMetaTemplate(row: WhatsAppDelivery, settings: WhatsAppSettings): Promise<DeliveryResult> {
  const meta = env.whatsapp.meta;
  const response = await fetch(`https://graph.facebook.com/${meta.graphVersion}/${meta.phoneNumberId}/messages`, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
    headers: { Authorization: `Bearer ${meta.accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp", to: row.recipient.replace(/^\+/, ""), type: "template",
      template: {
        name: settings.templates[row.kind as Kind], language: { code: settings.language },
        components: (row.parameters as string[]).length ? [{
          type: "body", parameters: (row.parameters as string[]).map(text => ({ type: "text", text })),
        }] : [],
      },
    }),
  });
  const body = await response.json().catch(() => null);
  const id = body?.messages?.[0]?.id;
  if (response.ok && typeof id === "string" && id.length > 0 && id.length <= 191) {
    return { status: "accepted", messageId: id, errorCode: null, nextAttempt: null };
  }
  const code = body?.error?.code;
  return failure(row.attempts + 1, Number.isInteger(code) ? `META_${code}` : `HTTP_${response.status}`);
}

async function send(row: WhatsAppDelivery, settings: WhatsAppSettings): Promise<DeliveryResult> {
  if (provider() === "nexelt") {
    const params = Array.isArray(row.parameters) ? row.parameters.map(String) : [];
    if (params.length !== 4) return failure(row.attempts + 1, "NEXELT_PARAMS");
    const result = await sendNexeltTemplate({
      destination: row.recipient,
      campaignName: env.whatsapp.dailyTemplate,
      templateParams: params,
    });
    return result.status === "accepted"
      ? { status: "accepted", messageId: null, errorCode: null, nextAttempt: null }
      : failure(row.attempts + 1, result.errorCode);
  }
  return sendMetaTemplate(row, settings);
}

// A compare-and-set claim prevents two cron calls from sending the same row.
// Recover interrupted sends after five minutes. Never store raw provider errors.
export async function flushWhatsApp(settings: WhatsAppSettings, eventKey?: string) {
  if (!settings.enabled || !(await getSettings()).notificationsEnabled) return 0;
  const now = new Date();
  const where = { eventKey, status: { in: ["pending", "retry", "sending"] }, nextAttempt: { lte: now } };
  const rows = await prisma.whatsAppDelivery.findMany({ where, take: 40, orderBy: { nextAttempt: "asc" } });
  let accepted = 0;
  for (const row of rows) {
    const match = { ...where, id: row.id, attempts: row.attempts };
    if (!settings.recipients.includes(row.recipient) || row.attempts >= maxAttempts ||
        now.getTime() - row.createdAt.getTime() >= 86400000) {
      await prisma.whatsAppDelivery.updateMany({ where: match, data: { status: "cancelled", nextAttempt: null } });
      continue;
    }
    const claimed = await prisma.whatsAppDelivery.updateMany({
      where: match,
      data: { status: "sending", attempts: { increment: 1 }, nextAttempt: new Date(Date.now() + 300000), messageId: null },
    });
    if (!claimed.count) continue;
    const data = configured()
      ? await send(row, settings).catch(() => failure(row.attempts + 1, "NETWORK"))
      : failure(row.attempts + 1, provider() === "nexelt" ? "NEXELT_CONFIG" : "CONFIG");
    await prisma.whatsAppDelivery.updateMany({
      where: { id: row.id, status: "sending", attempts: row.attempts + 1 }, data,
    });
    if (data.status === "accepted") accepted++;
    else console.warn("[whatsapp] delivery attempt failed", {
      provider: provider(), kind: row.kind, eventKey: row.eventKey,
      recipient: maskRecipient(row.recipient), code: data.errorCode,
    });
  }
  return accepted;
}

export async function scheduledWhatsApp(report?: DailyReportData | null) {
  const settings = await getWhatsAppSettings();
  if (!settings.enabled) return "disabled";
  const timeZone = env.whatsapp.timezone;
  const { date, minutes } = localMinutes(timeZone);
  try {
    if (minutes >= reportMinutes() && !(await prisma.whatsAppDelivery.findFirst({ where: { eventKey: "daily:" + date } }))) {
      if (provider() === "nexelt") {
        const counts = await loadNexeltDailyCounts();
        if (counts.unknown > 0) {
          console.warn("[whatsapp] daily report includes sites without confirmed UP/DOWN evidence", {
            date, total: counts.total, up: counts.up, down: counts.down, unknown: counts.unknown,
          });
        }
        await enqueueWhatsApp(settings, "daily", date, dailyTemplateParams(counts));
      } else {
        const data = report ?? await (await import("./daily-report")).buildDailyReportData(undefined, timeZone);
        await enqueueWhatsApp(settings, "daily", date, [
          date, String(data.totalWebsites), String(data.scansCompleted), String(data.byStatus.DOWN ?? 0), String(data.openIssues.total),
        ]);
      }
    }
  } finally {
    await flushWhatsApp(settings);
  }
  if (!configured()) return "failed";
  const unresolved = await prisma.whatsAppDelivery.count({
    where: { eventKey: `daily:${date}`, status: { in: ["pending", "retry", "sending", "failed"] } },
  });
  return unresolved ? "failed" : "checked";
}

/** Explicit, single-recipient test. Uses the same real daily counts in Nexelt mode. */
export async function sendTestWhatsApp(settings: WhatsAppSettings, recipient: string) {
  if (!settings.enabled || !settings.recipients.includes(recipient)) return 0;
  const eventKey = await (provider() === "nexelt"
    ? (async () => {
        const counts = await loadNexeltDailyCounts();
        return enqueueWhatsApp(settings, "daily", "test:" + randomUUID(), dailyTemplateParams(counts), [recipient]);
      })()
    : Promise.resolve(enqueueWhatsApp(settings, "test", randomUUID(), [], [recipient])));
  if (!eventKey) return 0;
  return flushWhatsApp(settings, eventKey);
}

export async function scanWhatsApp(input: {
  website: { id: string; name: string; url: string; sslExpiresAt: Date | null };
  scanId: string; confirmedDown: boolean; previouslyDown: boolean; sslWarningDays: number;
}) {
  // Only the website_daily campaign is configured for Nexelt; incident templates stay Meta-only.
  if (provider() === "nexelt") return;
  const settings = await getWhatsAppSettings();
  if (!settings.enabled) return;
  const { website: site, scanId, confirmedDown, previouslyDown } = input;
  const params = [site.name, site.url];
  const events: string[] = [];
  if (confirmedDown !== previouslyDown) {
    const kind = confirmedDown ? "down" : "recovery";
    // Do not retry an obsolete incident alert after the opposite transition.
    await prisma.whatsAppDelivery.updateMany({
      where: { eventKey: { startsWith: `${confirmedDown ? "recovery" : "down"}:${site.id}:` }, status: { in: ["retry", "pending"] } },
      data: { status: "cancelled", nextAttempt: null },
    });
    events.push((await enqueueWhatsApp(settings, kind, site.id + ":" + scanId, params))!);
  }
  if (site.sslExpiresAt) {
    const days = Math.floor((site.sslExpiresAt.getTime() - Date.now()) / 86400000);
    if (days <= input.sslWarningDays) {
      events.push((await enqueueWhatsApp(settings, "ssl", site.id + ":" + ist().date,
        [...params, site.sslExpiresAt.toISOString().slice(0, 10), String(days)]))!);
    }
  }
  for (const event of events) await flushWhatsApp(settings, event);
}

export async function recordWhatsAppStatus(messageId: string, status: string, error?: number) {
  const row = await prisma.whatsAppDelivery.findUnique({ where: { messageId } });
  if (!row) return;
  const order = ["accepted", "sent", "delivered", "read"];
  if (status === "failed") {
    if (!["accepted", "sent"].includes(row.status)) return;
  } else if (order.indexOf(status) <= order.indexOf(row.status) ||
             (!order.includes(row.status) && !["delivered", "read"].includes(status))) return;
  const data = status === "failed" ? failure(row.attempts, Number.isInteger(error) ? `META_${error}` : "META_FAILED")
    : { status, nextAttempt: null, errorCode: null };
  await prisma.whatsAppDelivery.updateMany({ where: { messageId, status: row.status }, data });
}

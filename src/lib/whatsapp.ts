import type { WhatsAppDelivery } from "@prisma/client";
import { z } from "zod";
import { prisma } from "./db";
import { getSettings } from "./settings";
import { zonedNow } from "./utils";
import type { DailyReportData } from "./daily-report";

const template = z.string().trim().regex(/^[a-z0-9_]{1,128}$/);
export const whatsappSchema = z.object({
  enabled: z.boolean(),
  recipients: z.array(z.string().trim().regex(/^\+?[1-9]\d{7,14}$/).transform(n => n.replace(/^\+/, "")))
    .max(20).transform(numbers => [...new Set(numbers)]),
  language: z.string().trim().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/),
  templates: z.object({ daily: template, down: template, recovery: template, ssl: template, test: template }),
}).strict().refine(s => !s.enabled || s.recipients.length > 0, "Add a recipient before enabling WhatsApp");

export type WhatsAppSettings = z.infer<typeof whatsappSchema>;
type Kind = keyof WhatsAppSettings["templates"];
export const whatsappDefaults: WhatsAppSettings = {
  enabled: false, recipients: [], language: "en_US",
  templates: { daily: "website_daily", down: "website_down", recovery: "website_recovery", ssl: "website_ssl", test: "website_test" },
};

export async function getWhatsAppSettings() {
  const row = await prisma.setting.findUnique({ where: { key: "whatsapp" } });
  return row ? whatsappSchema.parse(row.value) : whatsappDefaults;
}

export function configured() {
  return Boolean(process.env.WHATSAPP_ACCESS_TOKEN?.trim() &&
    /^\d+$/.test(process.env.WHATSAPP_PHONE_NUMBER_ID ?? "") &&
    /^v\d+\.\d+$/.test(process.env.WHATSAPP_GRAPH_VERSION ?? ""));
}

function ist() {
  const now = zonedNow("Asia/Kolkata");
  return { hour: now.hour, date: [now.year, now.month, now.day].map(n => String(n).padStart(2, "0")).join("-") };
}

export async function enqueueWhatsApp(settings: WhatsAppSettings, kind: Kind, key: string, params: string[]) {
  if (!settings.enabled) return;
  const eventKey = `${kind}:${key}`;
  const parameters = params.map(s => s.replace(/\s+/g, " ").trim().slice(0, 300));
  await prisma.whatsAppDelivery.createMany({
    data: settings.recipients.map(recipient => ({ eventKey, recipient, kind, parameters })),
    skipDuplicates: true,
  });
  return eventKey;
}

const maxAttempts = 4;
function failure(attempts: number, errorCode: string) {
  const retry = attempts < maxAttempts;
  return {
    status: retry ? "retry" : "failed",
    nextAttempt: retry ? new Date(Date.now() + 600_000 * 2 ** (attempts - 1)) : null,
    errorCode,
  };
}

async function send(row: WhatsAppDelivery, settings: WhatsAppSettings) {
  const response = await fetch(`https://graph.facebook.com/${process.env.WHATSAPP_GRAPH_VERSION}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
    headers: { Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN!.trim()}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp", to: row.recipient, type: "template",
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
      : failure(row.attempts + 1, "CONFIG");
    await prisma.whatsAppDelivery.updateMany({
      where: { id: row.id, status: "sending", attempts: row.attempts + 1 }, data,
    });
    if (data.status === "accepted") accepted++;
  }
  return accepted;
}

export async function scheduledWhatsApp(report?: DailyReportData | null) {
  const settings = await getWhatsAppSettings();
  if (!settings.enabled) return "disabled";
  const { hour, date } = ist();
  try {
    if (hour >= 9 && !(await prisma.whatsAppDelivery.findFirst({ where: { eventKey: "daily:" + date } }))) {
      const data = report ?? await (await import("./daily-report")).buildDailyReportData(undefined, "Asia/Kolkata");
      await enqueueWhatsApp(settings, "daily", date, [
        date, String(data.totalWebsites), String(data.scansCompleted), String(data.byStatus.DOWN ?? 0), String(data.openIssues.total),
      ]);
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

export async function scanWhatsApp(input: {
  website: { id: string; name: string; url: string; sslExpiresAt: Date | null };
  scanId: string; confirmedDown: boolean; previouslyDown: boolean; sslWarningDays: number;
}) {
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

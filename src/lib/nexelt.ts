import { prisma } from "./db";
import { env } from "./env";

export type MonitoredSite = {
  status: string;
  frequency: string;
  lastScanAt: Date | null;
};

export type NexeltDailyCounts = {
  date: string;
  total: number;
  up: number;
  down: number;
  unknown: number;
};

export type ProviderSendResult =
  | { status: "accepted"; errorCode: null }
  | { status: "retry"; errorCode: string };

// Grace windows for the latest successful scan, keyed by site schedule.
// Sites without a fresh result are counted as unknown, never silently as UP.
const STALE_HOURS: Record<string, number> = {
  DAILY: 36,
  WEEKLY: 9 * 24,
  MONTHLY: 35 * 24,
};

export function localDate(timeZone: string, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export function localMinutes(timeZone: string, now = new Date()): { date: string; minutes: number } {
  let date = now.toISOString().slice(0, 10);
  let minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
    date = `${get("year")}-${get("month")}-${get("day")}`;
    minutes = Number(get("hour")) * 60 + Number(get("minute"));
  } catch {
    // Invalid timezone falls back to UTC rather than skipping the report.
  }
  return { date, minutes };
}

export function isStale(site: MonitoredSite, now = new Date()): boolean {
  if (!site.lastScanAt) return true;
  const maxHours = STALE_HOURS[site.frequency];
  if (maxHours === undefined) return false;
  return now.getTime() - site.lastScanAt.getTime() > maxHours * 3_600_000;
}

export function buildNexeltDailyCounts(
  sites: MonitoredSite[],
  timeZone: string,
  now = new Date()
): NexeltDailyCounts {
  let up = 0;
  let down = 0;
  let unknown = 0;
  for (const site of sites) {
    if (site.status === "DOWN") {
      down++;
    } else if (site.status === "UNKNOWN" || isStale(site, now)) {
      unknown++;
    } else {
      up++;
    }
  }
  return { date: localDate(timeZone, now), total: sites.length, up, down, unknown };
}

/** Exactly four positional strings in the approved website_daily template order. */
export function dailyTemplateParams(counts: NexeltDailyCounts): string[] {
  return [counts.date, String(counts.total), String(counts.up), String(counts.down)];
}

export function maskRecipient(recipient: string): string {
  const digits = recipient.replace(/\D/g, "");
  return digits.length <= 4 ? "****" : "****" + digits.slice(-4);
}

export function nexeltConfigured(): boolean {
  let url: URL;
  try {
    url = new URL(env.whatsapp.nexelt.apiUrl);
  } catch {
    return false;
  }
  return url.protocol === "https:" && Boolean(env.whatsapp.nexelt.apiKey);
}

export async function loadNexeltDailyCounts(): Promise<NexeltDailyCounts> {
  const sites = await prisma.website.findMany({
    where: { authorized: true },
    select: { status: true, frequency: true, lastScanAt: true },
  });
  return buildNexeltDailyCounts(sites, env.whatsapp.timezone);
}

export async function sendNexeltTemplate(input: {
  destination: string;
  campaignName: string;
  templateParams: string[];
}): Promise<ProviderSendResult> {
  if (!nexeltConfigured()) return { status: "retry", errorCode: "NEXELT_CONFIG" };
  let response: Response;
  try {
    response = await fetch(env.whatsapp.nexelt.apiUrl, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        apiKey: env.whatsapp.nexelt.apiKey,
        campaignName: input.campaignName,
        destination: input.destination,
        userName: env.whatsapp.nexelt.userName,
        templateParams: input.templateParams,
      }),
    });
  } catch (error) {
    return {
      status: "retry",
      errorCode: error instanceof Error && error.name === "TimeoutError" ? "NEXELT_TIMEOUT" : "NEXELT_NETWORK",
    };
  }
  if (response.ok) return { status: "accepted", errorCode: null };
  return { status: "retry", errorCode: `NEXELT_HTTP_${response.status}` };
}

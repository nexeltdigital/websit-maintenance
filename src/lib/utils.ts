import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatDate(value?: string | Date | null): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(d);
}

export function formatDateTime(value?: string | Date | null): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(d);
}

export function relativeTime(value?: string | Date | null): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return "—";
  const diff = Date.now() - d.getTime();
  const mins = Math.round(diff / 60000);
  if (Math.abs(mins) < 1) return "just now";
  if (Math.abs(mins) < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (Math.abs(hours) < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (Math.abs(days) < 30) return `${days}d ago`;
  return formatDate(d);
}

export function formatDuration(ms?: number | null): string {
  if (ms === null || ms === undefined) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)} s`;
  return `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`;
}

export const severityOrder = ["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const;

export function severityColor(severity: string): string {
  switch (severity) {
    case "CRITICAL":
      return "bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400";
    case "HIGH":
      return "bg-orange-500/10 text-orange-600 border-orange-500/20 dark:text-orange-400";
    case "MEDIUM":
      return "bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400";
    case "LOW":
      return "bg-sky-500/10 text-sky-600 border-sky-500/20 dark:text-sky-400";
    default:
      return "bg-slate-500/10 text-slate-600 border-slate-500/20";
  }
}

export function statusColor(status: string): string {
  switch (status) {
    case "HEALTHY":
    case "PASS":
    case "COMPLETED":
    case "FIXED":
    case "UP":
      return "bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400";
    case "WARNING":
    case "WARN":
    case "IN_PROGRESS":
    case "PARTIAL":
    case "RUNNING":
      return "bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400";
    case "CRITICAL":
    case "FAIL":
    case "DOWN":
    case "FAILED":
    case "ERROR":
      return "bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400";
    case "SKIP":
    case "IGNORED":
      return "bg-slate-500/10 text-slate-500 border-slate-500/20 dark:text-slate-400";
    case "INFO":
    case "QUEUED":
    case "UNKNOWN":
      return "bg-blue-500/10 text-blue-600 border-blue-500/20 dark:text-blue-400";
    default:
      return "bg-slate-500/10 text-slate-600 border-slate-500/20";
  }
}

export function healthColor(score?: number | null): string {
  if (score === null || score === undefined) return "text-slate-400";
  if (score >= 85) return "text-emerald-500";
  if (score >= 65) return "text-amber-500";
  if (score >= 40) return "text-orange-500";
  return "text-red-500";
}

export function healthRing(score?: number | null): string {
  if (score === null || score === undefined) return "stroke-slate-300 dark:stroke-slate-700";
  if (score >= 85) return "stroke-emerald-500";
  if (score >= 65) return "stroke-amber-500";
  if (score >= 40) return "stroke-orange-500";
  return "stroke-red-500";
}

export function prettyEnum(value: string): string {
  return value
    .toLowerCase()
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export function technologyLabel(value: string): string {
  const map: Record<string, string> = {
    WORDPRESS: "WordPress",
    ELEMENTOR: "Elementor",
    WOOCOMMERCE: "WooCommerce",
    LARAVEL: "Laravel",
    CORE_PHP: "Core PHP",
    STATIC: "Static HTML",
    OTHER: "Other",
  };
  return map[value] ?? prettyEnum(value);
}

export function truncate(value: string, length = 120): string {
  if (value.length <= length) return value;
  return `${value.slice(0, length - 1)}…`;
}

export function csvEscape(value: unknown): string {
  const str = value === null || value === undefined ? "" : String(value);
  if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

export function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string");
  if (typeof value === "string") {
    try { const parsed = JSON.parse(value); if (Array.isArray(parsed)) return parsed.filter((v): v is string => typeof v === "string"); } catch {}
    return value.split(/[,;|]/).map((s) => s.trim()).filter(Boolean);
  }
  return [];
}

export function toCsv(rows: Record<string, unknown>[], columns?: string[]): string {
  if (rows.length === 0) return columns?.join(",") ?? "";
  const headers = columns ?? Object.keys(rows[0]);
  const lines = [headers.map(csvEscape).join(",")];
  for (const row of rows) {
    lines.push(headers.map((h) => csvEscape(row[h])).join(","));
  }
  return lines.join("\r\n");
}

export function normalizeUrlInput(input: string): string {
  let url = input.trim();
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  return url.replace(/\/+$/, "");
}

type ScanScheduleOptions = {
  /** Preferred local time as HH:MM (24h). Empty/invalid = rolling from `from`. */
  time?: string | null;
  /** IANA timezone for `time`, e.g. "Asia/Kolkata". Falls back to UTC. */
  timezone?: string | null;
};

function parseHHMM(value?: string | null): { hour: number; minute: number } | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec((value ?? "").trim());
  if (!match) return null;
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

function safeTimeZone(timeZone?: string | null): string {
  const tz = (timeZone ?? "").trim() || "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date());
    return tz;
  } catch {
    return "UTC";
  }
}

function zonedParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour") % 24, minute: get("minute"), second: get("second") };
}

/** Convert a local time in `timeZone` to a UTC Date. Refines once for DST edges. */
function zonedTimeToUtc(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date {
  let utcMs = Date.UTC(year, month - 1, day, hour, minute, 0);
  for (let i = 0; i < 2; i++) {
    const got = zonedParts(new Date(utcMs), timeZone);
    const gotMs = Date.UTC(got.year, got.month - 1, got.day, got.hour, got.minute, got.second);
    const wantMs = Date.UTC(year, month - 1, day, hour, minute, 0);
    const diff = wantMs - gotMs;
    if (diff === 0) break;
    utcMs += diff;
  }
  return new Date(utcMs);
}

function addCalendarPeriod(year: number, month: number, day: number, frequency: string): { year: number; month: number; day: number } {
  const base = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  switch (frequency) {
    case "DAILY":
      base.setUTCDate(base.getUTCDate() + 1);
      break;
    case "WEEKLY":
      base.setUTCDate(base.getUTCDate() + 7);
      break;
    case "MONTHLY":
      base.setUTCMonth(base.getUTCMonth() + 1);
      break;
  }
  return { year: base.getUTCFullYear(), month: base.getUTCMonth() + 1, day: base.getUTCDate() };
}

/**
 * Compute next scan time. If `opts.time` (HH:MM) is set, schedules at that
 * local time in `opts.timezone` (IANA), advancing by frequency until it is in
 * the future relative to `from`. Without a preferred time, preserves the old
 * rolling behavior (now + 1 day/week/month).
 */
export function nextScanFromFrequency(frequency: string, from = new Date(), opts?: ScanScheduleOptions): Date | null {
  if (!["DAILY", "WEEKLY", "MONTHLY"].includes(frequency)) return null;

  const preferred = parseHHMM(opts?.time);
  if (!preferred) {
    const next = new Date(from);
    switch (frequency) {
      case "DAILY":
        next.setDate(next.getDate() + 1);
        break;
      case "WEEKLY":
        next.setDate(next.getDate() + 7);
        break;
      case "MONTHLY":
        next.setMonth(next.getMonth() + 1);
        break;
    }
    return next;
  }

  const tz = safeTimeZone(opts?.timezone);
  const fromParts = zonedParts(from, tz);
  let candidate = zonedTimeToUtc(fromParts.year, fromParts.month, fromParts.day, preferred.hour, preferred.minute, tz);
  if (candidate.getTime() <= from.getTime()) {
    const nextDay = addCalendarPeriod(fromParts.year, fromParts.month, fromParts.day, frequency);
    candidate = zonedTimeToUtc(nextDay.year, nextDay.month, nextDay.day, preferred.hour, preferred.minute, tz);
  }
  return candidate;
}

export function cnStatusFromScore(score: number): "HEALTHY" | "WARNING" | "CRITICAL" {
  if (score >= 85) return "HEALTHY";
  if (score >= 60) return "WARNING";
  return "CRITICAL";
}

/** Current wall-clock parts in an IANA timezone (falls back to UTC). */
export function zonedNow(timeZone?: string | null): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  return zonedParts(new Date(), safeTimeZone(timeZone));
}


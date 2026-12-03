import crypto from "node:crypto";

export const VITAL_NAMES = ["LCP", "FCP", "CLS", "INP", "TTFB"] as const;
export type VitalName = (typeof VITAL_NAMES)[number];
export type VitalRating = "good" | "needs-improvement" | "poor";

/**
 * Core Web Vitals thresholds published by Google (web.dev/vitals).
 * CLS is unitless; everything else is milliseconds.
 */
export const VITAL_THRESHOLDS: Record<VitalName, { good: number; poor: number; unit: "ms" | "score" }> = {
  LCP: { good: 2500, poor: 4000, unit: "ms" },
  FCP: { good: 1800, poor: 3000, unit: "ms" },
  CLS: { good: 0.1, poor: 0.25, unit: "score" },
  INP: { good: 200, poor: 500, unit: "ms" },
  TTFB: { good: 800, poor: 1800, unit: "ms" },
};

export function newPublicKey(): string {
  return crypto.randomBytes(16).toString("hex");
}

export function isVitalName(value: string): value is VitalName {
  return (VITAL_NAMES as readonly string[]).includes(value);
}

export function vitalRating(name: VitalName, value: number): VitalRating {
  const threshold = VITAL_THRESHOLDS[name];
  if (value <= threshold.good) return "good";
  if (value <= threshold.poor) return "needs-improvement";
  return "poor";
}

/** Nearest-rank percentile (p between 0 and 100). Returns null for an empty list. */
export function percentile(values: number[], p: number): number | null {
  const clean = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (clean.length === 0) return null;
  const rank = Math.ceil((Math.min(100, Math.max(0, p)) / 100) * clean.length) - 1;
  return clean[Math.min(clean.length - 1, Math.max(0, rank))];
}

export type VitalSummary = {
  name: VitalName;
  p75: number | null;
  rating: VitalRating | null;
  samples: number;
  unit: "ms" | "score";
};

export function summarizeVitals(
  metrics: { name: string; value: number }[]
): VitalSummary[] {
  return VITAL_NAMES.map((name) => {
    const values = metrics.filter((m) => m.name === name && Number.isFinite(m.value)).map((m) => m.value);
    const p75 = percentile(values, 75);
    return {
      name,
      p75: p75 === null ? null : Math.round(p75 * 1000) / 1000,
      rating: p75 === null ? null : vitalRating(name, p75),
      samples: values.length,
      unit: VITAL_THRESHOLDS[name].unit,
    };
  });
}

export type NpsCategory = "PROMOTER" | "PASSIVE" | "DETRACTOR";

export function npsCategory(score: number): NpsCategory {
  if (score >= 9) return "PROMOTER";
  if (score >= 7) return "PASSIVE";
  return "DETRACTOR";
}

/** Standard NPS: % promoters (9-10) minus % detractors (0-6), rounded. */
export function computeNps(scores: number[]): number | null {
  if (scores.length === 0) return null;
  const promoters = scores.filter((score) => score >= 9).length;
  const detractors = scores.filter((score) => score <= 6).length;
  return Math.round(((promoters - detractors) / scores.length) * 100);
}

/** Best-effort device class from a user agent string. */
export function deviceFromUserAgent(userAgent: string | null | undefined): "mobile" | "tablet" | "desktop" {
  const ua = (userAgent ?? "").toLowerCase();
  if (/ipad|tablet|kindle|silk/.test(ua)) return "tablet";
  if (/mobi|android|iphone|ipod|windows phone/.test(ua)) return "mobile";
  return "desktop";
}

export function sanitizePath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  // Only parse values that are clearly URLs or absolute paths. Free-form text
  // (for example an old widget sending a page title) is stored as-is.
  if (!text.startsWith("/") && !/^https?:\/\//i.test(text)) return text.slice(0, 500);
  try {
    const url = new URL(text, "https://placeholder.invalid");
    const path = `${url.pathname}${url.search}`.slice(0, 500);
    return path || "/";
  } catch {
    return text.slice(0, 500);
  }
}

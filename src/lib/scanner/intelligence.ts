import type { CheckStatus, Prisma, Severity } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { Finding, ScanContext } from "./types";

export type FindingConfidence = {
  score: number; // 0-100
  reviewStatus: "CONFIRMED" | "NEEDS_REVIEW";
  reasons: string[];
};

const SEVERITY_RANK: Record<Severity, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };

export function severityRank(sev?: Severity | null): number {
  return sev ? SEVERITY_RANK[sev] ?? 0 : 0;
}

export function confidenceForFinding(finding: Finding, ctx: ScanContext): FindingConfidence {
  let score = 85;
  const reasons: string[] = [];

  if (finding.status === "ERROR") {
    score -= 35;
    reasons.push("Check errored; result may be transient.");
  }
  if (finding.status === "WARN") {
    score -= 10;
  }

  const msg = `${finding.message} ${JSON.stringify(finding.details ?? {})}`.toLowerCase();
  if (/timeout|timed out|econn|enotfound|temporar|503|429|cloudflare|captcha|challenge|forbidden|401|403/.test(msg)) {
    score -= 25;
    reasons.push("Possible temporary failure, bot protection, or access restriction.");
  }
  if (finding.key.startsWith("links.broken")) {
    score -= 10;
    reasons.push("External link failures can be transient; verify manually.");
  }
  if (finding.key === "scan.playwright" || finding.key === "performance.lighthouse") {
    score -= 20;
    reasons.push("Tooling limitation; not a confirmed site defect.");
  }
  if (finding.key.includes("ssl") || finding.key.includes("dns") || finding.key.includes("availability.homepage")) {
    score += 10;
    reasons.push("Strong infrastructure signal.");
  }
  if (finding.details && typeof finding.details === "object" && "status" in finding.details) {
    score += 5;
  }

  score = Math.max(0, Math.min(100, score));
  const reviewStatus: "CONFIRMED" | "NEEDS_REVIEW" = score >= 70 ? "CONFIRMED" : "NEEDS_REVIEW";
  if (reviewStatus === "NEEDS_REVIEW" && reasons.length === 0) reasons.push("Low confidence; manual verification recommended.");
  return { score, reviewStatus, reasons };
}

export type ScanComparison = {
  previousScanId: string | null;
  previousScanAt: string | null;
  newIssues: string[];
  resolvedIssues: string[];
  recurringIssues: string[];
  worsenedIssues: { key: string; from: string; to: string }[];
  improvedIssues: { key: string; from: string; to: string }[];
  unexpectedChanges: string[];
  performance: {
    previousScore: number | null;
    currentScore: number | null;
    delta: number | null;
    degraded: boolean;
    improved: boolean;
  };
  securityWarnings: string[];
  summary: string;
};

export function buildScanComparison(args: {
  previous: { id: string; createdAt: Date; finishedAt?: Date | null; performanceScore?: number | null; checks: Array<{ key: string; status: CheckStatus; severity?: Severity | null }> } | null;
  findings: Finding[];
  currentPerformanceScore: number | null;
}): ScanComparison {
  const prev = args.previous;
  const currentActionable = new Map(
    args.findings
      .filter((f) => f.status === "FAIL" || f.status === "WARN")
      .map((f) => [f.key, f])
  );
  const prevActionable = new Map(
    (prev?.checks ?? [])
      .filter((c) => c.status === "FAIL" || c.status === "WARN")
      .map((c) => [c.key, c])
  );

  const newIssues: string[] = [];
  const recurringIssues: string[] = [];
  const worsenedIssues: { key: string; from: string; to: string }[] = [];
  const improvedIssues: { key: string; from: string; to: string }[] = [];

  for (const [key, cur] of currentActionable) {
    const old = prevActionable.get(key);
    if (!old) { newIssues.push(key); continue; }
    recurringIssues.push(key);
    const oldRank = severityRank(old.severity as Severity | null);
    const curRank = severityRank(cur.severity);
    if (curRank > oldRank) worsenedIssues.push({ key, from: String(old.severity ?? "UNKNOWN"), to: String(cur.severity ?? "UNKNOWN") });
    if (curRank < oldRank) improvedIssues.push({ key, from: String(old.severity ?? "UNKNOWN"), to: String(cur.severity ?? "UNKNOWN") });
  }

  const resolvedIssues: string[] = [];
  for (const [key] of prevActionable) { if (!currentActionable.has(key)) resolvedIssues.push(key); }

  const prevPerf = prev?.performanceScore ?? null;
  const delta = prevPerf !== null && args.currentPerformanceScore !== null ? args.currentPerformanceScore - prevPerf : null;
  const degraded = delta !== null && delta <= -10;
  const improved = delta !== null && delta >= 10;

  const securityWarnings = args.findings
    .filter((f) => (f.category === "security" || f.key.startsWith("security.") || f.key.includes("ssl")) && (f.status === "FAIL" || f.status === "WARN"))
    .map((f) => f.key);

  const unexpectedChanges: string[] = [];
  for (const f of args.findings) {
    if (f.key.startsWith("change.") && (f.status === "FAIL" || f.status === "WARN")) unexpectedChanges.push(f.message);
  }

  const parts: string[] = [];
  if (!prev) parts.push("No previous successful scan to compare against.");
  else {
    parts.push(`Compared with scan ${prev.id} from ${(prev.finishedAt ?? prev.createdAt).toISOString()}.`);
    parts.push(`${newIssues.length} new, ${resolvedIssues.length} resolved, ${recurringIssues.length} recurring.`);
    if (worsenedIssues.length) parts.push(`${worsenedIssues.length} worsened.`);
    if (improvedIssues.length) parts.push(`${improvedIssues.length} improved.`);
    if (degraded) parts.push(`Performance degraded (${prevPerf} -> ${args.currentPerformanceScore}).`);
    if (improved) parts.push(`Performance improved (${prevPerf} -> ${args.currentPerformanceScore}).`);
  }

  return {
    previousScanId: prev?.id ?? null,
    previousScanAt: prev ? (prev.finishedAt ?? prev.createdAt).toISOString() : null,
    newIssues, resolvedIssues, recurringIssues, worsenedIssues, improvedIssues, unexpectedChanges,
    performance: { previousScore: prevPerf, currentScore: args.currentPerformanceScore, delta, degraded, improved },
    securityWarnings,
    summary: parts.join(" "),
  };
}

export async function compareWithPreviousScan(args: {
  websiteId: string;
  currentScanId: string;
  findings: Finding[];
  currentPerformanceScore: number | null;
  currentHealthScore: number;
}): Promise<ScanComparison> {
  const prev = await prisma.scan.findFirst({
    where: { websiteId: args.websiteId, id: { not: args.currentScanId }, status: { in: ["COMPLETED", "PARTIAL"] } },
    orderBy: { finishedAt: "desc" },
    include: { checks: true },
  });
  return buildScanComparison({ previous: prev, findings: args.findings, currentPerformanceScore: args.currentPerformanceScore });
}

export async function updateWebsiteBaseline(websiteId: string): Promise<void> {
  const scans = await prisma.scan.findMany({
    where: { websiteId, status: { in: ["COMPLETED", "PARTIAL"] } },
    orderBy: { finishedAt: "desc" },
    take: 10,
    select: {
      healthScore: true,
      performanceScore: true,
      lcpMs: true,
      cls: true,
      ttfbMs: true,
      pageLoadMs: true,
      metrics: true,
      summary: true,
    },
  });
  if (scans.length === 0) return;

  const nums = (arr: Array<number | null | undefined>) => arr.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const avg = (arr: number[]) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
  const min = (arr: number[]) => (arr.length ? Math.min(...arr) : null);
  const max = (arr: number[]) => (arr.length ? Math.max(...arr) : null);

  const pageLoad = nums(scans.map((s) => s.pageLoadMs));
  const perf = nums(scans.map((s) => s.performanceScore));
  const health = nums(scans.map((s) => s.healthScore));
  const lcp = nums(scans.map((s) => s.lcpMs));
  const ttfb = nums(scans.map((s) => s.ttfbMs));

  const baseline = {
    sampleSize: scans.length,
    updatedAt: new Date().toISOString(),
    pageLoadMs: { avg: avg(pageLoad), min: min(pageLoad), max: max(pageLoad) },
    performanceScore: { avg: avg(perf), min: min(perf), max: max(perf) },
    healthScore: { avg: avg(health), min: min(health), max: max(health) },
    lcpMs: { avg: avg(lcp), min: min(lcp), max: max(lcp) },
    ttfbMs: { avg: avg(ttfb), min: min(ttfb), max: max(ttfb) },
  };

  await prisma.website.update({
    where: { id: websiteId },
    data: { baseline: baseline as unknown as Prisma.InputJsonValue, baselineUpdatedAt: new Date() },
  });
}


export function evaluateBaselineDeviation(baseline: any, current: { responseTimeMs?: number | null; performanceScore?: number | null; healthScore?: number | null }) {
  const deviations: string[] = [];
  if (!baseline || typeof baseline !== "object") return { deviations, abnormal: false };
  const check = (label: string, cur: number | null | undefined, base: any, worseWhen: "higher" | "lower", thresholdRatio: number) => {
    if (typeof cur !== "number" || !base || typeof base.avg !== "number") return;
    const avg = base.avg as number;
    if (avg <= 0) return;
    if (worseWhen === "higher" && cur > avg * thresholdRatio) deviations.push(label + " " + cur + " is above baseline avg " + Math.round(avg));
    if (worseWhen === "lower" && cur < avg * thresholdRatio) deviations.push(label + " " + cur + " is below baseline avg " + Math.round(avg));
  };
  check("Response time", current.responseTimeMs, baseline.responseTimeMs ?? baseline.pageLoadMs, "higher", 1.5);
  check("Performance score", current.performanceScore, baseline.performanceScore, "lower", 0.85);
  check("Health score", current.healthScore, baseline.healthScore, "lower", 0.85);
  return { deviations, abnormal: deviations.length > 0 };
}
export function buildDailyPriorityList(issues: Array<{
  id: string;
  title: string;
  severity: Severity;
  status: string;
  confidenceScore: number;
  occurrenceCount: number;
  website: { name: string; clientName: string; status: string };
  category: string;
  lastSeenAt: Date;
}>) {
  const sevWeight: Record<string, number> = { CRITICAL: 100, HIGH: 60, MEDIUM: 25, LOW: 10 };
  return issues
    .filter((i) => i.status === "OPEN" || i.status === "IN_PROGRESS")
    .map((i) => {
      const ageDays = Math.max(0, (Date.now() - new Date(i.lastSeenAt).getTime()) / 86400000);
      const business = i.website.status === "DOWN" ? 50 : 0;
      const recurrence = Math.min(20, i.occurrenceCount * 2);
      const confidence = i.confidenceScore / 5;
      const score = (sevWeight[i.severity] ?? 10) + business + recurrence + confidence + Math.min(15, ageDays);
      return { ...i, priorityScore: Math.round(score) };
    })
    .sort((a, b) => b.priorityScore - a.priorityScore);
}
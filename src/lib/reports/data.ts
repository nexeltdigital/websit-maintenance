import type { Prisma, ReportType } from "@prisma/client";
import { prisma } from "@/lib/db";
import { toCsv } from "@/lib/utils";

export type ReportSnapshot = {
  title: string;
  subtitle: string;
  type: ReportType;
  generatedAt: string;
  periodStart: string | null;
  periodEnd: string | null;
  summary: {
    websites: number;
    healthy: number;
    warning: number;
    critical: number;
    down: number;
    unknown: number;
    openIssues: number;
    criticalIssues: number;
    highIssues: number;
    fixedInPeriod: number;
    averageHealth: number | null;
    averagePerformance: number | null;
  };
  websites: {
    id: string;
    name: string;
    url: string;
    clientName: string;
    technology: string;
    status: string;
    healthScore: number | null;
    openIssues: number;
    criticalIssues: number;
    performanceScore: number | null;
    lastScanAt: string | null;
  }[];
  issues: {
    id: string;
    website: string;
    websiteUrl: string;
    clientName: string;
    title: string;
    severity: string;
    status: string;
    category: string;
    affectedUrl: string | null;
    detectedAt: string;
    fixedAt: string | null;
    aiRecommendation: string | null;
    resolutionNotes: string | null;
  }[];
  fixedIssues: {
    website: string;
    title: string;
    severity: string;
    fixedAt: string | null;
    resolutionNotes: string | null;
  }[];
};

export type BuildReportInput = {
  type: ReportType;
  websiteId?: string;
  clientName?: string;
  periodStart?: Date;
  periodEnd?: Date;
};

export async function buildReportSnapshot(input: BuildReportInput): Promise<ReportSnapshot> {
  const now = new Date();
  let periodStart = input.periodStart ?? null;
  let periodEnd = input.periodEnd ?? now;

  if (!periodStart) {
    if (input.type === "DAILY") periodStart = new Date(now.getTime() - 86_400_000);
    else if (input.type === "WEEKLY") periodStart = new Date(now.getTime() - 7 * 86_400_000);
    else periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
  }

  const websiteWhere =
    input.type === "WEBSITE" && input.websiteId
      ? { id: input.websiteId }
      : input.type === "CLIENT" && input.clientName
        ? { clientName: input.clientName }
        : {};

  const websites = await prisma.website.findMany({
    where: websiteWhere,
    include: {
      issues: { where: { status: { in: ["OPEN", "IN_PROGRESS"] } }, select: { severity: true } },
      scans: {
        where: { status: { in: ["COMPLETED", "PARTIAL"] } },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { performanceScore: true, healthScore: true },
      },
    },
    orderBy: { name: "asc" },
  });

  if (input.type === "WEBSITE" && websites.length === 0) {
    throw new Error("Website not found for report");
  }
  if (input.type === "CLIENT" && websites.length === 0) {
    throw new Error("No websites found for this client");
  }

  const websiteIds = websites.map((w) => w.id);

  const issueWhere: Prisma.IssueWhereInput = {
    websiteId: { in: websiteIds },
    OR: [{ detectedAt: { gte: periodStart } }, { status: { in: ["OPEN", "IN_PROGRESS"] } }],
  };

  const [issues, fixedIssues] = await Promise.all([
    prisma.issue.findMany({
      where: issueWhere,
      include: { website: { select: { name: true, url: true, clientName: true } } },
      orderBy: [{ severity: "asc" }, { detectedAt: "desc" }],
      take: 1500,
    }),
    prisma.issue.findMany({
      where: {
        websiteId: { in: websiteIds },
        status: "FIXED",
        fixedAt: { gte: periodStart },
      },
      include: { website: { select: { name: true } } },
      orderBy: { fixedAt: "desc" },
      take: 500,
    }),
  ]);

  const openIssues = issues.filter((i) => i.status === "OPEN" || i.status === "IN_PROGRESS");
  const avgHealth =
    websites.filter((w) => w.healthScore !== null).length > 0
      ? Math.round(
          websites.reduce((sum, w) => sum + (w.healthScore ?? 0), 0) /
            websites.filter((w) => w.healthScore !== null).length
        )
      : null;
  const perfScores = websites.map((w) => w.scans[0]?.performanceScore).filter((s): s is number => typeof s === "number");
  const avgPerformance = perfScores.length > 0 ? Math.round(perfScores.reduce((a, b) => a + b, 0) / perfScores.length) : null;

  const typeLabel: Record<ReportType, string> = {
    PORTFOLIO: "Complete Portfolio Report",
    CLIENT: "Client Maintenance Report",
    WEBSITE: "Website Maintenance Report",
    DAILY: "Daily Maintenance Summary",
    WEEKLY: "Weekly Maintenance Report",
  };

  const title =
    input.type === "CLIENT" && input.clientName
      ? `${typeLabel.CLIENT} — ${input.clientName}`
      : input.type === "WEBSITE" && websites[0]
        ? `${typeLabel.WEBSITE} — ${websites[0].name}`
        : typeLabel[input.type];

  return {
    title,
    subtitle:
      input.type === "PORTFOLIO"
        ? `${websites.length} websites across all clients`
        : input.type === "CLIENT"
          ? `${websites.length} website(s) for ${input.clientName}`
          : input.type === "WEBSITE"
            ? websites[0]?.url ?? ""
            : `${periodStart.toISOString().slice(0, 10)} → ${periodEnd.toISOString().slice(0, 10)}`,
    type: input.type,
    generatedAt: now.toISOString(),
    periodStart: periodStart.toISOString(),
    periodEnd: periodEnd.toISOString(),
    summary: {
      websites: websites.length,
      healthy: websites.filter((w) => w.status === "HEALTHY").length,
      warning: websites.filter((w) => w.status === "WARNING").length,
      critical: websites.filter((w) => w.status === "CRITICAL").length,
      down: websites.filter((w) => w.status === "DOWN").length,
      unknown: websites.filter((w) => w.status === "UNKNOWN").length,
      openIssues: openIssues.length,
      criticalIssues: openIssues.filter((i) => i.severity === "CRITICAL").length,
      highIssues: openIssues.filter((i) => i.severity === "HIGH").length,
      fixedInPeriod: fixedIssues.length,
      averageHealth: avgHealth,
      averagePerformance: avgPerformance,
    },
    websites: websites.map((w) => ({
      id: w.id,
      name: w.name,
      url: w.url,
      clientName: w.clientName,
      technology: w.technology,
      status: w.status,
      healthScore: w.healthScore,
      openIssues: w.issues.length,
      criticalIssues: w.issues.filter((i) => i.severity === "CRITICAL").length,
      performanceScore: w.scans[0]?.performanceScore ?? null,
      lastScanAt: w.lastScanAt?.toISOString() ?? null,
    })),
    issues: issues.map((i) => ({
      id: i.id,
      website: i.website.name,
      websiteUrl: i.website.url,
      clientName: i.website.clientName,
      title: i.title,
      severity: i.severity,
      status: i.status,
      category: i.category,
      affectedUrl: i.affectedUrl,
      detectedAt: i.detectedAt.toISOString(),
      fixedAt: i.fixedAt?.toISOString() ?? null,
      aiRecommendation: i.aiRecommendation,
      resolutionNotes: i.resolutionNotes,
    })),
    fixedIssues: fixedIssues.map((i) => ({
      website: i.website.name,
      title: i.title,
      severity: i.severity,
      fixedAt: i.fixedAt?.toISOString() ?? null,
      resolutionNotes: i.resolutionNotes,
    })),
  };
}

export function snapshotToCsv(snapshot: ReportSnapshot): string {
  const rows = snapshot.issues.map((issue) => ({
    Website: issue.website,
    "Website URL": issue.websiteUrl,
    Client: issue.clientName,
    "Issue title": issue.title,
    Severity: issue.severity,
    Status: issue.status,
    Category: issue.category,
    "Affected URL": issue.affectedUrl ?? "",
    Detected: issue.detectedAt,
    "AI recommendation": issue.aiRecommendation ?? "",
    "Resolution notes": issue.resolutionNotes ?? "",
  }));

  if (rows.length === 0) {
    rows.push({
      Website: "",
      "Website URL": "",
      Client: "",
      "Issue title": `No issues in this period. ${snapshot.summary.websites} websites, average health ${snapshot.summary.averageHealth ?? "n/a"}.`,
      Severity: "",
      Status: "",
      Category: "",
      "Affected URL": "",
      Detected: "",
      "AI recommendation": "",
      "Resolution notes": "",
    });
  }
  return toCsv(rows);
}

export async function createReportRecord(input: {
  type: ReportType;
  format: "PDF" | "CSV";
  title: string;
  snapshot: ReportSnapshot;
  websiteId?: string | null;
  clientName?: string | null;
  periodStart?: Date | null;
  periodEnd?: Date | null;
  createdById?: string | null;
  filePath?: string | null;
  fileSize?: number | null;
  id?: string;
}) {
  const { prisma } = await import("@/lib/db");
  return prisma.report.create({
    data: {
      id: input.id,
      type: input.type,
      format: input.format,
      title: input.title,
      websiteId: input.websiteId ?? null,
      clientName: input.clientName ?? null,
      periodStart: input.periodStart ?? null,
      periodEnd: input.periodEnd ?? null,
      createdById: input.createdById ?? null,
      filePath: input.filePath ?? null,
      fileSize: input.fileSize ?? null,
      data: {
        summary: input.snapshot.summary,
        websites: input.snapshot.websites.length,
        issues: input.snapshot.issues.length,
        fixedIssues: input.snapshot.fixedIssues.length,
      },
    },
  });
}

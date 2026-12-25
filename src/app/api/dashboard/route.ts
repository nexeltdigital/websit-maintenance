import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api";
import { getQueueStats } from "@/lib/queue";
import { getAiConfigSummary } from "@/lib/ai";
import { getSettings } from "@/lib/settings";
import { computeNps } from "@/lib/client-signals";

function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export async function GET() {
  try {
    await requireUser();
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const trendStart = new Date(now.getTime() - 29 * 86_400_000);
    // Canonical monitored scope: authorized websites only. Dashboard and WhatsApp
    // must use the same scope so totals match.
    const siteWhere = { authorized: true } as const;
    const issueSite = { website: siteWhere } as const;

    const [
      totalWebsites,
      statusGroups,
      technologyGroups,
      scanStatusGroups,
      openIssues,
      severityGroups,
      fixedThisMonth,
      lastScan,
      scoreAgg,
      scansForTrend,
      fixedForTrend,
      recentIssues,
      recentScans,
      topProblemSites,
      queue,
      settings,
      aiConfig,
      unreadNotifications,
      latestScanWithAi,
      needsReview,
      recurringIssues,
      fixedForMttr,
      clientRumSamples,
      clientFeedbackScores,
      openBugReports,
      recentClientFeedback,
    ] = await Promise.all([
      prisma.website.count({ where: siteWhere }),
      prisma.website.groupBy({ by: ["status"], where: siteWhere, _count: { _all: true } }),
      prisma.website.groupBy({ by: ["technology"], where: siteWhere, _count: { _all: true } }),
      prisma.website.groupBy({ by: ["lastScanStatus"], where: siteWhere, _count: { _all: true } }),
      prisma.issue.count({ where: { status: { in: ["OPEN", "IN_PROGRESS"] }, ...issueSite } }),
      prisma.issue.groupBy({
        by: ["severity"],
        where: { status: { in: ["OPEN", "IN_PROGRESS"] }, ...issueSite },
        _count: { _all: true },
      }),
      prisma.issue.count({ where: { status: "FIXED", fixedAt: { gte: monthStart }, ...issueSite } }),
      prisma.website.aggregate({ where: siteWhere, _max: { lastScanAt: true } }),
      prisma.website.aggregate({ _avg: { healthScore: true }, where: { ...siteWhere, healthScore: { not: null } } }),
      prisma.scan.findMany({
        where: { createdAt: { gte: trendStart }, status: { in: ["COMPLETED", "PARTIAL"] }, ...issueSite },
        select: { createdAt: true, performanceScore: true, healthScore: true, status: true },
        orderBy: { createdAt: "asc" },
      }),
      prisma.issue.findMany({
        where: { status: "FIXED", fixedAt: { gte: trendStart }, ...issueSite },
        select: { fixedAt: true },
      }),
      prisma.issue.findMany({
        where: { status: { in: ["OPEN", "IN_PROGRESS"] }, ...issueSite },
        include: { website: { select: { id: true, name: true, url: true, clientName: true } } },
        orderBy: [{ lastSeenAt: "desc" }],
        take: 8,
      }),
      prisma.scan.findMany({
        where: issueSite,
        include: { website: { select: { id: true, name: true, clientName: true } } },
        orderBy: { createdAt: "desc" },
        take: 8,
      }),
      prisma.website.findMany({
        where: { ...siteWhere, healthScore: { not: null } },
        orderBy: { healthScore: "asc" },
        take: 6,
        select: {
          id: true,
          name: true,
          url: true,
          clientName: true,
          healthScore: true,
          status: true,
          technology: true,
          _count: { select: { issues: { where: { status: { in: ["OPEN", "IN_PROGRESS"] } } } } },
        },
      }),
      getQueueStats(),
      getSettings(),
      Promise.resolve(getAiConfigSummary()),
      prisma.notification.count({ where: { read: false } }),
      prisma.scan.findFirst({
        where: { status: { in: ["COMPLETED", "PARTIAL"] }, ...issueSite },
        orderBy: { createdAt: "desc" },
        select: { summary: true, createdAt: true, websiteId: true },
      }),
      prisma.issue.count({ where: { reviewStatus: "NEEDS_REVIEW", status: { in: ["OPEN", "IN_PROGRESS"] }, ...issueSite } }),
      prisma.issue.count({ where: { status: { in: ["OPEN", "IN_PROGRESS"] }, occurrenceCount: { gte: 3 }, ...issueSite } }),
      prisma.issue.findMany({ where: { status: "FIXED", fixedAt: { not: null }, ...issueSite }, select: { detectedAt: true, fixedAt: true }, take: 500, orderBy: { fixedAt: "desc" } }),
      prisma.rumMetric.count({ where: { createdAt: { gte: trendStart }, ...issueSite } }),
      prisma.feedbackResponse.findMany({
        where: { createdAt: { gte: trendStart }, ...issueSite },
        select: { score: true },
        take: 2000,
        orderBy: { createdAt: "desc" },
      }),
      prisma.bugReport.count({ where: { status: "OPEN", ...issueSite } }),
      prisma.feedbackResponse.findMany({
        where: issueSite,
        orderBy: { createdAt: "desc" },
        take: 5,
        select: {
          id: true,
          score: true,
          comment: true,
          createdAt: true,
          website: { select: { id: true, name: true } },
        },
      }),
    ]);

    const statusCounts = Object.fromEntries(statusGroups.map((g) => [g.status, g._count._all]));
    const severityCounts = Object.fromEntries(severityGroups.map((g) => [g.severity, g._count._all]));

    const trendMap = new Map<string, { performance: number[]; health: number[]; scans: number; fixed: number }>();
    for (let i = 0; i < 30; i++) {
      const d = new Date(trendStart.getTime() + i * 86_400_000);
      trendMap.set(dayKey(d), { performance: [], health: [], scans: 0, fixed: 0 });
    }
    for (const scan of scansForTrend) {
      const key = dayKey(scan.createdAt);
      const entry = trendMap.get(key);
      if (!entry) continue;
      entry.scans += 1;
      if (scan.performanceScore !== null) entry.performance.push(scan.performanceScore);
      if (scan.healthScore !== null) entry.health.push(scan.healthScore);
    }
    for (const issue of fixedForTrend) {
      if (!issue.fixedAt) continue;
      const entry = trendMap.get(dayKey(issue.fixedAt));
      if (entry) entry.fixed += 1;
    }
    const trends = Array.from(trendMap.entries()).map(([date, entry]) => ({
      date,
      performance: entry.performance.length
        ? Math.round(entry.performance.reduce((a, b) => a + b, 0) / entry.performance.length)
        : null,
      health: entry.health.length ? Math.round(entry.health.reduce((a, b) => a + b, 0) / entry.health.length) : null,
      scans: entry.scans,
      fixed: entry.fixed,
    }));

    const aiSummary = (latestScanWithAi?.summary as { ai?: { summary?: string; mode?: string } } | null)?.ai;

    const websitesNeedingAttention =
      (statusCounts.CRITICAL ?? 0) + (statusCounts.WARNING ?? 0) + (statusCounts.DOWN ?? 0);
    const mttrSamples = fixedForMttr
      .filter((i) => i.fixedAt)
      .map((i) => (i.fixedAt!.getTime() - i.detectedAt.getTime()) / 86400000)
      .filter((d) => d >= 0 && d < 365);
    const avgMttrDays = mttrSamples.length ? Math.round((mttrSamples.reduce((a, b) => a + b, 0) / mttrSamples.length) * 10) / 10 : null;

    return ok({
      generatedAt: now.toISOString(),
      stats: {
        totalWebsites,
        healthy: statusCounts.HEALTHY ?? 0,
        warnings: statusCounts.WARNING ?? 0,
        critical: statusCounts.CRITICAL ?? 0,
        down: statusCounts.DOWN ?? 0,
        unknown: statusCounts.UNKNOWN ?? 0,
        openIssues,
        fixedThisMonth,
        averageHealth: scoreAgg._avg.healthScore ? Math.round(scoreAgg._avg.healthScore) : null,
        lastScanAt: lastScan._max.lastScanAt,
        websitesNeedingAttention,
        unreadNotifications,
        needsReview,
        recurringIssues,
        avgMttrDays,
        clientRumSamples,
        nps: computeNps(clientFeedbackScores.map((response) => response.score)),
        feedbackResponses: clientFeedbackScores.length,
        openBugReports,
      },
      healthDistribution: statusGroups.map((g) => ({ name: g.status, value: g._count._all })),
      technologyDistribution: technologyGroups.map((g) => ({ name: g.technology, value: g._count._all })),
      scanStatusDistribution: scanStatusGroups
        .filter((g) => g.lastScanStatus)
        .map((g) => ({ name: g.lastScanStatus, value: g._count._all })),
      issuesBySeverity: ["CRITICAL", "HIGH", "MEDIUM", "LOW"].map((severity) => ({
        severity,
        count: severityCounts[severity] ?? 0,
      })),
      trends,
      recentIssues,
      recentScans,
      topProblemSites,
      recentClientFeedback,
      queue,
      aiBrief: aiSummary
        ? { ...aiSummary, source: "latest scan", scanDate: latestScanWithAi?.createdAt, websiteId: latestScanWithAi?.websiteId }
        : null,
      aiConfig,
      settings: {
        notificationsEnabled: settings.notificationsEnabled,
        notificationChannels: settings.notificationChannels,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

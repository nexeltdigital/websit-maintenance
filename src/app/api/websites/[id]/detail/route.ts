import { prisma } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api";
import { computeNps, newPublicKey, summarizeVitals } from "@/lib/client-signals";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    await requireUser();
    const { id } = await params;
    let website = await prisma.website.findUnique({
      where: { id },
      include: { assignedDeveloper: { select: { id: true, name: true, email: true } } },
    });
    if (!website) throw new HttpError(404, "Website not found", "not_found");

    if (!website.publicKey) {
      website = await prisma.website.update({
        where: { id },
        data: { publicKey: newPublicKey() },
        include: { assignedDeveloper: { select: { id: true, name: true, email: true } } },
      });
    }

    const dateLimit = new Date(Date.now() - 29 * 86_400_000);
    const [latestScan, scans, issues, trend, issueHistory, rumMetrics, feedbackResponses, bugReports, openBugReports] = await Promise.all([
      prisma.scan.findFirst({
        where: { websiteId: id },
        orderBy: { createdAt: "desc" },
        include: { checks: { orderBy: { category: "asc" } } },
      }),
      prisma.scan.findMany({
        where: { websiteId: id },
        orderBy: { createdAt: "desc" },
        take: 15,
        select: {
          id: true,
          status: true,
          trigger: true,
          createdAt: true,
          finishedAt: true,
          durationMs: true,
          healthScore: true,
          performanceScore: true,
          accessibilityScore: true,
          seoScore: true,
          bestPracticesScore: true,
          lcpMs: true,
          cls: true,
          error: true,
          screenshotPath: true,
          currentStep: true,
          progress: true,
        },
      }),
      prisma.issue.findMany({
        where: { websiteId: id, status: { in: ["OPEN", "IN_PROGRESS"] } },
        orderBy: [{ severity: "asc" }, { lastSeenAt: "desc" }],
        include: { assignedDeveloper: { select: { id: true, name: true } } },
      }),
      prisma.scan.findMany({
        where: { websiteId: id, createdAt: { gte: dateLimit }, status: { in: ["COMPLETED", "PARTIAL"] } },
        orderBy: { createdAt: "asc" },
        select: {
          createdAt: true,
          performanceScore: true,
          accessibilityScore: true,
          seoScore: true,
          bestPracticesScore: true,
          healthScore: true,
          lcpMs: true,
          cls: true,
        },
      }),
      prisma.issue.findMany({
        where: { websiteId: id, status: "FIXED" },
        orderBy: { fixedAt: "desc" },
        take: 10,
        select: { id: true, title: true, severity: true, fixedAt: true, category: true, resolutionNotes: true },
      }),
      prisma.rumMetric.findMany({
        where: { websiteId: id, createdAt: { gte: dateLimit } },
        orderBy: { createdAt: "desc" },
        take: 5000,
        select: { name: true, value: true, path: true, device: true, createdAt: true },
      }),
      prisma.feedbackResponse.findMany({
        where: { websiteId: id, createdAt: { gte: dateLimit } },
        orderBy: { createdAt: "desc" },
        take: 500,
        select: { id: true, score: true, comment: true, pageUrl: true, email: true, createdAt: true },
      }),
      prisma.bugReport.findMany({
        where: { websiteId: id },
        orderBy: { createdAt: "desc" },
        take: 20,
        select: { id: true, description: true, pageUrl: true, name: true, email: true, status: true, createdAt: true },
      }),
      prisma.bugReport.count({ where: { websiteId: id, status: "OPEN" } }),
    ]);

    const counts = await prisma.issue.groupBy({
      by: ["severity"],
      where: { websiteId: id, status: { in: ["OPEN", "IN_PROGRESS"] } },
      _count: { _all: true },
    });

    const origin = new URL(request.url).origin;
    const monitorUrl = `${origin}/monitor.js?key=${website.publicKey}&widget=1`;
    const embedSnippet = `<script defer src="${monitorUrl}"></script>`;
    const scores = feedbackResponses.map((response) => response.score);

    return ok({
      website: {
        ...website,
        integrationSecretEnc: undefined,
        hasIntegrationSecret: Boolean(website.integrationSecretEnc),
      },
      latestScan,
      scans,
      issues,
      issueHistory,
      trend,
      issueCounts: Object.fromEntries(counts.map((c) => [c.severity, c._count._all])),
      clientSignals: {
        publicKey: website.publicKey,
        monitorUrl,
        embedSnippet,
        windowDays: 30,
        rum: {
          summary: summarizeVitals(rumMetrics),
          samples: rumMetrics.length,
        },
        feedback: {
          total: feedbackResponses.length,
          nps: computeNps(scores),
          promoters: scores.filter((score) => score >= 9).length,
          passives: scores.filter((score) => score >= 7 && score <= 8).length,
          detractors: scores.filter((score) => score <= 6).length,
          recent: feedbackResponses.slice(0, 10),
        },
        bugs: {
          open: openBugReports,
          recent: bugReports,
        },
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

import { prisma } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handleApiError, ok, readJson } from "@/lib/api";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  try {
    await requireUser();
    const { id } = await params;
    const website = await prisma.website.findUnique({
      where: { id },
      include: { assignedDeveloper: { select: { id: true, name: true, email: true } } },
    });
    if (!website) throw new HttpError(404, "Website not found", "not_found");

    const dateLimit = new Date(Date.now() - 29 * 86_400_000);
    const [latestScan, scans, issues, trend, issueHistory] = await Promise.all([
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
    ]);

    const counts = await prisma.issue.groupBy({
      by: ["severity"],
      where: { websiteId: id, status: { in: ["OPEN", "IN_PROGRESS"] } },
      _count: { _all: true },
    });

    return ok({
      website: { ...website, integrationSecretEnc: undefined, hasIntegrationSecret: Boolean(website.integrationSecretEnc) },
      latestScan,
      scans,
      issues,
      issueHistory,
      trend,
      issueCounts: Object.fromEntries(counts.map((c) => [c.severity, c._count._all])),
    });
  } catch (error) {
    return handleApiError(error);
  }
}

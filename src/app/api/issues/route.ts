import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { handleApiError, ok, getPagination } from "@/lib/api";

export async function GET(request: Request) {
  try {
    await requireUser();
    const url = new URL(request.url);
    const { page, limit, skip } = getPagination(url, 20);
    const websiteId = url.searchParams.get("websiteId");
    const status = url.searchParams.get("status");
    const severity = url.searchParams.get("severity");
    const category = url.searchParams.get("category");
    const assigned = url.searchParams.get("assignedDeveloperId");
    const reviewStatus = url.searchParams.get("reviewStatus");
    const search = url.searchParams.get("search")?.trim();
    const scanId = url.searchParams.get("scanId");

    const where: Prisma.IssueWhereInput = {};
    if (websiteId) where.websiteId = websiteId;
    if (scanId) where.scanId = scanId;
    if (status && status !== "ALL") {
      if (status === "ACTIVE") where.status = { in: ["OPEN", "IN_PROGRESS"] };
      else where.status = status as never;
    }
    if (severity && severity !== "ALL") where.severity = severity as never;
    if (category && category !== "ALL") where.category = category;
    if (assigned) where.assignedDeveloperId = assigned === "unassigned" ? null : assigned;
    if (reviewStatus && reviewStatus !== "ALL") where.reviewStatus = reviewStatus as never;
    if (search) {
      where.OR = [
        { title: { contains: search, mode: "insensitive" } },
        { description: { contains: search, mode: "insensitive" } },
        { affectedUrl: { contains: search, mode: "insensitive" } },
        { website: { name: { contains: search, mode: "insensitive" } } },
        { website: { clientName: { contains: search, mode: "insensitive" } } },
      ];
    }

    const [issues, total, severityGroups, statusGroups, reviewGroups, categories, developers] = await Promise.all([
      prisma.issue.findMany({
        where,
        include: {
          website: { select: { id: true, name: true, url: true, clientName: true, technology: true } },
          assignedDeveloper: { select: { id: true, name: true, email: true } },
          _count: { select: { comments: true } },
        },
        orderBy: [{ severity: "asc" }, { lastSeenAt: "desc" }],
        skip,
        take: limit,
      }),
      prisma.issue.count({ where }),
      prisma.issue.groupBy({
        by: ["severity"],
        where: { status: { in: ["OPEN", "IN_PROGRESS"] } },
        _count: { _all: true },
      }),
      prisma.issue.groupBy({ by: ["status"], _count: { _all: true } }),
      prisma.issue.groupBy({ by: ["reviewStatus"], _count: { _all: true } }),
      prisma.issue.groupBy({ by: ["category"], _count: { _all: true }, orderBy: { category: "asc" } }),
      prisma.user.findMany({ where: { active: true }, select: { id: true, name: true, email: true }, orderBy: { name: "asc" } }),
    ]);

    return ok({
      issues,
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
      facets: {
        severity: severityGroups.map((s) => ({ severity: s.severity, count: s._count._all })),
        status: statusGroups.map((s) => ({ status: s.status, count: s._count._all })),
        reviewStatus: reviewGroups.map((s) => ({ reviewStatus: s.reviewStatus, count: s._count._all })),
        categories: categories.map((c) => ({ category: c.category, count: c._count._all })),
        developers,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

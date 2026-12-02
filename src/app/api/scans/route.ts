import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { handleApiError, ok, getPagination } from "@/lib/api";

export async function GET(request: Request) {
  try {
    await requireUser();
    const url = new URL(request.url);
    const { page, limit, skip } = getPagination(url, 25);
    const websiteId = url.searchParams.get("websiteId");
    const status = url.searchParams.get("status");
    const search = url.searchParams.get("search")?.trim();

    const where = {
      ...(websiteId ? { websiteId } : {}),
      ...(status && status !== "ALL" ? { status: status as never } : {}),
      ...(search
        ? {
            OR: [
              { website: { name: { contains: search, mode: "insensitive" as const } } },
              { website: { url: { contains: search, mode: "insensitive" as const } } },
              { website: { clientName: { contains: search, mode: "insensitive" as const } } },
              { id: { contains: search, mode: "insensitive" as const } },
            ],
          }
        : {}),
    };

    const [scans, total] = await Promise.all([
      prisma.scan.findMany({
        where,
        include: {
          website: { select: { id: true, name: true, url: true, clientName: true } },
          triggeredBy: { select: { id: true, name: true } },
          _count: { select: { checks: true, issues: true } },
        },
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.scan.count({ where }),
    ]);

    return ok({ scans, total, page, limit, pages: Math.ceil(total / limit) });
  } catch (error) {
    return handleApiError(error);
  }
}

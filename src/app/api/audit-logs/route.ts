import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { handleApiError, ok, getPagination } from "@/lib/api";

export async function GET(request: Request) {
  try {
    await requireUser("ADMIN");
    const url = new URL(request.url);
    const { page, limit, skip } = getPagination(url, 50);
    const search = url.searchParams.get("search")?.trim();
    const action = url.searchParams.get("action");

    const where = {
      ...(action ? { action: { contains: action } } : {}),
      ...(search
        ? {
            OR: [
              { entity: { contains: search, mode: "insensitive" as const } },
              { action: { contains: search, mode: "insensitive" as const } },
              { user: { email: { contains: search, mode: "insensitive" as const } } },
            ],
          }
        : {}),
    };

    const [logs, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        include: { user: { select: { id: true, name: true, email: true } } },
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.auditLog.count({ where }),
    ]);

    return ok({ logs, total, page, limit, pages: Math.ceil(total / limit) });
  } catch (error) {
    return handleApiError(error);
  }
}

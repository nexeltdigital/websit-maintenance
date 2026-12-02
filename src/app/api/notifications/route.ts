import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { handleApiError, ok } from "@/lib/api";

export async function GET(request: Request) {
  try {
    await requireUser();
    const url = new URL(request.url);
    const unreadOnly = url.searchParams.get("unread") === "true";
    const limit = Math.min(100, Number.parseInt(url.searchParams.get("limit") ?? "30", 10) || 30);

    const [notifications, unread] = await Promise.all([
      prisma.notification.findMany({
        where: unreadOnly ? { read: false } : {},
        include: { website: { select: { id: true, name: true } } },
        orderBy: { createdAt: "desc" },
        take: limit,
      }),
      prisma.notification.count({ where: { read: false } }),
    ]);
    return ok({ notifications, unread });
  } catch (error) {
    return handleApiError(error);
  }
}

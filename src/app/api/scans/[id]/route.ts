import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { handleApiError, ok, fail } from "@/lib/api";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  try {
    await requireUser();
    const { id } = await params;
    const scan = await prisma.scan.findUnique({
      where: { id },
      include: {
        website: { select: { id: true, name: true, url: true, clientName: true, technology: true } },
        triggeredBy: { select: { id: true, name: true } },
        checks: { orderBy: [{ category: "asc" }, { key: "asc" }] },
        issues: {
          include: { assignedDeveloper: { select: { id: true, name: true } } },
          orderBy: [{ severity: "asc" }, { lastSeenAt: "desc" }],
        },
      },
    });
    if (!scan) return fail("Scan not found", 404, "not_found");
    return ok({ scan });
  } catch (error) {
    return handleApiError(error);
  }
}

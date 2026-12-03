import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handleApiError, ok, readJson, clientIp } from "@/lib/api";
import { audit } from "@/lib/audit";

type Params = { params: Promise<{ id: string }> };

const updateSchema = z.object({
  status: z.enum(["OPEN", "INVESTIGATING", "RESOLVED", "DISMISSED"]),
});

/** Internal triage for reports submitted through the client widget. */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const user = await requireUser("DEVELOPER");
    const { id } = await params;
    const body = await readJson(request);
    const data = updateSchema.parse(body);

    const existing = await prisma.bugReport.findUnique({
      where: { id },
      select: { id: true, status: true, websiteId: true },
    });
    if (!existing) throw new HttpError(404, "Bug report not found", "not_found");

    const report = await prisma.bugReport.update({
      where: { id },
      data: { status: data.status },
      select: { id: true, status: true, websiteId: true, updatedAt: true },
    });

    await audit({
      userId: user.id,
      action: "bug_report.updated",
      entity: "BugReport",
      entityId: id,
      meta: { from: existing.status, to: data.status, websiteId: existing.websiteId },
      ip: clientIp(request),
      userAgent: request.headers.get("user-agent"),
    });

    return ok({ report });
  } catch (error) {
    return handleApiError(error);
  }
}

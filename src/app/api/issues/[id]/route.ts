import { prisma } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handleApiError, ok, readJson, clientIp } from "@/lib/api";
import { issueUpdateSchema } from "@/lib/validation";
import { audit } from "@/lib/audit";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  try {
    await requireUser();
    const { id } = await params;
    const issue = await prisma.issue.findUnique({
      where: { id },
      include: {
        website: {
          select: { id: true, name: true, url: true, clientName: true, technology: true, assignedDeveloperId: true },
        },
        scan: {
          select: { id: true, createdAt: true, healthScore: true, performanceScore: true, status: true },
        },
        assignedDeveloper: { select: { id: true, name: true, email: true } },
        comments: {
          include: { user: { select: { id: true, name: true, role: true } } },
          orderBy: { createdAt: "asc" },
        },
        events: {
          include: { user: { select: { id: true, name: true } } },
          orderBy: { createdAt: "asc" },
        },
      },
    });
    if (!issue) throw new HttpError(404, "Issue not found", "not_found");
    return ok({ issue });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const user = await requireUser("DEVELOPER");
    const { id } = await params;
    const body = await readJson(request);
    const data = issueUpdateSchema.parse(body);

    const existing = await prisma.issue.findUnique({
      where: { id },
      include: { website: { select: { name: true } } },
    });
    if (!existing) throw new HttpError(404, "Issue not found", "not_found");

    if (data.assignedDeveloperId) {
      const developer = await prisma.user.findUnique({ where: { id: data.assignedDeveloperId } });
      if (!developer || !developer.active) throw new HttpError(422, "Assigned developer is not active.", "invalid_assignee");
    }

    const update: Record<string, unknown> = {};
    const events: { type: string; message: string }[] = [];

    if (data.status && data.status !== existing.status) {
      update.status = data.status;
      if (data.status === "FIXED") {
        update.fixedAt = new Date();
      } else {
        update.fixedAt = null;
      }
      events.push({
        type: "STATUS_CHANGED",
        message: `Status changed from ${existing.status} to ${data.status}.`,
      });
    }
    if (data.severity && data.severity !== existing.severity) {
      update.severity = data.severity;
      events.push({ type: "UPDATED", message: `Severity changed from ${existing.severity} to ${data.severity}.` });
    }
    if (data.reviewStatus && data.reviewStatus !== existing.reviewStatus) {
      update.reviewStatus = data.reviewStatus;
      if (data.reviewStatus === "CONFIRMED") update.lastConfirmedAt = new Date();
      events.push({
        type: data.reviewStatus === "DISMISSED" ? "DISMISSED" : "CONFIRMED",
        message: `Review status changed from ${existing.reviewStatus} to ${data.reviewStatus}.`,
      });
    }
    if (data.assignedDeveloperId !== undefined) {
      const same = (data.assignedDeveloperId ?? null) === (existing.assignedDeveloperId ?? null);
      if (!same) {
        update.assignedDeveloperId = data.assignedDeveloperId || null;
        events.push({
          type: "ASSIGNED",
          message: data.assignedDeveloperId ? "Issue assigned to a developer." : "Issue unassigned.",
        });
      }
    }
    if (data.resolutionNotes !== undefined) {
      update.resolutionNotes = data.resolutionNotes;
      if (data.status === undefined && data.resolutionNotes) {
        events.push({ type: "UPDATED", message: "Resolution notes updated." });
      }
    }

    if (Object.keys(update).length === 0) return ok({ issue: existing });

    const issue = await prisma.issue.update({
      where: { id },
      data: {
        ...update,
        events: {
          create: events.map((event) => ({
            type: event.type as never,
            message: event.message,
            userId: user.id,
          })),
        },
      },
      include: {
        assignedDeveloper: { select: { id: true, name: true, email: true } },
        website: { select: { id: true, name: true } },
      },
    });

    await audit({
      userId: user.id,
      action: "issue.updated",
      entity: "Issue",
      entityId: id,
      meta: { ...data, website: existing.website.name },
      ip: clientIp(request),
      userAgent: request.headers.get("user-agent"),
    });

    return ok({ issue });
  } catch (error) {
    return handleApiError(error);
  }
}

import { queueWebsite } from "@/lib/scans";
import { prisma } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handleApiError, ok, readJson, clientIp } from "@/lib/api";
import { enqueueScan } from "@/lib/queue";
import { audit } from "@/lib/audit";
import { triggerScanBatchInBackground } from "@/lib/scan-trigger";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  try {
    const user = await requireUser("DEVELOPER");
    const { id } = await params;
    await readJson(request).catch(() => ({}));

    const issue = await prisma.issue.findUnique({
      where: { id },
      include: { website: { select: { id: true, name: true, authorized: true } } },
    });
    if (!issue) throw new HttpError(404, "Issue not found", "not_found");
    if (!issue.website.authorized) {
      throw new HttpError(403, "This website is not authorized for scanning.", "not_authorized");
    }

    const scan = await queueWebsite(issue.websiteId, { userId: user.id });
    if (!scan) throw new HttpError(403, "Website unavailable for scanning.", "not_authorized");
    if (!scan.created) {
      await prisma.issueEvent.create({
        data: { issueId: id, userId: user.id, type: "RESCAN", message: "Rescan requested; a scan was already queued." },
      });
      return ok({ queued: false, scanId: scan.id, reason: "A scan is already queued or running." });
    }

    await enqueueScan({ scanId: scan.id, websiteId: issue.websiteId, trigger: "MANUAL" });
    await prisma.issue.update({ where: { id }, data: { lastSeenAt: new Date() } });
    await prisma.issueEvent.create({
      data: { issueId: id, userId: user.id, type: "RESCAN", message: "Rescan queued from the issue view." },
    });
    triggerScanBatchInBackground(1);

    await audit({
      userId: user.id,
      action: "issue.rescan_queued",
      entity: "Issue",
      entityId: id,
      meta: { websiteId: issue.websiteId, website: issue.website.name, scanId: scan.id },
      ip: clientIp(request),
      userAgent: request.headers.get("user-agent"),
    });

    return ok({ queued: true, scanId: scan.id }, { status: 202 });
  } catch (error) {
    return handleApiError(error);
  }
}

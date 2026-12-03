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

    const active = await prisma.scan.findFirst({
      where: { websiteId: issue.websiteId, status: { in: ["QUEUED", "RUNNING"] } },
      select: { id: true },
    });
    if (active) {
      await prisma.issueEvent.create({
        data: { issueId: id, userId: user.id, type: "RESCAN", message: "Rescan requested; a scan was already queued." },
      });
      return ok({ queued: false, scanId: active.id, reason: "A scan is already queued or running." });
    }

    const scan = await prisma.scan.create({
      data: { websiteId: issue.websiteId, triggeredById: user.id, trigger: "MANUAL", status: "QUEUED", currentStep: "Queued" },
    });
    await prisma.scanJob.create({
      data: { websiteId: issue.websiteId, jobId: scan.id, status: "queued", trigger: "MANUAL" },
    });
    await enqueueScan({ scanId: scan.id, websiteId: issue.websiteId, trigger: "MANUAL" });
    await prisma.website.update({ where: { id: issue.websiteId }, data: { lastScanStatus: "QUEUED" } });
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

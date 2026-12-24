import { queueWebsite } from "@/lib/scans";
import { prisma } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handleApiError, ok, readJson, clientIp } from "@/lib/api";
import { bulkScanSchema } from "@/lib/validation";
import { enqueueScan } from "@/lib/queue";
import { audit } from "@/lib/audit";
import { triggerScanBatchInBackground } from "@/lib/scan-trigger";

export async function POST(request: Request) {
  try {
    const user = await requireUser("DEVELOPER");
    const body = await readJson(request);
    const data = bulkScanSchema.parse(body);

    const websites = await prisma.website.findMany({
      where: data.all ? { authorized: true } : { id: { in: data.websiteIds ?? [] }, authorized: true },
      select: { id: true, name: true },
    });

    const scans: { websiteId: string; scanId: string }[] = [];
    const skipped: { id: string; name: string; reason: string }[] = [];
    for (const website of websites) {
      const scan = await queueWebsite(website.id, { userId: user.id });
      if (!scan?.created) {
        skipped.push({ ...website, reason: "Scan already active or unavailable" });
        continue;
      }
      await enqueueScan({ scanId: scan.id, websiteId: website.id, trigger: "MANUAL" }, Math.min(scans.length * 4000, 600_000));
      scans.push({ websiteId: website.id, scanId: scan.id });
    }
    if (scans.length > 0) triggerScanBatchInBackground(1);

    await audit({
      userId: user.id,
      action: "scan.bulk_queued",
      entity: "Scan",
      meta: { queued: scans.length, skipped: skipped.length },
      ip: clientIp(request),
      userAgent: request.headers.get("user-agent"),
    });

    return ok({ queued: scans.length, skipped, scans }, { status: 202 });
  } catch (error) {
    return handleApiError(error);
  }
}

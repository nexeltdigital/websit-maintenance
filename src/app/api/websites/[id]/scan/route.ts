import { queueWebsite } from "@/lib/scans";
import { prisma } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handleApiError, ok, readJson, clientIp } from "@/lib/api";
import { enqueueScan } from "@/lib/queue";
import { audit } from "@/lib/audit";
import { rateLimit } from "@/lib/rate-limit";
import { triggerScanBatchInBackground } from "@/lib/scan-trigger";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  try {
    const user = await requireUser("DEVELOPER");
    const { id } = await params;
    const limit = await rateLimit(`scan:${user.id}`, 20, 60);
    if (!limit.allowed) throw new HttpError(429, "Too many scan requests. Wait a minute.", "rate_limited");

    // Read optional body safely (empty body is allowed).
    await readJson(request).catch(() => ({}));

    const website = await prisma.website.findUnique({ where: { id } });
    if (!website) throw new HttpError(404, "Website not found", "not_found");
    if (!website.authorized) {
      throw new HttpError(403, "This website has not been authorized for scanning by an administrator.", "not_authorized");
    }


    const scan = await queueWebsite(id, { userId: user.id });
    if (!scan) throw new HttpError(403, "Website unavailable for scanning.", "not_authorized");
    if (!scan.created) {
      return ok({ queued: false, reason: "A scan is already queued or running.", scanId: scan.id }, { status: 202 });
    }

    await enqueueScan({ scanId: scan.id, websiteId: id, trigger: "MANUAL" }).catch((err) => {
      console.warn(`[scan] BullMQ enqueue failed for ${scan.id}, cron/batch will pick it up:`, err instanceof Error ? err.message : err);
    });
    triggerScanBatchInBackground(1);

    await audit({
      userId: user.id,
      action: "scan.queued",
      entity: "Scan",
      entityId: scan.id,
      meta: { websiteId: id, name: website.name },
      ip: clientIp(request),
      userAgent: request.headers.get("user-agent"),
    });

    return ok({ queued: true, scanId: scan.id }, { status: 202 });
  } catch (error) {
    return handleApiError(error);
  }
}

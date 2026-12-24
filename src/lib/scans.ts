import { prisma } from "./db";
import { nextScanFromFrequency } from "./utils";
import type { PlatformSettings } from "./settings";

type Request = { userId: string } | { settings: PlatformSettings };

// All producers serialize on the same website, including manual and bulk requests.
export async function queueWebsite(websiteId: string, request: Request) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM Website WHERE id = ${websiteId} FOR UPDATE`;
    const site = await tx.website.findUnique({ where: { id: websiteId } });
    if (!site?.authorized) return null;
    const now = new Date();
    const scheduled = "settings" in request;
    if (scheduled && (!site.monitoringEnabled || site.frequency === "MANUAL" ||
        (site.nextScanAt && site.nextScanAt > now))) return null;

    const active = await tx.scan.findFirst({
      where: { websiteId, status: { in: ["QUEUED", "RUNNING"] } },
      select: { id: true },
    });
    if (active) return { id: active.id, created: false };

    const trigger = scheduled ? "SCHEDULED" : "MANUAL";
    const scan = await tx.scan.create({
      data: { websiteId, trigger, triggeredById: scheduled ? undefined : request.userId, currentStep: "Queued" },
    });
    await tx.website.update({
      where: { id: websiteId },
      data: {
        lastScanStatus: "QUEUED",
        nextScanAt: scheduled ? nextScanFromFrequency(site.frequency, now, {
          time: request.settings.scheduledScanTime, timezone: request.settings.scanTimezone,
        }) : undefined,
      },
    });
    await tx.scanJob.create({ data: { websiteId, jobId: scan.id, trigger } });
    return { id: scan.id, created: true };
  });
}

// A stale Redis job cannot replay a scan already claimed or completed by HTTP cron.
export async function claimScan(id: string, websiteId: string, retry = false) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM Website WHERE id = ${websiteId} FOR UPDATE`;
    if (await tx.scan.findFirst({
      where: { websiteId, id: { not: id }, status: retry ? { in: ["QUEUED", "RUNNING"] } : "RUNNING" },
      select: { id: true },
    })) return false;
    const result = await tx.scan.updateMany({
      where: { id, websiteId, status: retry ? { in: ["QUEUED", "FAILED"] } : "QUEUED" },
      data: { status: "RUNNING", startedAt: new Date(), finishedAt: null, currentStep: "Starting" },
    });
    if (!result.count) return false;
    await tx.scanJob.updateMany({ where: { jobId: id }, data: { status: "running" } });
    return true;
  });
}

export async function executeClaimedScan(id: string, attempt: number) {
  const heartbeat = setInterval(() => {
    void prisma.scanJob.updateMany({ where: { jobId: id, status: "running" }, data: { updatedAt: new Date() } })
      .catch(() => console.warn("[scan] heartbeat failed", id));
  }, 60_000);
  heartbeat.unref();
  try {
    const { runScan } = await import("./scanner/runner");
    const outcome = await runScan(id, attempt);
    await prisma.scanJob.updateMany({ where: { jobId: id }, data: { status: outcome.status.toLowerCase() } });
    return outcome;
  } finally {
    clearInterval(heartbeat);
  }
}

export async function requeueStaleScans() {
  const minutes = Number(process.env.SCAN_BATCH_STALE_MINUTES ?? process.env.WORKER_ONCE_STALE_MINUTES) || 20;
  const cutoff = new Date(Date.now() - Math.max(5, minutes) * 60_000);
  return prisma.$executeRaw`
    UPDATE Scan s LEFT JOIN ScanJob j ON j.jobId = s.id
    SET s.status = 'QUEUED', s.currentStep = 'Requeued after stale run', s.startedAt = NULL,
        j.status = 'queued', j.updatedAt = UTC_TIMESTAMP(3)
    WHERE s.status = 'RUNNING' AND COALESCE(s.startedAt, s.createdAt) < ${cutoff}
      AND (j.id IS NULL OR j.updatedAt < ${cutoff})`;
}

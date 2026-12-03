import { prisma } from "./db";

/**
 * A scan can be left QUEUED/RUNNING if the worker is killed or the process
 * crashes between the final DB writes. Those records would otherwise block all
 * future manual and scheduled scans for the website.
 */
const STALE_SCAN_MS = 20 * 60_000;

export async function expireStaleScans(websiteId?: string): Promise<number> {
  const cutoff = new Date(Date.now() - STALE_SCAN_MS);
  const stale = await prisma.scan.findMany({
    where: {
      ...(websiteId ? { websiteId } : {}),
      status: { in: ["QUEUED", "RUNNING"] },
      OR: [
        { startedAt: { lt: cutoff } },
        { startedAt: null, createdAt: { lt: cutoff } },
      ],
    },
    select: { id: true },
  });

  if (stale.length === 0) return 0;

  const finishedAt = new Date();
  await prisma.scan.updateMany({
    where: { id: { in: stale.map((scan) => scan.id) } },
    data: {
      status: "FAILED",
      finishedAt,
      progress: 100,
      currentStep: "Failed",
      error: "Scan timed out or the worker stopped before completion.",
    },
  });

  return stale.length;
}

import { Queue } from "bullmq";
import IORedis from "ioredis";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { SCAN_QUEUE } from "@/lib/queue";
import { runScan } from "@/lib/scanner/runner";
import { nextScanFromFrequency } from "@/lib/utils";
import { getSettings } from "@/lib/settings";

export type ScanBatchResult = {
  requeuedStale: number;
  scheduled: number;
  claimed: number;
  processed: number;
  results: Array<{ scanId: string; status: string; healthScore?: number; error?: string }>;
};

const MAX_SCANS = Math.max(
  1,
  Number.parseInt(process.env.SCAN_BATCH_MAX ?? process.env.WORKER_ONCE_MAX ?? "2", 10) || 2
);
const STALE_MINUTES = Math.max(
  5,
  Number.parseInt(process.env.SCAN_BATCH_STALE_MINUTES ?? process.env.WORKER_ONCE_STALE_MINUTES ?? "20", 10) || 20
);

async function requeueStaleScans(): Promise<number> {
  const cutoff = new Date(Date.now() - STALE_MINUTES * 60_000);
  const result = await prisma.scan
    .updateMany({
      where: { status: "RUNNING", startedAt: { lt: cutoff } },
      data: { status: "QUEUED", currentStep: "Requeued after stale run" },
    })
    .catch(() => ({ count: 0 }));
  return result.count;
}

async function scheduleDueScans(): Promise<number> {
  const now = new Date();
  const settings = await getSettings().catch(() => null);
  const scheduleOpts = { time: settings?.scheduledScanTime, timezone: settings?.scanTimezone };
  const due = await prisma.website.findMany({
    where: {
      authorized: true,
      monitoringEnabled: true,
      frequency: { not: "MANUAL" },
      OR: [{ nextScanAt: null }, { nextScanAt: { lte: now } }],
      scans: { none: { status: { in: ["QUEUED", "RUNNING"] } } },
    },
    select: { id: true, name: true, frequency: true },
    orderBy: [{ nextScanAt: "asc" }, { createdAt: "asc" }],
    take: 5,
  });

  let scheduled = 0;
  for (const website of due) {
    try {
      const scan = await prisma.scan.create({
        data: { websiteId: website.id, trigger: "SCHEDULED", status: "QUEUED", currentStep: "Queued" },
      });
      await prisma.website.update({
        where: { id: website.id },
        data: { nextScanAt: nextScanFromFrequency(website.frequency, now, scheduleOpts), lastScanStatus: "QUEUED" },
      });
      await prisma.scanJob.create({
        data: { websiteId: website.id, jobId: scan.id, status: "queued", trigger: "SCHEDULED" },
      });
      scheduled += 1;
      console.log(`[scan-batch] Scheduled scan ${scan.id} for ${website.name}`);
    } catch (error) {
      console.error(
        `[scan-batch] Failed to schedule scan for ${website.name}: ${error instanceof Error ? error.message : "unknown"}`
      );
    }
  }
  return scheduled;
}

async function claim(scanId: string): Promise<boolean> {
  const result = await prisma.scan.updateMany({
    where: { id: scanId, status: "QUEUED" },
    data: { status: "RUNNING", startedAt: new Date(), currentStep: "Starting" },
  });
  return result.count === 1;
}

/** Remove BullMQ waiting job so a future long-running worker cannot re-run a completed scan. */
async function removeQueuedJob(scanId: string): Promise<void> {
  let connection: IORedis | undefined;
  try {
    connection = new IORedis(env.redisUrl, {
      maxRetriesPerRequest: 1,
      connectTimeout: 3000,
      retryStrategy: () => null,
    });
    const queue = new Queue(SCAN_QUEUE, { connection });
    await queue.remove(scanId);
    await queue.close();
  } catch {
    // Redis/queue is optional for cron mode; ignore.
  } finally {
    connection?.disconnect();
  }
}

let running = false;

/**
 * Process queued/scheduled scans inside the app process. Safe to call from cron
 * endpoints or Next.js after() - no separate worker runtime required.
 */
export async function runScanBatch(maxScans = MAX_SCANS): Promise<ScanBatchResult> {
  if (running) {
    return { requeuedStale: 0, scheduled: 0, claimed: 0, processed: 0, results: [{ scanId: "", status: "SKIPPED", error: "Batch already running" }] };
  }
  running = true;
  try {
    const requeuedStale = await requeueStaleScans();
    const scheduled = await scheduleDueScans();

    const queued = await prisma.scan.findMany({
      where: { status: "QUEUED" },
      orderBy: { createdAt: "asc" },
      take: Math.max(1, maxScans),
      select: { id: true },
    });

    const result: ScanBatchResult = { requeuedStale, scheduled, claimed: 0, processed: 0, results: [] };
    if (queued.length === 0) return result;

    for (const scan of queued) {
      if (!(await claim(scan.id))) {
        result.results.push({ scanId: scan.id, status: "SKIPPED", error: "Claimed by another worker" });
        continue;
      }
      result.claimed += 1;
      await removeQueuedJob(scan.id);
      await prisma.scanJob.updateMany({ where: { jobId: scan.id }, data: { status: "running" } }).catch(() => undefined);

      try {
        const outcome = await runScan(scan.id, 1);
        result.processed += 1;
        result.results.push({ scanId: scan.id, status: outcome.status, healthScore: outcome.healthScore });
      } catch (error) {
        const message = error instanceof Error ? error.message : "unknown error";
        result.results.push({ scanId: scan.id, status: "FAILED", error: message });
        await prisma.scan
          .updateMany({
            where: { id: scan.id, status: "RUNNING" },
            data: { status: "FAILED", finishedAt: new Date(), progress: 100, currentStep: "Failed", error: message },
          })
          .catch(() => undefined);
        await prisma.scanJob.updateMany({ where: { jobId: scan.id }, data: { status: "failed" } }).catch(() => undefined);
      }
    }

    return result;
  } finally {
    running = false;
  }
}

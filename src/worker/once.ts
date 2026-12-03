/**
 * One-shot scan worker for hosts that cannot keep a long-running background
 * process (Hostinger shared/Node hosting).
 *
 * It is designed to be called from a cron job every few minutes:
 *
 *   cd /path/to/app && npm run worker:once
 *
 * Each run:
 *   1. Requeues scans stuck in RUNNING (crashed/timeout on a previous run).
 *   2. Creates QUEUED scan rows for websites whose schedule is due.
 *   3. Claims and processes a small number of QUEUED scans, then exits.
 *
 * Safe to run alongside the normal `npm run worker`: scans are claimed with an
 * atomic status update, so the same scan is never processed twice.
 */
import "dotenv/config";
import { Queue } from "bullmq";
import IORedis from "ioredis";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { SCAN_QUEUE } from "@/lib/queue";
import { runScan } from "@/lib/scanner/runner";
import { nextScanFromFrequency } from "@/lib/utils";
import { getSettings } from "@/lib/settings";
import { logger } from "./logger";

const MAX_SCANS = Math.max(1, Number.parseInt(process.env.WORKER_ONCE_MAX ?? "2", 10) || 2);
const STALE_MINUTES = Math.max(5, Number.parseInt(process.env.WORKER_ONCE_STALE_MINUTES ?? "20", 10) || 20);

async function requeueStaleScans(): Promise<void> {
  const cutoff = new Date(Date.now() - STALE_MINUTES * 60_000);
  const result = await prisma.scan
    .updateMany({
      where: { status: "RUNNING", startedAt: { lt: cutoff } },
      data: { status: "QUEUED", currentStep: "Requeued after stale run" },
    })
    .catch(() => ({ count: 0 }));
  if (result.count > 0) logger.warn(`Requeued ${result.count} stale RUNNING scan(s).`);
}

async function scheduleDueScans(): Promise<void> {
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
      logger.info(`Scheduled scan ${scan.id} for ${website.name}`);
    } catch (error) {
      logger.error(
        `Failed to schedule scan for ${website.name}: ${error instanceof Error ? error.message : "unknown"}`
      );
    }
  }
}

async function claim(scanId: string): Promise<boolean> {
  const result = await prisma.scan.updateMany({
    where: { id: scanId, status: "QUEUED" },
    data: { status: "RUNNING", startedAt: new Date(), currentStep: "Starting" },
  });
  return result.count === 1;
}

/** Remove the BullMQ waiting job so a future long-running worker cannot re-run a completed scan. */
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
    connection?.disconnect();
  }
}

async function main(): Promise<void> {
  await requeueStaleScans();
  await scheduleDueScans();

  const queued = await prisma.scan.findMany({
    where: { status: "QUEUED" },
    orderBy: { createdAt: "asc" },
    take: MAX_SCANS,
    select: { id: true },
  });

  if (queued.length === 0) {
    logger.info("No queued scans.");
    return;
  }

  logger.info(`Processing ${queued.length} queued scan(s) (max ${MAX_SCANS}).`);

  for (const scan of queued) {
    if (!(await claim(scan.id))) {
      logger.warn(`Scan ${scan.id} was claimed by another worker; skipping.`);
      continue;
    }

    await removeQueuedJob(scan.id);

    await prisma.scanJob
      .updateMany({ where: { jobId: scan.id }, data: { status: "running" } })
      .catch(() => undefined);

    try {
      const outcome = await runScan(scan.id, 1);
      logger.info(
        `Scan ${scan.id} ${outcome.status} — score ${outcome.healthScore}, ${outcome.newIssues} new issue(s)`
      );
    } catch (error) {
      logger.error(
        `Scan ${scan.id} failed: ${error instanceof Error ? error.message : "unknown"}`
      );
      await prisma.scan
        .updateMany({
          where: { id: scan.id, status: "RUNNING" },
          data: {
            status: "FAILED",
            finishedAt: new Date(),
            progress: 100,
            currentStep: "Failed",
            error: error instanceof Error ? error.message : "unknown error",
          },
        })
        .catch(() => undefined);
      await prisma.scanJob
        .updateMany({ where: { jobId: scan.id }, data: { status: "failed" } })
        .catch(() => undefined);
    }
  }
}

main()
  .catch((error) => {
    logger.error(`worker:once crashed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => undefined);
    // ioredis may keep reconnect timers alive; force a clean exit.
    process.exit(process.exitCode ?? 0);
  });

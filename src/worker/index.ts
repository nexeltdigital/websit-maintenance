import "dotenv/config";
import { Worker, type Job } from "bullmq";
import IORedis from "ioredis";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { SCAN_QUEUE, SYSTEM_QUEUE, ensureScheduler, type ScanJobData } from "@/lib/queue";
import { queueWebsite, claimScan, executeClaimedScan, requeueStaleScans } from "@/lib/scans";
import { getSettings } from "@/lib/settings";
import { runScheduledReports } from "@/lib/scheduler";
import { logger } from "./logger";

const connection = new IORedis(env.redisUrl, {
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
});

connection.on("error", (error) => logger.error(`Redis error: ${error.message}`));

async function processScan(job: Job<ScanJobData>) {
  const { scanId, websiteId, trigger } = job.data;
  logger.info(`Scan job ${job.id} started (attempt ${job.attemptsMade + 1}, trigger ${trigger})`);

  if (!(await claimScan(scanId, websiteId, job.attemptsMade > 0))) return;
  try {
    const outcome = await executeClaimedScan(scanId, job.attemptsMade + 1);
    logger.info(
      `Scan ${scanId} ${outcome.status} — score ${outcome.healthScore}, ${outcome.newIssues} new issue(s)`
    );
    return outcome;
  } catch (error) {
    logger.error(`Scan ${scanId} attempt failed: ${error instanceof Error ? error.message : "unknown"}`);
    throw error;
  }
}

async function enqueueDueScans(): Promise<void> {
  const now = new Date();
  await requeueStaleScans();
  const settings = await getSettings();
  const due = await prisma.website.findMany({
    where: {
      authorized: true,
      monitoringEnabled: true,
      frequency: { not: "MANUAL" },
      OR: [{ nextScanAt: null }, { nextScanAt: { lte: now } }],
      scans: { none: { status: { in: ["QUEUED", "RUNNING"] } } },
    },
    select: { id: true, name: true, frequency: true, lastScanAt: true },
    take: 25,
    orderBy: [{ nextScanAt: "asc" }, { createdAt: "asc" }],
  });

  if (due.length === 0) return;

  const { getScanQueue } = await import("@/lib/queue");
  const queue = getScanQueue();
  let enqueued = 0;

  for (const [index, website] of due.entries()) {
    try {
      const scan = await queueWebsite(website.id, { settings });
      if (!scan?.created) continue;

      // Stagger scheduled starts to avoid a thundering herd on the queue.
      const delay = Math.min(index * 20_000, 10 * 60_000) + Math.floor(Math.random() * 5_000);
      await queue.add(
        "scan-website",
        { scanId: scan.id, websiteId: website.id, trigger: "SCHEDULED" } satisfies ScanJobData,
        {
          jobId: scan.id,
          delay,
          priority: 5,
          attempts: 3,
          backoff: { type: "exponential", delay: 30_000 },
        }
      );
      enqueued += 1;
    } catch (error) {
      logger.error(
        `Failed to queue scan for ${website.name}: ${error instanceof Error ? error.message : "unknown"}`
      );
    }
  }

  logger.info(`Queued ${enqueued} scheduled scan(s) (${due.length - enqueued} failed).`);
}

async function processSystemJob(job: Job<{ kind: string }>) {
  logger.info(`System job ${job.name}`);
  if (job.name === "schedule-due-scans") {
    await Promise.all([enqueueDueScans(), runScheduledReports()]);
  } else if (job.name === "daily-summary") {
    await runScheduledReports();
  }
}

const scanWorker = new Worker<ScanJobData>(SCAN_QUEUE, processScan, {
  connection,
  concurrency: env.scan.concurrency,
  limiter: { max: 20, duration: 60_000 },
  lockDuration: 5 * 60_000,
  stalledInterval: 60_000,
  maxStalledCount: 2,
});

scanWorker.on("completed", (job) => {
  logger.info(`Job ${job.id} completed`);
});
scanWorker.on("failed", (job, error) => {
  logger.error(`Job ${job?.id} failed: ${error.message}`);
});
scanWorker.on("error", (error) => {
  logger.error(`Worker error: ${error.message}`);
});

const systemWorker = new Worker<{ kind: string }>(SYSTEM_QUEUE, processSystemJob, {
  connection,
  concurrency: 1,
});

systemWorker.on("failed", (job, error) => {
  logger.error(`System job ${job?.name} failed: ${error.message}`);
});

async function bootstrap() {
  await ensureScheduler();
  const { getSystemQueue } = await import("@/lib/queue");
  const systemQueue = getSystemQueue();
  await systemQueue.removeJobScheduler("daily-summary-8am");

  const settings = await getSettings();
  logger.info("Nexelt Website Manager Agent worker ready");
  logger.info(`Concurrency: ${env.scan.concurrency} | Rate limit: ${env.scan.requestsPerMinute} req/min`);
  logger.info(`Notifications: ${settings.notificationChannels.join(", ") || "none"}`);
  logger.info(`Lighthouse: ${env.scan.lighthouseEnabled ? "enabled" : "disabled"}`);

  // Process due scans on startup without waiting for the first interval.
  await enqueueDueScans().catch((error) => logger.error(`Initial schedule failed: ${error.message}`));
}

bootstrap().catch((error) => {
  logger.error(`Failed to start worker: ${error instanceof Error ? error.message : "unknown"}`);
  process.exitCode = 1;
});

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`${signal} received — shutting down gracefully`);
  await Promise.allSettled([scanWorker.close(), systemWorker.close()]);
  await connection.quit().catch(() => undefined);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("unhandledRejection", (reason) => {
  logger.error(`Unhandled rejection: ${reason instanceof Error ? reason.stack ?? reason.message : String(reason)}`);
});

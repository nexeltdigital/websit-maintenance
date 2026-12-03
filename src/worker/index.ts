import "dotenv/config";
import { Worker, type Job } from "bullmq";
import IORedis from "ioredis";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { SCAN_QUEUE, SYSTEM_QUEUE, ensureScheduler, type ScanJobData } from "@/lib/queue";
import { runScan } from "@/lib/scanner/runner";
import { getSettings } from "@/lib/settings";
import { nextScanFromFrequency } from "@/lib/utils";
import { notify } from "@/lib/notifications";
import { expireStaleScans } from "@/lib/scans";
import { logger } from "./logger";

const connection = new IORedis(env.redisUrl, {
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
});

connection.on("error", (error) => logger.error(`Redis error: ${error.message}`));

async function processScan(job: Job<ScanJobData>) {
  const { scanId, websiteId, trigger } = job.data;
  logger.info(`Scan job ${job.id} started (attempt ${job.attemptsMade + 1}, trigger ${trigger})`);

  await prisma.scanJob
    .updateMany({
      where: { jobId: scanId },
      data: { status: "running" },
    })
    .catch(() => undefined);

  try {
    const outcome = await runScan(scanId, job.attemptsMade + 1);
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
  const expired = await expireStaleScans();
  if (expired > 0) logger.info(`Expired ${expired} stale scan(s)`);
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
      const next = nextScanFromFrequency(website.frequency, now, scheduleOpts);
      const scan = await prisma.scan.create({
        data: {
          websiteId: website.id,
          trigger: "SCHEDULED",
          status: "QUEUED",
          currentStep: "Queued",
        },
      });
      await prisma.website.update({
        where: { id: website.id },
        data: { nextScanAt: next, lastScanStatus: "QUEUED" },
      });
      await prisma.scanJob.create({
        data: { websiteId: website.id, jobId: scan.id, status: "queued", trigger: "SCHEDULED" },
      });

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

async function buildDailySummary(): Promise<void> {
  const since = new Date();
  since.setHours(since.getHours() - 24);

  const [total, downSites, recovered, newCritical, newSecurity, perfIssues, scans, fixed, recurring, needsReview] = await Promise.all([
    prisma.website.count({ where: { authorized: true } }),
    prisma.website.findMany({ where: { status: "DOWN" }, select: { name: true, clientName: true }, take: 10 }),
    prisma.website.findMany({ where: { status: { in: ["HEALTHY", "WARNING", "CRITICAL"] }, lastScanAt: { gte: since } }, select: { name: true, clientName: true, status: true }, take: 10 }).catch(() => []),
    prisma.issue.findMany({ where: { detectedAt: { gte: since }, severity: "CRITICAL", status: { in: ["OPEN", "IN_PROGRESS"] } }, select: { title: true, website: { select: { name: true } } }, take: 10 }),
    prisma.issue.findMany({ where: { detectedAt: { gte: since }, category: "security", status: { in: ["OPEN", "IN_PROGRESS"] } }, select: { title: true, website: { select: { name: true } } }, take: 10 }),
    prisma.issue.findMany({ where: { detectedAt: { gte: since }, category: "performance", status: { in: ["OPEN", "IN_PROGRESS"] } }, select: { title: true, website: { select: { name: true } } }, take: 10 }),
    prisma.scan.count({ where: { createdAt: { gte: since } } }),
    prisma.issue.findMany({ where: { status: "FIXED", fixedAt: { gte: since } }, select: { title: true, website: { select: { name: true } } }, take: 10 }),
    prisma.issue.findMany({ where: { status: { in: ["OPEN", "IN_PROGRESS"] }, occurrenceCount: { gte: 3 } }, select: { title: true, occurrenceCount: true, website: { select: { name: true } } }, orderBy: { occurrenceCount: "desc" }, take: 10 }),
    prisma.issue.count({ where: { reviewStatus: "NEEDS_REVIEW", status: { in: ["OPEN", "IN_PROGRESS"] } } }),
  ]);

  const lines = [
    `${scans} scan(s) in last 24h across ${total} authorized website(s).`,
    `Down: ${downSites.length}${downSites.length ? ` (${downSites.map((w) => w.name).join(", ")})` : ""}.`,
    `New critical: ${newCritical.length}. New security: ${newSecurity.length}. New performance: ${perfIssues.length}.`,
    `Fixed: ${fixed.length}. Recurring (>=3): ${recurring.length}. Needs review: ${needsReview}.`,
  ];
  if (newCritical.length) lines.push(`Critical: ${newCritical.map((i) => `${i.website.name}: ${i.title}`).slice(0, 5).join("; ")}`);
  if (fixed.length) lines.push(`Resolved: ${fixed.map((i) => `${i.website.name}: ${i.title}`).slice(0, 5).join("; ")}`);
  if (recurring.length) lines.push(`Recurring: ${recurring.map((i) => `${i.website.name}: ${i.title} (${i.occurrenceCount}x)`).slice(0, 5).join("; ")}`);
  const message = lines.join("\n");

  await notify({
    type: "DAILY_SUMMARY",
    severity: downSites.length > 0 || newCritical.length > 0 ? "HIGH" : "LOW",
    title: "Nexelt Website Manager Agent daily maintenance summary",
    message,
    dedupeHours: 20,
    metadata: { total, down: downSites.length, scans, fixed: fixed.length, newCritical: newCritical.length, newSecurity: newSecurity.length, perfIssues: perfIssues.length, recurring: recurring.length, needsReview },
  });
  logger.info(`Daily summary generated: ${scans} scans, ${downSites.length} down, ${fixed.length} fixed`);
}

async function processSystemJob(job: Job<{ kind: string }>) {
  logger.info(`System job ${job.name}`);
  if (job.name === "schedule-due-scans") {
    await enqueueDueScans();
    return;
  }
  if (job.name === "daily-summary") {
    await buildDailySummary();
    return;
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
  await systemQueue.upsertJobScheduler(
    "daily-summary-8am",
    { pattern: "0 8 * * *", tz: process.env.TZ || "UTC" },
    { name: "daily-summary", data: { kind: "summary" } }
  );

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

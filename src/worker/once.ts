import { runScheduledReports } from "@/lib/scheduler";
/**
 * One-shot scan worker for hosts that cannot keep a long-running background
 * process (Hostinger shared/Node hosting).
 *
 * Preferred on Hostinger: set CRON_SECRET and let cron call
 * /api/internal/cron/scans instead (no tsx/node_modules runtime needed).
 * This script remains as a fallback/compatibility entrypoint.
 *
 *   cd /path/to/app && npm run worker:once
 */
import "dotenv/config";
import { runScanBatch } from "@/lib/scan-batch";
import { prisma } from "@/lib/db";
import { logger } from "./logger";

async function main(): Promise<void> {
  const max = Math.max(1, Number.parseInt(process.env.WORKER_ONCE_MAX ?? "2", 10) || 2);
  const [result] = await Promise.all([runScanBatch(max), runScheduledReports()]);
  if (result.results.length === 0 && result.scheduled === 0 && result.requeuedStale === 0) {
    logger.info("No queued scans.");
    return;
  }
  logger.info(
    `scan-batch: requeued=${result.requeuedStale} scheduled=${result.scheduled} claimed=${result.claimed} processed=${result.processed}`
  );
  for (const r of result.results) {
    if (r.error) logger.warn(`${r.scanId}: ${r.status} - ${r.error}`);
    else logger.info(`${r.scanId}: ${r.status}${r.healthScore !== undefined ? ` score ${r.healthScore}` : ""}`);
  }
}

main()
  .catch((error) => {
    logger.error(`worker:once crashed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => undefined);
    process.exit(process.exitCode ?? 0);
  });

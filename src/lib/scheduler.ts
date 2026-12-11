import { getSettings } from "./settings";
import { zonedNow } from "./utils";

type SchedulerState = {
  started: boolean;
  scanTimer?: NodeJS.Timeout;
  reportTimer?: NodeJS.Timeout;
  lastReportDay?: string;
};

const globalForScheduler = globalThis as unknown as { __nexeltScheduler?: SchedulerState };

function minutesOfDay(value?: string | null): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec((value ?? "").trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Runs scheduled/manual scans inside the Next.js server process, so Hostinger
 * shared hosting does not need a separate worker or a per-minute cron entry.
 * Also sends the daily email report after the configured scan time.
 */
export function startInProcessScheduler(): void {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NODE_ENV !== "production") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if ((process.env.IN_PROCESS_SCANS ?? "true").toLowerCase() === "false") return;
  if (globalForScheduler.__nexeltScheduler?.started) return;

  const state: SchedulerState = { started: true };
  globalForScheduler.__nexeltScheduler = state;

  const scanTickMs = Math.max(30_000, Number.parseInt(process.env.SCAN_TICK_MS ?? "60000", 10) || 60_000);
  const batchSize = Math.max(1, Math.min(10, Number.parseInt(process.env.SCAN_TICK_BATCH ?? "3", 10) || 3));

  let scanBusy = false;
  let scanTimer: NodeJS.Timeout | undefined;
  const scheduleNextScan = (delayMs: number) => {
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(() => void scanTick(), delayMs);
    state.scanTimer = scanTimer;
  };
  const scanTick = async () => {
    if (scanBusy) {
      scheduleNextScan(scanTickMs);
      return;
    }
    scanBusy = true;
    let didWork = false;
    try {
      const { runScanBatch } = await import("./scan-batch");
      const result = await runScanBatch(batchSize);
      didWork = result.claimed > 0 || result.processed > 0;
      if (result.scheduled || result.claimed || result.requeuedStale) {
        console.log(
          `[scheduler] scans: scheduled=${result.scheduled} claimed=${result.claimed} processed=${result.processed} requeuedStale=${result.requeuedStale}`
        );
      }
    } catch (error) {
      console.error("[scheduler] scan batch failed:", error instanceof Error ? error.stack ?? error.message : error);
    } finally {
      scanBusy = false;
      // A 3-scan batch takes about as long as the tick itself, so a fixed
      // interval wasted every other tick. Continue immediately while there is
      // queued work, and only idle-poll when the queue is empty.
      scheduleNextScan(didWork ? 2_000 : scanTickMs);
    }
  };

  state.scanTimer = scanTimer;
  scheduleNextScan(15_000);
  // Keep a few pooled connections warm (Hostinger MariaDB closes idle ones
  // after ~20s) and self-heal if the Prisma query engine ever panics.
  const keepAlive = setInterval(async () => {
    try {
      const { prisma } = await import("./db");
      await Promise.all([1, 2, 3].map(() => prisma.$queryRaw`SELECT 1`));
    } catch (error) {
      try {
        const { isPrismaPanic, resetPrismaClient } = await import("./db");
        if (isPrismaPanic(error)) {
          console.error("[scheduler] Prisma panic detected; recreating client");
          await resetPrismaClient();
        }
      } catch {
        // ignore
      }
    }
  }, 10_000);
  keepAlive.unref?.();

  let reportBusy = false;
  const reportTick = async () => {
    if (reportBusy) return;
    reportBusy = true;
    try {
      const settings = await getSettings();
      if (!settings.dailyDigest) return;

      const now = zonedNow(settings.scanTimezone);
      const target = minutesOfDay(settings.dailyDigestTime) ?? 9 * 60;
      const current = now.hour * 60 + now.minute;
      // Send once per day at/after the configured time. If the server starts
      // later in the day it still sends (notification de-duplication prevents
      // a second email), instead of silently skipping the whole day.
      if (current < target) return;

      const dayKey = `${now.year}-${String(now.month).padStart(2, "0")}-${String(now.day).padStart(2, "0")}`;
      if (state.lastReportDay === dayKey) return;

      const { sendDailyReport } = await import("./daily-report");
      const result = await sendDailyReport();
      if (result.sent) {
        state.lastReportDay = dayKey;
        console.log(`[scheduler] daily report sent (email=${result.emailed})${result.reason ? `: ${result.reason}` : ""}`);
      } else {
        console.warn(`[scheduler] daily report skipped: ${result.reason ?? "unknown"}`);
      }
    } catch (error) {
      console.error("[scheduler] daily report failed:", error instanceof Error ? error.message : error);
    } finally {
      reportBusy = false;
    }
  };

  state.reportTimer = setInterval(() => void reportTick(), 5 * 60_000);
  setTimeout(() => void reportTick(), 30_000);

  // Down websites summary every 3 hours (email + in-app). Dedupe prevents repeats.
  let downReportBusy = false;
  const downReportTick = async () => {
    if (downReportBusy) return;
    downReportBusy = true;
    try {
      const { sendDownWebsitesReport } = await import("./daily-report");
      const result = await sendDownWebsitesReport();
      if (result.sent) {
        console.log(`[scheduler] down websites report sent (down=${result.downCount}, email=${result.emailed})`);
      } else if (result.reason && result.reason !== "already sent recently" && result.reason !== "no down websites") {
        console.warn(`[scheduler] down websites report skipped: ${result.reason}`);
      }
    } catch (error) {
      console.error("[scheduler] down websites report failed:", error instanceof Error ? error.message : error);
    } finally {
      downReportBusy = false;
    }
  };
  const downReportTimer = setInterval(() => void downReportTick(), 3 * 60 * 60_000);
  downReportTimer.unref?.();
  setTimeout(() => void downReportTick(), 60_000);

  console.log(
    `[scheduler] in-process scans enabled (batch=${batchSize}, tick=${scanTickMs}ms); daily report checked every 5 minutes; down report every 3 hours`
  );
}

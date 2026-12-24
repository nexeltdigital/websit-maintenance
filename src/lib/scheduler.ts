import { getSettings } from "./settings";
import { zonedNow } from "./utils";

type SchedulerState = {
  started: boolean;
  scanTimer?: NodeJS.Timeout;
  reportTimer?: NodeJS.Timeout;
};

const globalForScheduler = globalThis as unknown as { __nexeltScheduler?: SchedulerState };

function minutesOfDay(value?: string | null): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec((value ?? "").trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

// Called by both the app timer and authenticated cron, even when no sites are due.
export async function runScheduledReports() {
  const settings = await getSettings();
  if (!settings.notificationsEnabled) return { daily: "disabled", down: "disabled", whatsapp: "disabled" };
  const { sendDailyReport, sendDownWebsitesReport } = await import("./daily-report");
  const now = zonedNow(settings.scanTimezone);
  const due = settings.dailyDigest && now.hour * 60 + now.minute >= (minutesOfDay(settings.dailyDigestTime) ?? 540);
  const [daily, down] = await Promise.allSettled([
    due ? sendDailyReport() : Promise.resolve(null),
    sendDownWebsitesReport(),
  ]);
  function status(result: PromiseSettledResult<{ emailed: boolean; reason?: string } | null>) {
    if (result.status === "rejected") return "failed";
    if (!result.value) return "not due";
    if (result.value.emailed) return "accepted";
    const reason = result.value.reason;
    return reason === "already sent recently" || reason === "no down websites" || reason === "report already running"
      ? reason : "failed";
  }
  const { scheduledWhatsApp } = await import("./whatsapp");
  const whatsapp = await scheduledWhatsApp(daily.status === "fulfilled" ? daily.value?.data : null)
    .catch(() => "failed");
  const reports = { daily: status(daily), down: status(down), whatsapp };
  if (Object.values(reports).includes("failed")) console.warn("[scheduler] report failure", reports);
  return reports;
}

export function startInProcessScheduler(): void {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NODE_ENV !== "production") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if ((process.env.IN_PROCESS_SCANS ?? "true").toLowerCase() === "false") return;
  if (globalForScheduler.__nexeltScheduler?.started) return;

  const state: SchedulerState = { started: true };
  globalForScheduler.__nexeltScheduler = state;

  const scanTickMs = Math.max(30_000, Number.parseInt(process.env.SCAN_TICK_MS ?? "600000", 10) || 600_000);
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
      await runScheduledReports();
    } catch {
      console.error("[scheduler] report check failed");
    } finally {
      reportBusy = false;
    }
  };
  state.reportTimer = setInterval(() => void reportTick(), 10 * 60_000);
  setTimeout(() => void reportTick(), 30_000);
  console.log(`[scheduler] in-process scans enabled (batch=${batchSize}, tick=${scanTickMs}ms)`);
}

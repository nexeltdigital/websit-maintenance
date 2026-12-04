import { after } from "next/server";

/**
 * Kick off scan processing in the background after the response is sent.
 * This makes manual scans start immediately on hosts without a dedicated worker.
 * Safe on Hostinger/Node runtime; on platforms where after() is unsupported it no-ops.
 */
export function triggerScanBatchInBackground(maxScans = 1): void {
  try {
    after(async () => {
      try {
        const { runScanBatch } = await import("./scan-batch");
        await runScanBatch(maxScans);
      } catch (error) {
        console.error("[scan-trigger] background batch failed:", error);
      }
    });
  } catch (error) {
    // after() not available in this runtime; cron/worker will pick it up.
    console.warn("[scan-trigger] after() unavailable:", error);
  }
}

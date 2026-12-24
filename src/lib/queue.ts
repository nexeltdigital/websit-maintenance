import { Queue } from "bullmq";
import IORedis from "ioredis";
import { env } from "./env";

export const SCAN_QUEUE = "nexelt-website-manager-agent-scans";
export const SYSTEM_QUEUE = "nexelt-website-manager-agent-system";

const globalForQueue = globalThis as unknown as {
  scanQueue?: Queue;
  systemQueue?: Queue;
  queueConnection?: IORedis;
};

function connection(): IORedis {
  if (!globalForQueue.queueConnection) {
    globalForQueue.queueConnection = new IORedis(env.redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      connectTimeout: 5000,
      lazyConnect: false,
    });
    globalForQueue.queueConnection.on("error", (err) => {
      console.error("[queue:redis]", err.message);
    });
  }
  return globalForQueue.queueConnection;
}

export function getScanQueue(): Queue {
  if (!globalForQueue.scanQueue) {
    globalForQueue.scanQueue = new Queue(SCAN_QUEUE, {
      connection: connection(),
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: "exponential", delay: 15000 },
        removeOnComplete: { age: 7 * 24 * 3600, count: 2000 },
        removeOnFail: { age: 30 * 24 * 3600 },
      },
    });
  }
  return globalForQueue.scanQueue;
}

export function getSystemQueue(): Queue {
  if (!globalForQueue.systemQueue) {
    globalForQueue.systemQueue = new Queue(SYSTEM_QUEUE, {
      connection: connection(),
      defaultJobOptions: {
        attempts: 2,
        removeOnComplete: { age: 7 * 24 * 3600, count: 500 },
        removeOnFail: { age: 30 * 24 * 3600 },
      },
    });
  }
  return globalForQueue.systemQueue;
}

export type ScanJobData = {
  scanId: string;
  websiteId: string;
  trigger: "MANUAL" | "SCHEDULED" | "RETRY";
};

export async function enqueueScan(data: ScanJobData, delayMs = 0) {
  const queue = getScanQueue();
  const job = await queue.add("scan-website", data, {
    jobId: data.scanId,
    delay: delayMs,
    priority: data.trigger === "MANUAL" ? 1 : 5,
  });
  return job;
}

export async function ensureScheduler() {
  const queue = getSystemQueue();
  await queue.removeJobScheduler("every-5-minutes");
  await queue.upsertJobScheduler(
    "every-10-minutes",
    { every: 10 * 60 * 1000 },
    {
      name: "schedule-due-scans",
      data: { kind: "schedule" },
      opts: { removeOnComplete: { count: 50 } },
    }
  );
}

export async function getQueueStats() {
  try {
    const scan = getScanQueue();
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("queue stats timeout")), 4000));
    const stats = await Promise.race([
      Promise.all([
        scan.getWaitingCount(),
        scan.getActiveCount(),
        scan.getCompletedCount(),
        scan.getFailedCount(),
        scan.getDelayedCount(),
      ]),
      timeout,
    ]);
    const [waiting, active, completed, failed, delayed] = stats;
    return { waiting, active, completed, failed, delayed };
  } catch {
    return { waiting: 0, active: 0, completed: 0, failed: 0, delayed: 0 };
  }
}

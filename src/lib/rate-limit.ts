import IORedis from "ioredis";
import { env } from "./env";

export const redis = new IORedis(env.redisUrl, {
  maxRetriesPerRequest: null,
  enableReadyCheck: true,
  lazyConnect: true,
});

redis.on("error", (err) => {
  if (process.env.NODE_ENV !== "test") console.error("[redis]", err.message);
});

let connected = false;
async function ensureConnected() {
  if (connected) return;
  try {
    if (redis.status === "wait") await redis.connect();
    connected = true;
  } catch {
    connected = false;
    throw new Error("Redis unavailable");
  }
}

/**
 * Fixed-window rate limiter backed by Redis. Falls back to an in-memory
 * limiter if Redis is unavailable so auth cannot be trivially brute-forced
 * in a single-process development setup.
 */
const memory = new Map<string, { count: number; resetAt: number }>();

export async function rateLimit(
  key: string,
  limit: number,
  windowSeconds: number
): Promise<{ allowed: boolean; remaining: number; resetAt: number }> {
  const redisKey = `ratelimit:${key}`;
  try {
    await ensureConnected();
    const count = await redis.incr(redisKey);
    if (count === 1) await redis.expire(redisKey, windowSeconds);
    const ttl = await redis.ttl(redisKey);
    return {
      allowed: count <= limit,
      remaining: Math.max(0, limit - count),
      resetAt: Date.now() + Math.max(1, ttl) * 1000,
    };
  } catch {
    const now = Date.now();
    const entry = memory.get(key);
    if (!entry || entry.resetAt < now) {
      memory.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
      return { allowed: true, remaining: limit - 1, resetAt: now + windowSeconds * 1000 };
    }
    entry.count += 1;
    return {
      allowed: entry.count <= limit,
      remaining: Math.max(0, limit - entry.count),
      resetAt: entry.resetAt,
    };
  }
}

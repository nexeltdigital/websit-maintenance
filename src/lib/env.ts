/**
 * Central environment access with safe defaults for development.
 * Secrets are never logged. Missing production secrets fail fast.
 */

// Hostinger lsnode launches the app with fd 0 already pointing at a socket.
// When Node lazily creates process.stdin it calls uv_pipe_open(0), which fails
// with `open EEXIST` and crashes ESM builtin facade sync (this is what broke
// scans). Point fd 0 at /dev/null before that can happen, and keep a dummy
// stdin stream so nothing tries to read from it.
try {
  if (process.env.NEXT_RUNTIME !== "edge") {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require("node:fs") as typeof import("node:fs");
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Readable } = require("node:stream") as typeof import("node:stream");

    if (process.platform !== "win32") {
      try {
        fs.closeSync(0);
        const fd = fs.openSync("/dev/null", "r");
        if (fd !== 0) {
          // Extremely unlikely at startup; leave the fd closed if so.
          try {
            fs.closeSync(fd);
          } catch {
            // ignore
          }
        }
      } catch {
        // ignore
      }
    }

    const dummy = new Readable({ read() {} });
    Object.defineProperty(process, "stdin", {
      value: dummy,
      writable: true,
      configurable: true,
      enumerable: true,
    });
    Object.defineProperty(process, "getStdin", {
      value: () => dummy,
      writable: true,
      configurable: true,
    });
  }
} catch {
  // ignore
}

const isProd = process.env.NODE_ENV === "production";

function required(name: string, devFallback?: string): string {
  const value = process.env[name];
  if (value && value.trim().length > 0) return value;
  if (isProd) throw new Error(`Missing required environment variable: ${name}`);
  if (devFallback !== undefined) return devFallback;
  throw new Error(`Missing required environment variable: ${name}`);
}

function int(name: string, fallback: number): number {
  const parsed = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function bool(name: string, fallback: boolean): boolean {
  const value = process.env[name];
  if (value === undefined) return fallback;
  return ["1", "true", "yes", "on"].includes(value.toLowerCase());
}

const authSecret = required("AUTH_SECRET", "dev-only-auth-secret-change-me-please-32chars");
if (isProd && authSecret.length < 32) {
  throw new Error("AUTH_SECRET must be at least 32 characters in production");
}

const encryptionKey = required(
  "APP_ENCRYPTION_KEY",
  "ZGV2LW9ubHktZW5jcnlwdGlvbi1rZXktMzJieXRlcyE="
);

export const env = {
  isProd,
  appUrl: process.env.APP_URL ?? "http://localhost:3000",
  appName: process.env.APP_NAME ?? "Nexelt Website Manager Agent",
  databaseUrl: required("DATABASE_URL", "postgresql://postgres:postgres@localhost:5432/nexelt-website-manager-agent"),
  redisUrl: process.env.REDIS_URL ?? "redis://localhost:6379",
  authSecret,
  authSessionHours: int("AUTH_SESSION_HOURS", 12),
  encryptionKey,

  scan: {
    concurrency: Math.max(1, Math.min(16, int("SCAN_CONCURRENCY", 2))),
    requestsPerMinute: Math.max(1, int("SCAN_REQUESTS_PER_MINUTE", 30)),
    pageTimeoutMs: Math.max(5000, int("SCAN_PAGE_TIMEOUT_MS", 45000)),
    maxPages: Math.max(1, Math.min(50, int("SCAN_MAX_PAGES", 8))),
    maxLinks: Math.max(1, Math.min(500, int("SCAN_MAX_LINKS", 60))),
    screenshots: bool("SCAN_SCREENSHOTS", true),
    allowHttp: bool("SCAN_ALLOW_HTTP", false),
    allowedPorts: (process.env.SCAN_ALLOWED_PORTS ?? "80,443")
      .split(",")
      .map((p) => Number.parseInt(p.trim(), 10))
      .filter(Number.isFinite),
    allowPrivate: bool("SSRF_ALLOW_PRIVATE", false),
    lighthouseEnabled: bool("LIGHTHOUSE_ENABLED", true),
    lighthouseTimeoutMs: Math.max(15000, int("LIGHTHOUSE_TIMEOUT_MS", 120000)),
    chromePath: process.env.CHROME_PATH?.trim() || undefined,
  },

  ai: {
    provider: (process.env.AI_PROVIDER ?? "none").toLowerCase(),
    model: process.env.AI_MODEL?.trim() || "",
    apiKey: process.env.AI_API_KEY?.trim() || "",
    baseUrl: process.env.AI_BASE_URL?.trim() || "",
    timeoutMs: int("AI_TIMEOUT_MS", 45000),
  },

  notifications: {
    channels: (process.env.NOTIFICATION_CHANNELS ?? "console")
      .split(",")
      .map((c) => c.trim().toLowerCase())
      .filter(Boolean),
    emailTo: process.env.NOTIFY_EMAIL_TO?.trim() || "",
    smtp: {
      host: process.env.SMTP_HOST?.trim() || "",
      port: int("SMTP_PORT", 587),
      user: process.env.SMTP_USER?.trim() || "",
      password: process.env.SMTP_PASSWORD?.trim() || "",
      from: process.env.SMTP_FROM?.trim() || "Nexelt Website Manager Agent <noreply@localhost>",
    },
    slackWebhookUrl: process.env.SLACK_WEBHOOK_URL?.trim() || "",
    webhookUrl: process.env.GENERIC_WEBHOOK_URL?.trim() || "",
  },

  cronSecret: process.env.CRON_SECRET?.trim() || "",
};

export type AppEnv = typeof env;

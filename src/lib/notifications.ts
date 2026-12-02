import { prisma } from "./db";
import { env } from "./env";
import { getSettings } from "./settings";
import type { NotificationType, Severity } from "@prisma/client";

export type NotifyInput = {
  type: NotificationType;
  severity?: Severity;
  title: string;
  message: string;
  websiteId?: string | null;
  issueId?: string | null;
  metadata?: Record<string, unknown>;
  dedupeHours?: number;
};

async function deliverToChannel(
  channel: string,
  input: NotifyInput,
  channels: string[]
): Promise<{ channel: string; ok: boolean; error?: string }> {
  if (!channels.includes(channel)) return { channel, ok: false, error: "disabled" };
  try {
    if (channel === "console") {
      console.log(`[notification] ${input.severity ?? "MEDIUM"} | ${input.title} | ${input.message}`);
      return { channel, ok: true };
    }
    if (channel === "slack" && env.notifications.slackWebhookUrl) {
      const response = await fetch(env.notifications.slackWebhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: `*${input.title}*\n${input.message}`,
          blocks: [
            { type: "header", text: { type: "plain_text", text: input.title.slice(0, 150) } },
            { type: "section", text: { type: "mrkdwn", text: input.message.slice(0, 2900) } },
            { type: "context", elements: [{ type: "mrkdwn", text: `Nexelt Website Manager Agent • ${input.severity ?? "MEDIUM"} • ${input.type}` }] },
          ],
        }),
      });
      return { channel, ok: response.ok, error: response.ok ? undefined : `HTTP ${response.status}` };
    }
    if (channel === "webhook" && env.notifications.webhookUrl) {
      const response = await fetch(env.notifications.webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: "nexelt-website-manager-agent",
          type: input.type,
          severity: input.severity ?? "MEDIUM",
          title: input.title,
          message: input.message,
          websiteId: input.websiteId ?? null,
          issueId: input.issueId ?? null,
          metadata: input.metadata ?? {},
          timestamp: new Date().toISOString(),
        }),
      });
      return { channel, ok: response.ok, error: response.ok ? undefined : `HTTP ${response.status}` };
    }
    if (channel === "email" && env.notifications.smtp.host && env.notifications.emailTo) {
      const nodemailer = await import("nodemailer");
      const transporter = nodemailer.createTransport({
        host: env.notifications.smtp.host,
        port: env.notifications.smtp.port,
        secure: env.notifications.smtp.port === 465,
        auth:
          env.notifications.smtp.user && env.notifications.smtp.password
            ? { user: env.notifications.smtp.user, pass: env.notifications.smtp.password }
            : undefined,
      });
      await transporter.sendMail({
        from: env.notifications.smtp.from,
        to: env.notifications.emailTo,
        subject: `[Nexelt Website Manager Agent] ${input.title}`,
        text: `${input.message}\n\nSeverity: ${input.severity ?? "MEDIUM"}\nType: ${input.type}\nSent: ${new Date().toISOString()}`,
      });
      return { channel, ok: true };
    }
    return { channel, ok: false, error: "not configured" };
  } catch (error) {
    return { channel, ok: false, error: error instanceof Error ? error.message : "delivery failed" };
  }
}

/** Persist an in-app notification and fan out to configured providers. */
export async function notify(input: NotifyInput): Promise<void> {
  try {
    const settings = await getSettings();
    if (!settings.notificationsEnabled) return;

    // De-duplicate noisy recurring alerts (e.g. a site that stays down).
    if (input.dedupeHours && input.websiteId) {
      const since = new Date(Date.now() - input.dedupeHours * 3600_000);
      const existing = await prisma.notification.findFirst({
        where: {
          websiteId: input.websiteId,
          type: input.type,
          createdAt: { gte: since },
        },
        select: { id: true },
      });
      if (existing) return;
    }

    const notification = await prisma.notification.create({
      data: {
        type: input.type,
        severity: input.severity ?? "MEDIUM",
        title: input.title,
        message: input.message,
        websiteId: input.websiteId ?? null,
        issueId: input.issueId ?? null,
      },
    });

    const channels = settings.notificationChannels.length > 0 ? settings.notificationChannels : env.notifications.channels;
    const results = await Promise.all(channels.map((channel) => deliverToChannel(channel, input, channels)));
    const delivered = results.filter((r) => r.ok).map((r) => r.channel);

    if (delivered.length > 0) {
      await prisma.notification.update({
        where: { id: notification.id },
        data: { sentAt: new Date(), channel: delivered.join(",") },
      });
    }
  } catch (error) {
    console.error("[notify] failed", error);
  }
}

export type ScanNotificationInput = {
  website: { id: string; name: string; url: string; clientName: string; sslExpiresAt: Date | null };
  scanId: string;
  status: string;
  healthScore: number;
  previousPerformance: number | null;
  performanceScore: number | null;
  criticalIssues: { id: string; title: string }[];
  counts: { critical: number; high: number; medium: number; low: number };
  sslWarningDays: number;
  siteDown: boolean;
};

export async function notifyScanResults(input: ScanNotificationInput): Promise<void> {
  const settings = await getSettings();
  const w = input.website;

  if (input.siteDown) {
    await notify({
      type: "SITE_DOWN",
      severity: "CRITICAL",
      title: `Website down: ${w.name}`,
      message: `${w.name} (${w.url}) did not respond successfully during the latest scan. Client: ${w.clientName}.`,
      websiteId: w.id,
      dedupeHours: 3,
      metadata: { scanId: input.scanId, healthScore: input.healthScore },
    });
  }

  if (w.sslExpiresAt) {
    const days = Math.floor((w.sslExpiresAt.getTime() - Date.now()) / 86_400_000);
    if (days <= Math.max(input.sslWarningDays, 14)) {
      await notify({
        type: "SSL_EXPIRY",
        severity: days <= 7 ? "CRITICAL" : "HIGH",
        title: `SSL certificate expiring: ${w.name}`,
        message: `The certificate for ${w.url} expires in ${days} day(s) on ${w.sslExpiresAt.toISOString().slice(0, 10)}.`,
        websiteId: w.id,
        dedupeHours: 24,
        metadata: { daysRemaining: days, scanId: input.scanId },
      });
    }
  }

  if (
    settings.notificationsEnabled &&
    input.previousPerformance !== null &&
    input.performanceScore !== null &&
    input.previousPerformance - input.performanceScore >= settings.performanceDropThreshold
  ) {
    await notify({
      type: "PERF_DEGRADATION",
      severity: "HIGH",
      title: `Performance degradation: ${w.name}`,
      message: `Lighthouse performance dropped from ${input.previousPerformance} to ${input.performanceScore} points (threshold ${settings.performanceDropThreshold}).`,
      websiteId: w.id,
      dedupeHours: 23,
      metadata: { previous: input.previousPerformance, current: input.performanceScore, scanId: input.scanId },
    });
  }

  // Critical issue notifications are created per issue by the scanner; this
  // alert summarises everything else without duplicating them.
  if (input.counts.high > 0) {
    await notify({
      type: "CRITICAL_ISSUE",
      severity: "HIGH",
      title: `High-severity issues: ${w.name}`,
      message: `${input.counts.high} high-severity issue(s) are open on ${w.name}. ${input.counts.critical} critical issues were also detected in this scan.`,
      websiteId: w.id,
      dedupeHours: 23,
      metadata: { scanId: input.scanId, counts: input.counts },
    });
  }

  if (settings.dailyDigest && input.status !== "FAILED") {
    await notify({
      type: "SCAN_COMPLETED",
      severity: input.counts.critical > 0 ? "HIGH" : "LOW",
      title: `Scan completed: ${w.name}`,
      message: `Health score ${input.healthScore}/100 with ${input.counts.critical} critical, ${input.counts.high} high, ${input.counts.medium} medium issues.`,
      websiteId: w.id,
      dedupeHours: 1,
      metadata: { scanId: input.scanId },
    });
  }
}

export async function markNotificationsRead(ids?: string[]): Promise<number> {
  const result = await prisma.notification.updateMany({
    where: ids && ids.length > 0 ? { id: { in: ids } } : { read: false },
    data: { read: true },
  });
  return result.count;
}

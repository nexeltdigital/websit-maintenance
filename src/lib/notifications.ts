import { prisma } from "./db";
import { env } from "./env";
import { getSettings } from "./settings";
import type { NotificationType, Severity } from "@prisma/client";

export type NotifyInput = {
  type: NotificationType;
  severity?: Severity;
  title: string;
  message: string;
  /** Optional HTML body (used by email); falls back to plain text. */
  html?: string;
  websiteId?: string | null;
  issueId?: string | null;
  metadata?: Record<string, unknown>;
  dedupeHours?: number;
  /** Override the configured channels for this notification only. */
  channels?: string[];
};

export type NotifyResult = {
  created: boolean;
  notificationId?: string;
  delivered: string[];
  errors: Record<string, string>;
};

/** Send an email using SMTP when configured, otherwise Hostinger's local sendmail. */
export async function sendEmail(input: {
  subject: string;
  text: string;
  html?: string;
  to?: string;
  cc?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const to = (input.to ?? env.notifications.emailTo).trim();
  const cc = (input.cc ?? env.notifications.emailCc).trim();
  if (!to && !cc) {
    return { ok: false, error: "No email recipient configured (NOTIFY_EMAIL_TO)" };
  }
  try {
    const nodemailer = await import("nodemailer");
    const transport = env.notifications.smtp.host
      ? nodemailer.createTransport({
          host: env.notifications.smtp.host,
          port: env.notifications.smtp.port,
          secure: env.notifications.smtp.port === 465,
          auth:
            env.notifications.smtp.user && env.notifications.smtp.password
              ? { user: env.notifications.smtp.user, pass: env.notifications.smtp.password }
              : undefined,
        })
      : nodemailer.createTransport({
          // Shared hosting usually provides a local MTA; this needs no password.
          sendmail: true,
          newline: "unix",
          path: process.env.SENDMAIL_PATH?.trim() || "/usr/sbin/sendmail",
        });
    await transport.sendMail({
      from: env.notifications.smtp.from,
      to: to || undefined,
      cc: cc || undefined,
      subject: input.subject,
      text: input.text,
      html: input.html,
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "delivery failed" };
  }
}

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
    if (channel === "email") {
      const text = `${input.message}\n\nSeverity: ${input.severity ?? "MEDIUM"}\nType: ${input.type}\nSent: ${new Date().toISOString()}`;
      const result = await sendEmail({
        subject: `[Nexelt Website Manager Agent] ${input.title}`,
        text,
        html: input.html,
      });
      return { channel, ok: result.ok, error: result.error };
    }
    return { channel, ok: false, error: "not configured" };
  } catch (error) {
    return { channel, ok: false, error: error instanceof Error ? error.message : "delivery failed" };
  }
}

/** Persist an in-app notification and fan out to configured providers. */
export async function notify(input: NotifyInput): Promise<NotifyResult> {
  try {
    const settings = await getSettings();
    if (!settings.notificationsEnabled) return { created: false, delivered: [], errors: { all: "notifications disabled" } };

    // De-duplicate noisy recurring alerts (e.g. a site that stays down).
    if (input.dedupeHours) {
      const since = new Date(Date.now() - input.dedupeHours * 3600_000);
      const existing = await prisma.notification.findFirst({
        where: {
          type: input.type,
          ...(input.websiteId ? { websiteId: input.websiteId } : {}),
          createdAt: { gte: since },
        },
        select: { id: true },
      });
      if (existing) return { created: false, delivered: [], errors: { dedupe: "already sent recently" } };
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

    const baseChannels =
      input.channels ?? (settings.notificationChannels.length > 0 ? settings.notificationChannels : env.notifications.channels);
    // All report/alert emails must go out when a recipient is configured, even
    // if the stored channel list only contains "console".
    const channels = Array.from(
      new Set([...(baseChannels ?? []), ...(env.notifications.emailTo || env.notifications.emailCc ? ["email"] : [])])
    );
    const results = await Promise.all(channels.map((channel) => deliverToChannel(channel, input, channels)));
    const delivered = results.filter((r) => r.ok).map((r) => r.channel);
    const errors: Record<string, string> = {};
    for (const result of results) {
      if (!result.ok && result.error) errors[result.channel] = result.error;
    }

    if (delivered.length > 0) {
      await prisma.notification.update({
        where: { id: notification.id },
        data: { sentAt: new Date(), channel: delivered.join(",") },
      });
    }

    return { created: true, notificationId: notification.id, delivered, errors };
  } catch (error) {
    console.error("[notify] failed", error);
    return { created: false, delivered: [], errors: { notify: error instanceof Error ? error.message : "failed" } };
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

  // The daily digest is a single aggregated email built by src/lib/daily-report.ts.
  // Do not emit one email per scan here.
}

export async function markNotificationsRead(ids?: string[]): Promise<number> {
  const result = await prisma.notification.updateMany({
    where: ids && ids.length > 0 ? { id: { in: ids } } : { read: false },
    data: { read: true },
  });
  return result.count;
}

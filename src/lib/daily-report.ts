import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { getSettings } from "@/lib/settings";
import { notify, type NotifyResult } from "@/lib/notifications";

export type DailyReportData = {
  generatedAt: string;
  dateLabel: string;
  totalWebsites: number;
  byStatus: Record<string, number>;
  scansCompleted: number;
  scansFailed: number;
  queued: number;
  running: number;
  openIssues: { critical: number; high: number; medium: number; low: number; total: number };
  newIssues: { critical: number; high: number; medium: number; low: number; total: number };
  fixedIssues: number;
  needsReview: number;
  averageHealth: number | null;
  averagePerformance: number | null;
  downSites: { name: string; url: string; clientName: string }[];
  topIssues: { name: string; title: string; severity: string; category: string }[];
};

export type DailyReportResult = {
  sent: boolean;
  emailed: boolean;
  reason?: string;
  notification: NotifyResult;
  data: DailyReportData | null;
};

function emptySeverityCounts() {
  return { critical: 0, high: 0, medium: 0, low: 0, total: 0 };
}

function severityKey(value: string): "critical" | "high" | "medium" | "low" | null {
  const normalized = value.toUpperCase();
  if (normalized === "CRITICAL") return "critical";
  if (normalized === "HIGH") return "high";
  if (normalized === "MEDIUM") return "medium";
  if (normalized === "LOW") return "low";
  return null;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export async function buildDailyReportData(since = new Date(Date.now() - 86_400_000), timeZone = "UTC"): Promise<DailyReportData> {
  const [
    totalWebsites,
    statusGroups,
    scansCompleted,
    scansFailed,
    queued,
    running,
    openIssueGroups,
    newIssueGroups,
    fixedIssues,
    needsReview,
    healthAggregate,
    performanceAggregate,
    downSites,
    topIssues,
  ] = await Promise.all([
    prisma.website.count({ where: { authorized: true } }),
    prisma.website.groupBy({
      by: ["status"],
      where: { authorized: true },
      _count: { _all: true },
    }),
    prisma.scan.count({
      where: { createdAt: { gte: since }, status: { in: ["COMPLETED", "PARTIAL"] } },
    }),
    prisma.scan.count({
      where: { createdAt: { gte: since }, status: "FAILED" },
    }),
    prisma.scan.count({ where: { status: "QUEUED" } }),
    prisma.scan.count({ where: { status: "RUNNING" } }),
    prisma.issue.groupBy({
      by: ["severity"],
      where: { status: { in: ["OPEN", "IN_PROGRESS"] } },
      _count: { _all: true },
    }),
    prisma.issue.groupBy({
      by: ["severity"],
      where: { status: { in: ["OPEN", "IN_PROGRESS"] }, detectedAt: { gte: since } },
      _count: { _all: true },
    }),
    prisma.issue.count({ where: { status: "FIXED", fixedAt: { gte: since } } }),
    prisma.issue.count({ where: { reviewStatus: "NEEDS_REVIEW", status: { in: ["OPEN", "IN_PROGRESS"] } } }),
    prisma.website.aggregate({
      where: { authorized: true, healthScore: { not: null } },
      _avg: { healthScore: true },
    }),
    prisma.scan.aggregate({
      where: { createdAt: { gte: since }, performanceScore: { not: null } },
      _avg: { performanceScore: true },
    }),
    prisma.website.findMany({
      where: { status: "DOWN", authorized: true },
      select: { name: true, url: true, clientName: true },
      orderBy: { name: "asc" },
      take: 25,
    }),
    prisma.issue.findMany({
      where: { status: { in: ["OPEN", "IN_PROGRESS"] }, severity: { in: ["CRITICAL", "HIGH"] } },
      select: {
        title: true,
        severity: true,
        category: true,
        website: { select: { name: true } },
      },
      orderBy: [{ severity: "asc" }, { lastSeenAt: "desc" }],
      take: 10,
    }),
  ]);

  const byStatus: Record<string, number> = {};
  for (const group of statusGroups) byStatus[group.status] = group._count._all;

  const openIssues = emptySeverityCounts();
  for (const group of openIssueGroups) {
    const key = severityKey(group.severity);
    if (!key) continue;
    openIssues[key] += group._count._all;
    openIssues.total += group._count._all;
  }

  const newIssues = emptySeverityCounts();
  for (const group of newIssueGroups) {
    const key = severityKey(group.severity);
    if (!key) continue;
    newIssues[key] += group._count._all;
    newIssues.total += group._count._all;
  }

  let dateLabel: string;
  try {
    dateLabel = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(new Date());
  } catch {
    dateLabel = new Date().toISOString().slice(0, 10);
  }

  const avgHealth = healthAggregate._avg.healthScore;
  const avgPerformance = performanceAggregate._avg.performanceScore;

  return {
    generatedAt: new Date().toISOString(),
    dateLabel,
    totalWebsites,
    byStatus,
    scansCompleted,
    scansFailed,
    queued,
    running,
    openIssues,
    newIssues,
    fixedIssues,
    needsReview,
    averageHealth: avgHealth === null || avgHealth === undefined ? null : Math.round(avgHealth),
    averagePerformance: avgPerformance === null || avgPerformance === undefined ? null : Math.round(avgPerformance),
    downSites,
    topIssues: topIssues.map((issue) => ({
      name: issue.website.name,
      title: issue.title,
      severity: issue.severity,
      category: issue.category,
    })),
  };
}

function renderText(data: DailyReportData): string {
  const lines = [
    `Nexelt Website Manager Agent — daily report (${data.dateLabel})`,
    "",
    `Websites monitored: ${data.totalWebsites}`,
    `Up: ${data.byStatus.HEALTHY ?? 0} healthy, ${data.byStatus.WARNING ?? 0} warning, ${data.byStatus.CRITICAL ?? 0} critical, ${data.byStatus.DOWN ?? 0} down, ${data.byStatus.UNKNOWN ?? 0} unknown`,
    `Scans (24h): ${data.scansCompleted} completed, ${data.scansFailed} failed`,
    `Queue: ${data.queued} queued, ${data.running} running`,
    `Average health: ${data.averageHealth ?? "n/a"} | Average performance: ${data.averagePerformance ?? "n/a"}`,
    "",
    `Open issues: ${data.openIssues.total} (critical ${data.openIssues.critical}, high ${data.openIssues.high}, medium ${data.openIssues.medium}, low ${data.openIssues.low})`,
    `New issues (24h): ${data.newIssues.total} | Fixed (24h): ${data.fixedIssues} | Needs review: ${data.needsReview}`,
  ];

  if (data.downSites.length > 0) {
    lines.push("", "Downtime:", ...data.downSites.map((site) => `- ${site.name} (${site.url})`));
  }

  if (data.topIssues.length > 0) {
    lines.push(
      "",
      "Top open critical/high issues:",
      ...data.topIssues.map((issue) => `- [${issue.severity}] ${issue.name}: ${issue.title}`)
    );
  }

  lines.push("", `Generated: ${data.generatedAt}`, env.appUrl);
  return lines.join("\n");
}

function renderHtml(data: DailyReportData): string {
  const card = (label: string, value: string | number, color = "#0f172a") =>
    `<td style="padding:12px 16px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;text-align:center;">
      <div style="font-size:12px;color:#64748b;text-transform:uppercase;letter-spacing:.04em;">${escapeHtml(label)}</div>
      <div style="font-size:22px;font-weight:700;color:${color};margin-top:4px;">${escapeHtml(String(value))}</div>
    </td>`;

  const statusRow = (label: string, value: number | string, color: string) =>
    `<tr><td style="padding:6px 0;color:#334155;">${escapeHtml(label)}</td>
      <td style="padding:6px 0;text-align:right;font-weight:600;color:${color};">${value}</td></tr>`;

  const siteRows = data.downSites.length
    ? data.downSites
        .map(
          (site) =>
            `<tr><td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;">${escapeHtml(site.name)}</td>
             <td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;"><a href="${escapeHtml(site.url)}" style="color:#2563eb;text-decoration:none;">${escapeHtml(site.url)}</a></td>
             <td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;color:#64748b;">${escapeHtml(site.clientName)}</td></tr>`
        )
        .join("")
    : `<tr><td colspan="3" style="padding:8px;color:#64748b;">No websites are down. 🎉</td></tr>`;

  const issueRows = data.topIssues.length
    ? data.topIssues
        .map((issue) => {
          const color = issue.severity === "CRITICAL" ? "#dc2626" : "#ea580c";
          return `<tr>
            <td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;white-space:nowrap;color:${color};font-weight:600;">${escapeHtml(issue.severity)}</td>
            <td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;">${escapeHtml(issue.name)}</td>
            <td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;">${escapeHtml(issue.title)}</td>
            <td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;color:#64748b;">${escapeHtml(issue.category)}</td>
          </tr>`;
        })
        .join("")
    : `<tr><td colspan="4" style="padding:8px;color:#64748b;">No open critical or high issues.</td></tr>`;

  return `<!doctype html>
<html><body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;">
  <div style="max-width:680px;margin:0 auto;padding:24px;">
    <div style="background:#0f172a;color:#fff;border-radius:12px 12px 0 0;padding:20px 24px;">
      <div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#94a3b8;">Nexelt Website Manager Agent</div>
      <div style="font-size:22px;font-weight:700;margin-top:4px;">Daily maintenance report</div>
      <div style="font-size:13px;color:#cbd5e1;margin-top:2px;">${escapeHtml(data.dateLabel)} • ${data.totalWebsites} website(s) monitored</div>
    </div>
    <div style="background:#fff;border:1px solid #e2e8f0;border-top:0;border-radius:0 0 12px 12px;padding:20px 24px;">
      <table role="presentation" width="100%" cellspacing="8" cellpadding="0" style="border-collapse:separate;margin-bottom:8px;"><tr>
        ${card("Scans (24h)", data.scansCompleted)}
        ${card("Open issues", data.openIssues.total)}
        ${card("Down", data.byStatus.DOWN ?? 0, (data.byStatus.DOWN ?? 0) > 0 ? "#dc2626" : "#059669")}
        ${card("Avg health", data.averageHealth ?? "n/a")}
      </tr></table>

      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:12px 0 20px;">
        ${statusRow("Healthy", data.byStatus.HEALTHY ?? 0, "#059669")}
        ${statusRow("Warning", data.byStatus.WARNING ?? 0, "#d97706")}
        ${statusRow("Critical", data.byStatus.CRITICAL ?? 0, "#dc2626")}
        ${statusRow("Down", data.byStatus.DOWN ?? 0, "#dc2626")}
        ${statusRow("Unknown", data.byStatus.UNKNOWN ?? 0, "#64748b")}
        ${statusRow("Queued / running scans", `${data.queued} / ${data.running}`, "#2563eb")}
        ${statusRow("Failed scans (24h)", data.scansFailed, "#dc2626")}
        ${statusRow("New issues (24h)", data.newIssues.total, "#ea580c")}
        ${statusRow("Fixed (24h)", data.fixedIssues, "#059669")}
        ${statusRow("Needs review", data.needsReview, "#7c3aed")}
      </table>

      <h3 style="font-size:14px;color:#0f172a;margin:0 0 8px;">Websites down</h3>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e2e8f0;border-radius:8px;margin-bottom:20px;">
        <tr style="background:#f8fafc;">
          <th align="left" style="padding:8px;font-size:12px;color:#64748b;">Website</th>
          <th align="left" style="padding:8px;font-size:12px;color:#64748b;">URL</th>
          <th align="left" style="padding:8px;font-size:12px;color:#64748b;">Client</th>
        </tr>
        ${siteRows}
      </table>

      <h3 style="font-size:14px;color:#0f172a;margin:0 0 8px;">Top open critical / high issues</h3>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e2e8f0;border-radius:8px;">
        <tr style="background:#f8fafc;">
          <th align="left" style="padding:8px;font-size:12px;color:#64748b;">Severity</th>
          <th align="left" style="padding:8px;font-size:12px;color:#64748b;">Website</th>
          <th align="left" style="padding:8px;font-size:12px;color:#64748b;">Issue</th>
          <th align="left" style="padding:8px;font-size:12px;color:#64748b;">Category</th>
        </tr>
        ${issueRows}
      </table>

      <p style="margin:20px 0 0;font-size:12px;color:#64748b;">
        Open the dashboard: <a href="${escapeHtml(env.appUrl)}" style="color:#2563eb;">${escapeHtml(env.appUrl)}</a><br/>
        Generated ${escapeHtml(data.generatedAt)}
      </p>
    </div>
  </div>
</body></html>`;
}

/**
 * Build and deliver the daily maintenance report.
 * Uses the configured SMTP transport and also stores an in-app notification.
 */
export async function sendDailyReport(options?: { force?: boolean; since?: Date }): Promise<DailyReportResult> {
  const settings = await getSettings();
  if (!settings.dailyDigest && !options?.force) {
    return { sent: false, emailed: false, reason: "daily digest is disabled in settings", notification: { created: false, delivered: [], errors: {} }, data: null };
  }

  const data = await buildDailyReportData(options?.since, settings.scanTimezone);
  const severity =
    (data.byStatus.DOWN ?? 0) > 0 || data.openIssues.critical > 0 ? "CRITICAL" : data.openIssues.high > 0 ? "HIGH" : "LOW";
  const title = `Daily report ${data.dateLabel}: ${data.scansCompleted} scans, ${data.openIssues.critical} critical open`;

  const channels = Array.from(
    new Set([
      ...(settings.notificationChannels ?? []),
      ...(env.notifications.emailTo || env.notifications.emailCc ? ["email"] : []),
    ])
  );

  const result = await notify({
    type: "DAILY_SUMMARY",
    severity,
    title,
    message: renderText(data),
    html: renderHtml(data),
    metadata: {
      generatedAt: data.generatedAt,
      totalWebsites: data.totalWebsites,
      scansCompleted: data.scansCompleted,
      down: data.byStatus.DOWN ?? 0,
      openIssues: data.openIssues,
      newIssues: data.newIssues,
      fixedIssues: data.fixedIssues,
      needsReview: data.needsReview,
    },
    dedupeHours: options?.force ? undefined : 20,
    channels,
  });

  const emailed = result.delivered.includes("email");
  const reason = !result.created
    ? result.errors.dedupe ?? result.errors.all ?? "notification was not created"
    : emailed
      ? undefined
      : result.errors.email ?? "email channel not configured";

  return { sent: result.created, emailed, reason, notification: result, data };
}

export async function sendDownWebsitesReport(options?: { force?: boolean }): Promise<{
  sent: boolean;
  emailed: boolean;
  downCount: number;
  reason?: string;
}> {
  const settings = await getSettings();
  if (!settings.notificationsEnabled && !options?.force) {
    return { sent: false, emailed: false, downCount: 0, reason: "notifications disabled" };
  }

  const downSites = await prisma.website.findMany({
    where: { status: "DOWN" },
    select: { id: true, name: true, url: true, clientName: true, lastScanAt: true, healthScore: true },
    orderBy: [{ lastScanAt: "desc" }, { name: "asc" }],
    take: 200,
  });

  if (downSites.length === 0) {
    return { sent: false, emailed: false, downCount: 0, reason: "no down websites" };
  }

  const now = new Date();
  const stamp = now.toLocaleString("en-IN", { timeZone: settings.scanTimezone || "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
  const lines = downSites.map((s, i) => {
    const last = s.lastScanAt
      ? s.lastScanAt.toLocaleString("en-IN", { timeZone: settings.scanTimezone || "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })
      : "never";
    return `${i + 1}. ${s.name} (${s.clientName})\n   ${s.url}\n   Last scan: ${last}`;
  });

  const title = `Down websites report: ${downSites.length} site(s) down`;
  const text = [
    `Down websites report (${stamp} ${settings.scanTimezone || "Asia/Kolkata"})`,
    "",
    `${downSites.length} website(s) are currently marked DOWN.`,
    "",
    ...lines,
    "",
    `Dashboard: ${env.appUrl}/websites`,
  ].join("\n");

  const htmlRows = downSites
    .map(
      (s) => `<tr>
        <td style="padding:8px;border-bottom:1px solid #e2e8f0;">${escapeHtml(s.name)}</td>
        <td style="padding:8px;border-bottom:1px solid #e2e8f0;">${escapeHtml(s.clientName)}</td>
        <td style="padding:8px;border-bottom:1px solid #e2e8f0;"><a href="${escapeHtml(s.url)}">${escapeHtml(s.url)}</a></td>
        <td style="padding:8px;border-bottom:1px solid #e2e8f0;">${s.lastScanAt ? escapeHtml(s.lastScanAt.toLocaleString("en-IN", { timeZone: settings.scanTimezone || "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })) : "never"}</td>
      </tr>`
    )
    .join("");

  const html = `<!doctype html><html><body style="margin:0;background:#f8fafc;font-family:Arial,sans-serif;color:#0f172a;">
  <div style="max-width:900px;margin:0 auto;padding:24px;">
    <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:24px;">
      <p style="margin:0 0 6px;font-size:12px;letter-spacing:.08em;color:#dc2626;font-weight:700;">NEXELT WEBSITE MANAGER AGENT</p>
      <h1 style="margin:0 0 8px;font-size:24px;">Down websites report</h1>
      <p style="margin:0 0 18px;color:#475569;">${escapeHtml(stamp)} (${escapeHtml(settings.scanTimezone || "Asia/Kolkata")}) — <strong>${downSites.length}</strong> website(s) currently down.</p>
      <table style="width:100%;border-collapse:collapse;font-size:13px;">
        <thead><tr style="text-align:left;background:#f8fafc;">
          <th style="padding:8px;">Website</th><th style="padding:8px;">Client</th><th style="padding:8px;">URL</th><th style="padding:8px;">Last scan</th>
        </tr></thead>
        <tbody>${htmlRows || '<tr><td colspan="4" style="padding:12px;color:#64748b;">No down websites.</td></tr>'}</tbody>
      </table>
      <p style="margin:20px 0 0;font-size:12px;color:#64748b;">Dashboard: <a href="${escapeHtml(env.appUrl)}/websites" style="color:#2563eb;">${escapeHtml(env.appUrl)}/websites</a></p>
    </div>
  </div>
</body></html>`;

  if (!options?.force) {
    const since = new Date(Date.now() - 3 * 3600_000);
    const existing = await prisma.notification.findFirst({
      where: { title: { startsWith: "Down websites report:" }, createdAt: { gte: since } },
      select: { id: true },
    });
    if (existing) {
      return { sent: false, emailed: false, downCount: downSites.length, reason: "already sent recently" };
    }
  }

  const channels = Array.from(new Set([...(settings.notificationChannels ?? []), ...(env.notifications.emailTo || env.notifications.emailCc ? ["email"] : [])]));
  const result = await notify({
    type: "SITE_DOWN",
    severity: "CRITICAL",
    title,
    message: text,
    html,
    channels,
    metadata: { downCount: downSites.length, generatedAt: now.toISOString(), kind: "down-sites-report" },
  });

  const emailed = result.delivered.includes("email");
  return {
    sent: result.created,
    emailed,
    downCount: downSites.length,
    reason: !result.created ? result.errors.dedupe ?? result.errors.all : emailed ? undefined : result.errors.email,
  };
}

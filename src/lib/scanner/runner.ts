import fs from "node:fs";
import path from "node:path";
import type { Prisma, Severity } from "@prisma/client";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { nextScanFromFrequency } from "@/lib/utils";
import { getSettings } from "@/lib/settings";
import { analyzeScan } from "@/lib/ai";
import { getWhatsAppSettings } from "@/lib/whatsapp";
import { notify, notifyScanResults } from "@/lib/notifications";
import { compareWithPreviousScan, confidenceForFinding, updateWebsiteBaseline } from "./intelligence";
import { UnsafeUrlError, validateOutboundUrl } from "./safe-url";
import { safeFetch } from "./http";
import { collectPageSnapshot } from "./browser";
import { runLighthouse } from "./lighthouse";
import {
  checkAvailability,
  checkBrokenLinks,
  checkCrawlFiles,
  checkDns,
  checkRedirects,
  checkSecurityHeaders,
  checkSoft404,
  checkSsl,
} from "./general";
import { checkPaymentGateway } from "./payments";
import {
  detectTechnology,
  reportTechnologyDetection,
  runCorePhpAudit,
  runLaravelAudit,
  runPerformanceChecks,
  runStaticAudit,
  runWordPressAudit,
} from "./technology";
import {
  errorFinding,
  issueFingerprint,
  skip,
  type Finding,
  type ScanContext,
} from "./types";

const severityWeight: Record<Severity, number> = { CRITICAL: 25, HIGH: 12, MEDIUM: 5, LOW: 2 };

export function storageRoot(): string {
  return path.join(process.cwd(), "storage");
}

function screenshotRelativePath(scanId: string): string {
  return path.join("screenshots", `${scanId}.jpg`).replace(/\\/g, "/");
}

function absoluteStoragePath(relative: string): string {
  return path.join(storageRoot(), relative);
}

export function computeHealthScore(findings: Finding[], siteDown: boolean): number {
  if (siteDown) return 0;
  let score = 100;
  for (const finding of findings) {
    if (finding.status !== "FAIL" && finding.status !== "WARN") continue;
    const weight = severityWeight[finding.severity ?? "LOW"];
    // Warnings count at half weight; failures at full weight.
    score -= finding.status === "WARN" ? weight * 0.5 : weight;
  }
  return Math.max(0, Math.min(100, Math.round(score)));
}

function actionableFindings(findings: Finding[]): Finding[] {
  return findings.filter(
    (f) => (f.status === "FAIL" || f.status === "WARN") && f.severity
  );
}

async function setProgress(
  scanId: string,
  progress: number,
  currentStep: string,
  log?: (message: string) => void
): Promise<void> {
  await prisma.scan.update({ where: { id: scanId }, data: { progress, currentStep } }).catch(() => undefined);
  log?.(`[${progress}%] ${currentStep}`);
}

export type RunScanOutcome = {
  scanId: string;
  status: "COMPLETED" | "PARTIAL" | "FAILED";
  healthScore: number;
  issueCount: number;
  newIssues: number;
  error?: string;
};

/**
 * Execute a scan end-to-end. This is called by the BullMQ worker and is safe
 * to retry: the existing Scan row is reused.
 */
export async function runScan(scanId: string, jobAttempt = 1): Promise<RunScanOutcome> {
  const scan = await prisma.scan.findUnique({
    where: { id: scanId },
    include: { website: true },
  });
  if (!scan) throw new Error(`Scan ${scanId} not found`);
  const website = scan.website;

  const log = (message: string) => console.log(`[scan:${scanId}] ${message}`);

  if (!website.authorized) {
    const message = "Website is not authorized for scanning. An administrator must authorize it first.";
    await prisma.scan.update({
      where: { id: scanId },
      data: { status: "FAILED", finishedAt: new Date(), error: message, progress: 100, currentStep: "Blocked" },
    });
    await prisma.website.update({ where: { id: website.id }, data: { lastScanStatus: "FAILED" } });
    return { scanId, status: "FAILED", healthScore: 0, issueCount: 0, newIssues: 0, error: message };
  }

  await prisma.scan.update({
    where: { id: scanId },
    data: {
      status: "RUNNING",
      startedAt: scan.startedAt ?? new Date(),
      progress: 2,
      currentStep: "Validating target",
      error: null,
    },
  });

  const started = Date.now();
  let context: ScanContext | null = null;
  let partial = false;
  let homepageFailed = false;
  let homepageTimeMs: number | null = null;

  try {
    let validated;
    try {
      validated = await validateOutboundUrl(website.url);
    } catch (error) {
      // A hostname that no longer resolves is a monitoring result (site down),
      // not a scanner crash. The URL has already passed protocol, port and host
      // blocklist checks before DNS was attempted.
      if (error instanceof UnsafeUrlError && error.code === "dns_failure") {
        validated = { url: new URL(website.url), addresses: [] as string[] };
      } else {
        throw error;
      }
    }
    const settings = await getSettings();

    context = {
      target: {
        id: website.id,
        name: website.name,
        url: website.url,
        technology: website.technology,
        clientName: website.clientName,
        wpIntegrationEnabled: website.wpIntegrationEnabled,
        integrationSecret: website.integrationSecretEnc,
        authorized: website.authorized,
        paymentGatewayName: website.paymentGatewayName,
        paymentGatewayUrl: website.paymentGatewayUrl,
      },
      startUrl: validated.url.toString(),
      origin: validated.url.origin,
      host: validated.url.hostname,
      settings: { sslWarningDays: settings.sslWarningDays },
      checks: [],
      logger: log,
    };

    const ctx = context;
    await setProgress(scanId, 6, "Resolving DNS", log);
    await checkDns(ctx);

    await setProgress(scanId, 12, "Fetching homepage", log);
    let home = await safeFetch(ctx.startUrl, {
      timeoutMs: env.scan.pageTimeoutMs,
      maxBytes: 3 * 1024 * 1024,
    });
    const whatsappEnabled = settings.notificationsEnabled && (await getWhatsAppSettings()).enabled;
    if (whatsappEnabled && (home.error || !home.status || home.status >= 400)) {
      // Confirm with a second independent safe request before opening a WhatsApp incident.
      await new Promise(resolve => setTimeout(resolve, 5000));
      home = await safeFetch(ctx.startUrl, { timeoutMs: env.scan.pageTimeoutMs, maxBytes: 3 * 1024 * 1024 });
    }
    homepageTimeMs = home.error ? null : home.timeMs;

    await setProgress(scanId, 18, "Checking availability and response time", log);
    await checkAvailability(ctx, home);
    homepageFailed = Boolean(home.error) || home.status === 0 || home.status >= 400;

    await setProgress(scanId, 21, "Checking payment gateway availability", log);
    await checkPaymentGateway(ctx);

    await setProgress(scanId, 24, "Inspecting TLS certificate", log);
    ctx.ssl = await checkSsl(ctx);

    if (home.error) {
      ctx.checks.push({
        key: "scan.partial.homepage",
        category: "availability",
        label: "Scan incomplete",
        status: "ERROR",
        severity: "CRITICAL",
        message: `The homepage could not be loaded, so page-level checks could not run: ${home.error}`,
        details: { error: home.error },
      });
      partial = true;
    } else {
      await setProgress(scanId, 30, "Checking redirects, security headers and crawl files", log);
      await checkRedirects(ctx, home);
      await checkSecurityHeaders(ctx, home);
      await checkCrawlFiles(ctx);
      await checkSoft404(ctx);

      await setProgress(scanId, 38, "Rendering page with Playwright", log);
      const screenshotPath = env.scan.screenshots ? absoluteStoragePath(screenshotRelativePath(scanId)) : undefined;
      try {
        const { snapshot } = await collectPageSnapshot(ctx.startUrl, {
          timeoutMs: env.scan.pageTimeoutMs,
          screenshotPath,
        });
        ctx.page = snapshot;
        if (screenshotPath) {
          await prisma.scan.update({ where: { id: scanId }, data: { screenshotPath: screenshotRelativePath(scanId) } });
        }
        if (snapshot.status >= 400) {
          partial = true;
        }
      } catch (error) {
        partial = true;
        errorFinding(
          ctx,
          "scan.playwright",
          "rendering",
          "Page rendering",
          `Playwright could not render the page: ${error instanceof Error ? error.message : "unknown error"}`,
          { url: ctx.startUrl }
        );
      }

      await setProgress(scanId, 46, "Detecting technology", log);
      const detection = detectTechnology(ctx, home);
      ctx.detectedTechnology = detection.technology;
      reportTechnologyDetection(ctx, detection);

      await setProgress(scanId, 52, "Checking broken links", log);
      await checkBrokenLinks(ctx);

      await setProgress(scanId, 60, "Running Lighthouse performance audit", log);
      const lighthouse = await runLighthouse(ctx.startUrl);
      if (!lighthouse.available) partial = true;
      runPerformanceChecks(ctx, lighthouse);

      await setProgress(scanId, 74, "Running technology-specific audit", log);
      const tech = website.technology === "OTHER" ? detection.technology : website.technology;
      const wpFamily = ["WORDPRESS", "ELEMENTOR", "WOOCOMMERCE"];
      if (wpFamily.includes(tech) || wpFamily.includes(detection.technology)) {
        const integration = await runWordPressAudit(ctx, detection, home);
        ctx.integrationData = integration;
      } else if (tech === "LARAVEL" || detection.technology === "LARAVEL") {
        await runLaravelAudit(ctx, detection, home);
      } else if (tech === "CORE_PHP" || detection.technology === "CORE_PHP") {
        await runCorePhpAudit(ctx, detection, home);
      }

      // HTML/content/accessibility checks are useful for every technology.
      await runStaticAudit(ctx, home);

      // If technology could not be verified, say so explicitly.
      if (tech === "OTHER") {
        skip(
          ctx,
          "tech.specific_audit",
          "technology",
          "Technology-specific audit",
          "The technology could not be verified, so WordPress/Laravel/PHP-specific checks were not run."
        );
      }

      // Store Lighthouse data in scan metrics below.
      (ctx as ScanContext & { lighthouse?: unknown }).lighthouse = lighthouse;
    }

    await setProgress(scanId, 82, "Analyzing findings with AI", log);
    const analysis = await analyzeScan(ctx.checks, website.name, {
      provider: settings.aiProvider,
      model: settings.aiModel,
    });

    await setProgress(scanId, 90, "Saving results and updating issues", log);
    const healthScore = computeHealthScore(ctx.checks, homepageFailed);
    const lighthouseData = (ctx as ScanContext & { lighthouse?: Awaited<ReturnType<typeof runLighthouse>> }).lighthouse;

    const counts = {
      pass: ctx.checks.filter((c) => c.status === "PASS").length,
      fail: ctx.checks.filter((c) => c.status === "FAIL").length,
      warn: ctx.checks.filter((c) => c.status === "WARN").length,
      info: ctx.checks.filter((c) => c.status === "INFO").length,
      skip: ctx.checks.filter((c) => c.status === "SKIP").length,
      error: ctx.checks.filter((c) => c.status === "ERROR").length,
    };
    const severityCounts = {
      critical: ctx.checks.filter((c) => c.status !== "PASS" && c.severity === "CRITICAL").length,
      high: ctx.checks.filter((c) => c.status !== "PASS" && c.severity === "HIGH").length,
      medium: ctx.checks.filter((c) => c.status !== "PASS" && c.severity === "MEDIUM").length,
      low: ctx.checks.filter((c) => c.status !== "PASS" && c.severity === "LOW").length,
    };

    await prisma.$transaction([
      prisma.checkResult.deleteMany({ where: { scanId } }),
      prisma.checkResult.createMany({
        data: ctx.checks.map((check) => ({
          scanId,
          websiteId: website.id,
          key: check.key,
          category: check.category,
          label: check.label,
          status: check.status,
          severity: check.severity ?? null,
          message: check.message,
          details: (check.details ?? {}) as Prisma.InputJsonValue,
        })),
      }),
    ]);

    // Issue synchronization with stable fingerprints (dedupe) + confidence/review.
    let newIssues = 0;
    const recommendations = analysis.recommendations;
    const actionable = actionableFindings(ctx.checks);
    const uniqueFingerprints = new Set<string>();
    const criticalCreated: { id: string; title: string }[] = [];
    let needsReviewCount = 0;

    for (const finding of actionable) {
      const fingerprint = issueFingerprint(finding.key, finding.affectedUrl ?? ctx.startUrl);
      if (uniqueFingerprints.has(fingerprint)) continue;
      uniqueFingerprints.add(fingerprint);

      const rec = recommendations[finding.key];
      const conf = confidenceForFinding(finding, ctx);
      if (conf.reviewStatus === "NEEDS_REVIEW") needsReviewCount += 1;
      const evidence: Prisma.InputJsonValue = {
        checkKey: finding.key,
        message: finding.message,
        details: (finding.details ?? {}) as Prisma.InputJsonValue,
        affectedUrl: finding.affectedUrl ?? null,
        scanId,
        detectedBy: "Nexelt Website Manager Agent scanner",
        confidence: conf,
      };

      const existing = await prisma.issue.findUnique({
        where: { websiteId_fingerprint: { websiteId: website.id, fingerprint } },
      });

      if (!existing) {
        const created = await prisma.issue.create({
          data: {
            websiteId: website.id,
            scanId,
            fingerprint,
            checkKey: finding.key,
            title: finding.label,
            description: finding.message,
            severity: finding.severity ?? "LOW",
            category: finding.category,
            affectedUrl: finding.affectedUrl ?? ctx.startUrl,
            evidence,
            screenshotPath: website.id ? screenshotRelativePath(scanId) : null,
            aiRecommendation: rec?.recommendation ?? null,
            aiRootCause: rec?.rootCause ?? null,
            status: "OPEN",
            reviewStatus: conf.reviewStatus,
            confidenceScore: conf.score,
            occurrenceCount: 1,
            lastConfirmedAt: conf.reviewStatus === "CONFIRMED" ? new Date() : null,
            detectedAt: new Date(),
            lastSeenAt: new Date(),
            events: {
              create: {
                type: "CREATED",
                message: `Issue detected by scanner (${analysis.mode === "ai" ? "AI-assisted" : "rule-based"} analysis, confidence ${conf.score}%).`,
                meta: { confidence: conf.score, reviewStatus: conf.reviewStatus } as Prisma.InputJsonValue,
              },
            },
          },
        });
        newIssues += 1;
        if (created.severity === "CRITICAL" && conf.reviewStatus === "CONFIRMED") {
          criticalCreated.push({ id: created.id, title: created.title });
          await prisma.notification.create({
            data: {
              type: "CRITICAL_ISSUE",
              severity: "CRITICAL",
              title: `Critical issue: ${created.title}`,
              message: `${website.name}: ${finding.message}`,
              websiteId: website.id,
              issueId: created.id,
            },
          });
        }
      } else if (existing.status === "FIXED") {
        const worsened = (finding.severity ?? "LOW") !== existing.severity;
        await prisma.issue.update({
          where: { id: existing.id },
          data: {
            status: "OPEN",
            scanId,
            severity: finding.severity ?? existing.severity,
            title: finding.label,
            description: finding.message,
            evidence,
            aiRecommendation: rec?.recommendation ?? existing.aiRecommendation,
            aiRootCause: rec?.rootCause ?? existing.aiRootCause,
            reviewStatus: conf.reviewStatus,
            confidenceScore: conf.score,
            occurrenceCount: { increment: 1 },
            regressionCount: worsened ? { increment: 1 } : undefined,
            lastSeenAt: new Date(),
            lastConfirmedAt: conf.reviewStatus === "CONFIRMED" ? new Date() : existing.lastConfirmedAt,
            fixedAt: null,
            events: {
              create: {
                type: "REOPENED",
                message: `Issue reappeared in a new scan and was reopened automatically (confidence ${conf.score}%).`,
                meta: { confidence: conf.score, reviewStatus: conf.reviewStatus } as Prisma.InputJsonValue,
              },
            },
          },
        });
      } else if (existing.status === "IGNORED") {
        await prisma.issue.update({
          where: { id: existing.id },
          data: { lastSeenAt: new Date(), evidence, occurrenceCount: { increment: 1 }, confidenceScore: conf.score, reviewStatus: conf.reviewStatus },
        });
      } else {
        const prevRank = ["LOW", "MEDIUM", "HIGH", "CRITICAL"].indexOf(existing.severity);
        const nextRank = ["LOW", "MEDIUM", "HIGH", "CRITICAL"].indexOf(finding.severity ?? existing.severity);
        const worsened = nextRank > prevRank;
        const improved = nextRank < prevRank;
        await prisma.issue.update({
          where: { id: existing.id },
          data: {
            scanId,
            severity: finding.severity ?? existing.severity,
            title: finding.label,
            description: finding.message,
            evidence,
            aiRecommendation: rec?.recommendation ?? existing.aiRecommendation,
            aiRootCause: rec?.rootCause ?? existing.aiRootCause,
            lastSeenAt: new Date(),
            occurrenceCount: { increment: 1 },
            confidenceScore: conf.score,
            reviewStatus: conf.reviewStatus,
            lastConfirmedAt: conf.reviewStatus === "CONFIRMED" ? new Date() : existing.lastConfirmedAt,
            regressionCount: worsened ? { increment: 1 } : undefined,
            events: worsened || improved ? {
              create: {
                type: worsened ? "WORSENED" : "IMPROVED",
                message: worsened
                  ? `Issue severity increased from ${existing.severity} to ${finding.severity ?? existing.severity}.`
                  : `Issue severity decreased from ${existing.severity} to ${finding.severity ?? existing.severity}.`,
              },
            } : undefined,
          },
        });
      }
    }

    const scanStatus = partial ? "PARTIAL" : "COMPLETED";
    const durationMs = Date.now() - started;
    const previous = await prisma.scan.findFirst({
      where: { websiteId: website.id, id: { not: scanId }, status: { in: ["COMPLETED", "PARTIAL"] } },
      orderBy: { createdAt: "desc" },
      select: { performanceScore: true, summary: true },
    });

    const comparison = await compareWithPreviousScan({
      websiteId: website.id,
      currentScanId: scanId,
      findings: ctx.checks,
      currentPerformanceScore: lighthouseData?.scores.performance ?? null,
      currentHealthScore: healthScore,
    });

    const previouslyDown = (previous?.summary as { confirmedDown?: boolean } | null)?.confirmedDown === true;
    const summary: Prisma.InputJsonValue = {
      confirmedDown: whatsappEnabled && homepageFailed,
      counts,
      severityCounts,
      categories: Array.from(new Set(ctx.checks.map((c) => c.category))),
      ai: {
        mode: analysis.mode,
        provider: analysis.provider,
        summary: analysis.summary,
        recurringPatterns: analysis.recurringPatterns,
        topPriorities: analysis.topPriorities,
        error: analysis.error ?? null,
      },
      comparison,
      review: { needsReview: needsReviewCount, totalActionable: actionable.length },
      technology: {
        configured: website.technology,
        detected: ctx.detectedTechnology ?? null,
        integrationUsed: Boolean(ctx.integrationData),
      },
      ssl: ctx.ssl ?? null,
      lighthouseAvailable: Boolean(lighthouseData?.available),
      partial,
      urls: context.startUrl,
    };

    const metrics: Prisma.InputJsonValue = {
      lighthouse: lighthouseData
        ? {
            scores: lighthouseData.scores,
            metrics: lighthouseData.metrics,
            audits: lighthouseData.audits,
            available: lighthouseData.available,
            error: lighthouseData.error ?? null,
          }
        : null,
      page: ctx.page
        ? {
            finalUrl: ctx.page.finalUrl,
            loadTimeMs: ctx.page.loadTimeMs,
            htmlBytes: ctx.page.htmlBytes,
            images: ctx.page.images.length,
            links: ctx.page.links.length,
            forms: ctx.page.forms.length,
            scriptErrors: ctx.page.scriptErrors.length,
            consoleErrors: ctx.page.consoleErrors.length,
            failedRequests: ctx.page.failedRequests.length,
            externalScriptHosts: ctx.page.externalScriptHosts,
          }
        : null,
      checks: counts,
    };

    await prisma.$transaction([
      prisma.scan.update({
        where: { id: scanId },
        data: {
          status: scanStatus,
          finishedAt: new Date(),
          durationMs,
          progress: 100,
          currentStep: partial ? "Completed with warnings" : "Completed",
          healthScore,
          summary,
          metrics,
          comparison: comparison as unknown as Prisma.InputJsonValue,
          aiValidation: {
            validatedAt: new Date().toISOString(),
            mode: analysis.mode,
            provider: analysis.provider,
            issueCount: actionable.length,
            hasEvidence: actionable.every((f) => Boolean(f.message)),
          } as unknown as Prisma.InputJsonValue,
          performanceScore: lighthouseData?.scores.performance ?? null,
          accessibilityScore: lighthouseData?.scores.accessibility ?? null,
          seoScore: lighthouseData?.scores.seo ?? null,
          bestPracticesScore: lighthouseData?.scores.bestPractices ?? null,
          lcpMs: lighthouseData?.metrics.lcpMs !== null && lighthouseData?.metrics.lcpMs !== undefined ? Math.round(lighthouseData.metrics.lcpMs) : null,
          cls: lighthouseData?.metrics.cls ?? null,
          inpMs: lighthouseData?.metrics.inpMs !== null && lighthouseData?.metrics.inpMs !== undefined ? Math.round(lighthouseData.metrics.inpMs) : null,
          ttfbMs: lighthouseData?.metrics.ttfbMs !== null && lighthouseData?.metrics.ttfbMs !== undefined ? Math.round(lighthouseData.metrics.ttfbMs) : null,
          pageLoadMs: lighthouseData?.metrics.pageLoadMs !== null && lighthouseData?.metrics.pageLoadMs !== undefined ? Math.round(lighthouseData.metrics.pageLoadMs) : null,
        },
      }),
      prisma.website.update({
        where: { id: website.id },
        data: {
          healthScore,
          status: homepageFailed
            ? "DOWN"
            : healthScore >= 85
              ? "HEALTHY"
              : healthScore >= 60
                ? "WARNING"
                : "CRITICAL",
          lastScanAt: new Date(),
          lastScanStatus: scanStatus,
          sslExpiresAt: ctx.ssl?.expiresAt ? new Date(ctx.ssl.expiresAt) : website.sslExpiresAt,
          responseTimeMs: homepageTimeMs,
          nextScanAt: nextScanFromFrequency(website.frequency, new Date(), { time: settings.scheduledScanTime, timezone: settings.scanTimezone }),
        },
      }),
    ]);

    await setProgress(scanId, 96, "Sending notifications", log);
    try {
      await notifyScanResults({
        website: {
          id: website.id,
          name: website.name,
          url: website.url,
          clientName: website.clientName,
          sslExpiresAt: ctx.ssl?.expiresAt ? new Date(ctx.ssl.expiresAt) : null,
        },
        scanId,
        status: scanStatus,
        healthScore,
        previousPerformance: previous?.performanceScore ?? null,
        performanceScore: lighthouseData?.scores.performance ?? null,
        criticalIssues: criticalCreated,
        counts: severityCounts,
        sslWarningDays: ctx.settings.sslWarningDays,
        siteDown: homepageFailed,
        whatsappEnabled,
        previouslyDown,
      });
    } catch (error) {
      log(`notification dispatch failed: ${error instanceof Error ? error.message : "unknown"}`);
    }

    if (needsReviewCount > 0) {
      await notify({
        type: "REVIEW_NEEDED",
        severity: "MEDIUM",
        title: `Review needed: ${website.name}`,
        message: `${needsReviewCount} finding(s) had low confidence and were sent to manual review.`,
        websiteId: website.id,
        dedupeHours: 6,
        metadata: { scanId, needsReviewCount },
      }).catch(() => undefined);
    }

    if (comparison.newIssues.length > 0 || comparison.resolvedIssues.length > 0 || comparison.performance.degraded) {
      await notify({
        type: "CHANGE_DETECTED",
        severity: comparison.performance.degraded ? "HIGH" : "LOW",
        title: `Scan changes: ${website.name}`,
        message: `${comparison.newIssues.length} new, ${comparison.resolvedIssues.length} resolved, ${comparison.recurringIssues.length} recurring issues.${comparison.performance.degraded ? " Performance degraded." : ""}`,
        websiteId: website.id,
        dedupeHours: 6,
        metadata: { scanId, comparison: { new: comparison.newIssues.length, resolved: comparison.resolvedIssues.length, recurring: comparison.recurringIssues.length } },
      }).catch(() => undefined);
    }

    await updateWebsiteBaseline(website.id).catch((err) => log(`baseline update failed: ${err instanceof Error ? err.message : "unknown"}`));

    await prisma.scan
      .update({
        where: { id: scanId },
        data: { progress: 100, currentStep: partial ? "Completed with warnings" : "Completed" },
      })
      .catch(() => undefined);

    return {
      scanId,
      status: scanStatus,
      healthScore,
      issueCount: actionable.length,
      newIssues,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown scan error";
    log(`FAILED: ${message}`);
    await prisma.scan
      .update({
        where: { id: scanId },
        data: {
          status: "FAILED",
          finishedAt: new Date(),
          durationMs: Date.now() - started,
          error: message,
          progress: 100,
          currentStep: "Failed",
        },
      })
      .catch(() => undefined);
    await prisma.website
      .update({ where: { id: website.id }, data: { lastScanStatus: "FAILED" } })
      .catch(() => undefined);

    await notify({
      type: "SCAN_FAILURE",
      severity: "HIGH",
      title: `Scan failed: ${website.name}`,
      message: `The automated scan failed: ${message}`,
      websiteId: website.id,
      dedupeHours: 1,
      metadata: { scanId },
    }).catch(() => undefined);

    // Mark this as a retryable failure for the worker (except final attempts,
    // which BullMQ handles via job.attemptsMade).
    if (jobAttempt < 3) throw error;
    return { scanId, status: "FAILED", healthScore: 0, issueCount: 0, newIssues: 0, error: message };
  }
}

export { absoluteStoragePath, screenshotRelativePath };

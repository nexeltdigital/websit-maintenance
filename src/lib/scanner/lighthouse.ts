import type { LaunchedChrome } from "chrome-launcher";
import { env } from "@/lib/env";
import { resolveChromePath } from "./browser";

export type LighthouseResult = {
  available: boolean;
  error?: string;
  scores: {
    performance: number | null;
    accessibility: number | null;
    seo: number | null;
    bestPractices: number | null;
  };
  metrics: {
    lcpMs: number | null;
    cls: number | null;
    inpMs: number | null;
    ttfbMs: number | null;
    pageLoadMs: number | null;
    tbtMs: number | null;
    speedIndexMs: number | null;
  };
  audits: {
    largeImages: { url: string; wastedBytes: number }[];
    unusedCssBytes: number;
    unusedJsBytes: number;
    renderBlocking: { url: string; wastedMs: number }[];
    compression: boolean | null;
    caching: boolean | null;
    optimizedImagesScore: number | null;
    mobileFriendly: boolean | null;
  };
  rawSummary: Record<string, unknown>;
};

function numeric(audit: unknown): number | null {
  const value = (audit as { numericValue?: unknown } | null)?.numericValue;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Run Lighthouse against a URL with a mobile profile. Chrome is launched by
 * chrome-launcher and always killed, even on timeout.
 */
export async function runLighthouse(url: string): Promise<LighthouseResult> {
  const unavailable = (error: string): LighthouseResult => ({
    available: false,
    error,
    scores: { performance: null, accessibility: null, seo: null, bestPractices: null },
    metrics: {
      lcpMs: null,
      cls: null,
      inpMs: null,
      ttfbMs: null,
      pageLoadMs: null,
      tbtMs: null,
      speedIndexMs: null,
    },
    audits: {
      largeImages: [],
      unusedCssBytes: 0,
      unusedJsBytes: 0,
      renderBlocking: [],
      compression: null,
      caching: null,
      optimizedImagesScore: null,
      mobileFriendly: null,
    },
    rawSummary: { error },
  });

  if (!env.scan.lighthouseEnabled) return unavailable("Lighthouse is disabled by configuration");

  const chromePath = resolveChromePath();
  if (!chromePath) return unavailable("No Chrome executable found for Lighthouse");

  let chrome: LaunchedChrome | undefined;
  try {
    // Lighthouse and chrome-launcher are ESM-only. Import them lazily (never
    // at module load) so hosts that cannot initialize Node's stdin socket
    // (Hostinger/lsnode returns `open EEXIST`) are unaffected when Lighthouse
    // is disabled. A native dynamic import also keeps them as ESM in both
    // Next.js and the standalone worker.
    const [{ default: lighthouse }, chromeLauncher] = await Promise.all([
      import("lighthouse"),
      import("chrome-launcher"),
    ]);

    chrome = await chromeLauncher.launch({
      chromePath,
      chromeFlags: [
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu",
        "--disable-dev-shm-usage",
        "--ignore-certificate-errors",
        "--disable-extensions",
      ],
    });

    const result = await Promise.race([
      lighthouse(url, {
        port: chrome.port,
        output: "json",
        logLevel: "error",
        onlyCategories: ["performance", "accessibility", "seo", "best-practices"],
        formFactor: "mobile",
        screenEmulation: {
          mobile: true,
          width: 412,
          height: 823,
          deviceScaleFactor: 1.75,
          disabled: false,
        },
        throttling: {
          rttMs: 150,
          throughputKbps: 1638.4,
          requestLatencyMs: 562.5,
          downloadThroughputKbps: 1474.56,
          uploadThroughputKbps: 675,
          cpuSlowdownMultiplier: 4,
        },
      }),
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error(`Lighthouse timed out after ${env.scan.lighthouseTimeoutMs}ms`)),
          env.scan.lighthouseTimeoutMs
        )
      ),
    ]);

    if (!result || !("lhr" in result)) return unavailable("Lighthouse returned no report");
    const lhr = result.lhr;
    const catScore = (id: string): number | null => {
      const score = lhr.categories[id]?.score;
      return typeof score === "number" ? Math.round(score * 100) : null;
    };

    const largeImages = (
      (lhr.audits["uses-optimized-images"]?.details as { items?: unknown[] } | undefined)?.items ?? []
    )
      .map((item) => {
        const row = item as { url?: string; wastedBytes?: number };
        return { url: row.url ?? "", wastedBytes: row.wastedBytes ?? 0 };
      })
      .filter((item) => item.url)
      .slice(0, 15);

    const renderBlocking = (
      (lhr.audits["render-blocking-resources"]?.details as { items?: unknown[] } | undefined)?.items ??
      []
    )
      .map((item) => {
        const row = item as { url?: string; wastedMs?: number };
        return { url: row.url ?? "", wastedMs: row.wastedMs ?? 0 };
      })
      .slice(0, 15);

    const unusedCss = lhr.audits["unused-css-rules"]?.details as
      | { overallSavingsBytes?: number }
      | undefined;
    const unusedJs = lhr.audits["unused-javascript"]?.details as
      | { overallSavingsBytes?: number }
      | undefined;

    const metricsItem = (
      lhr.audits["metrics"]?.details as
        | { items?: { observedLoad?: number; interactive?: number }[] }
        | undefined
    )?.items?.[0];

    const inpAudit =
      numeric(lhr.audits["interaction-to-next-paint"]) ??
      numeric(lhr.audits["experimental-interaction-to-next-paint"]) ??
      (() => {
        const metricsData = lhr.audits["metrics"]?.details as
          | { items?: { interactionToNextPaint?: number }[] }
          | undefined;
        const value = metricsData?.items?.[0]?.interactionToNextPaint;
        return typeof value === "number" ? value : null;
      })();

    return {
      available: true,
      scores: {
        performance: catScore("performance"),
        accessibility: catScore("accessibility"),
        seo: catScore("seo"),
        bestPractices: catScore("best-practices"),
      },
      metrics: {
        lcpMs: numeric(lhr.audits["largest-contentful-paint"]),
        cls: numeric(lhr.audits["cumulative-layout-shift"]),
        inpMs: inpAudit,
        ttfbMs: numeric(lhr.audits["server-response-time"]),
        pageLoadMs: metricsItem?.observedLoad ?? null,
        tbtMs: numeric(lhr.audits["total-blocking-time"]),
        speedIndexMs: numeric(lhr.audits["speed-index"]),
      },
      audits: {
        largeImages,
        unusedCssBytes: unusedCss?.overallSavingsBytes ?? 0,
        unusedJsBytes: unusedJs?.overallSavingsBytes ?? 0,
        renderBlocking,
        compression:
          typeof lhr.audits["uses-text-compression"]?.score === "number"
            ? lhr.audits["uses-text-compression"].score >= 1
            : null,
        caching:
          typeof lhr.audits["uses-long-cache-ttl"]?.score === "number"
            ? lhr.audits["uses-long-cache-ttl"].score >= 1
            : null,
        optimizedImagesScore:
          typeof lhr.audits["uses-optimized-images"]?.score === "number"
            ? Math.round((lhr.audits["uses-optimized-images"].score ?? 0) * 100)
            : null,
        mobileFriendly:
          typeof lhr.audits["viewport"]?.score === "number" ? lhr.audits["viewport"].score >= 1 : null,
      },
      rawSummary: {
        lighthouseVersion: lhr.lighthouseVersion,
        fetchTime: lhr.fetchTime,
        finalUrl: lhr.finalDisplayedUrl,
        totalByteWeight: numeric(lhr.audits["total-byte-weight"]),
        domSize: numeric(lhr.audits["dom-size"]),
        opportunities: Object.values(lhr.audits)
          .filter((a) => a.details && "overallSavingsMs" in a.details)
          .slice(0, 20)
          .map((a) => ({ id: a.id, title: a.title, score: a.score })),
      },
    };
  } catch (error) {
    return unavailable(error instanceof Error ? error.message : "Lighthouse failed");
  } finally {
    try {
      await chrome?.kill();
    } catch {
      // ignore
    }
  }
}

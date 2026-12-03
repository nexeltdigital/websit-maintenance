import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser } from "playwright-core";
import { env } from "@/lib/env";
import type { PageSnapshot } from "./types";

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];

function findPlaywrightChromium(): string | undefined {
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    "/ms-playwright",
    path.join(process.env.HOME ?? "", ".cache", "ms-playwright"),
  ].filter((v): v is string => Boolean(v));
  for (const root of roots) {
    try {
      for (const entry of fs.readdirSync(root)) {
        if (!entry.startsWith("chromium")) continue;
        for (const bin of [
          "chrome-linux/chrome",
          "chrome-linux64/chrome",
          "chrome-mac/Chromium.app/Contents/MacOS/Chromium",
          "chrome-win/chrome.exe",
        ]) {
          const candidate = path.join(root, entry, bin);
          if (fs.existsSync(candidate)) return candidate;
        }
      }
    } catch {}
  }
  return undefined;
}

export function resolveChromePath(): string | undefined {
  for (const candidate of CHROME_CANDIDATES) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return findPlaywrightChromium();
}

function isBlockedBrowserHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return true;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0)/.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  if (host === "::1" || host.startsWith("[::1]")) return true;
  return false;
}

export type BrowserOptions = {
  timeoutMs: number;
  screenshotPath?: string;
};

/**
 * Visit a page with Playwright, capture runtime errors, DOM metadata, links,
 * forms and a screenshot. Requests to obvious internal hosts are blocked.
 */
export async function collectPageSnapshot(
  startUrl: string,
  options: BrowserOptions
): Promise<{ snapshot: PageSnapshot; screenshot?: Buffer }> {
  const executablePath = resolveChromePath();
  if (!executablePath) {
    throw new Error("No Chrome/Edge executable found. Set CHROME_PATH in .env");
  }

  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: [
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
        "--disable-background-networking",
        "--disable-sync",
        "--no-first-run",
        "--ignore-certificate-errors",
      ],
    });

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36 Nexelt Website Manager Agent-Monitor/1.0",
      ignoreHTTPSErrors: true,
      acceptDownloads: false,
    });

    // tsx (esbuild) injects a `__name` helper into functions for name
    // preservation. Playwright serialises page.evaluate callbacks and runs
    // them in the browser, where that helper does not exist. Providing a
    // pass-through implementation keeps the serialised callbacks working.
    await context.addInitScript(() => {
      const scope = globalThis as typeof globalThis & { __name?: (fn: unknown) => unknown };
      if (typeof scope.__name !== "function") scope.__name = (fn: unknown) => fn;
    });

    await context.route("**/*", async (route) => {
      try {
        const requestUrl = new URL(route.request().url());
        if (!["http:", "https:"].includes(requestUrl.protocol)) {
          await route.abort();
          return;
        }
        if (isBlockedBrowserHost(requestUrl.hostname)) {
          await route.abort("blockedbyclient");
          return;
        }
        const resourceType = route.request().resourceType();
        if (["media", "font"].includes(resourceType)) {
          // Fonts and media are not needed for maintenance audits.
          await route.abort();
          return;
        }
        await route.continue();
      } catch {
        await route.abort().catch(() => undefined);
      }
    });

    const page = await context.newPage();
    const scriptErrors: string[] = [];
    const consoleErrors: string[] = [];
    const failedRequests: { url: string; error: string }[] = [];

    page.on("pageerror", (err) => {
      scriptErrors.push(err.message.slice(0, 500));
    });
    page.on("console", (msg) => {
      if (msg.type() === "error" && consoleErrors.length < 30) {
        const text = msg.text();
        if (!text.toLowerCase().includes("favicon")) consoleErrors.push(text.slice(0, 500));
      }
    });
    page.on("requestfailed", (request) => {
      if (failedRequests.length < 40) {
        failedRequests.push({
          url: request.url(),
          error: request.failure()?.errorText ?? "request failed",
        });
      }
    });

    const started = Date.now();
    const response = await page.goto(startUrl, {
      waitUntil: "domcontentloaded",
      timeout: options.timeoutMs,
    });
    await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => undefined);
    await page.waitForTimeout(1200);

    const data = await page.evaluate(() => {
      const absolute = (value: string | null): string => {
        if (!value) return "";
        try {
          return new URL(value, document.baseURI).toString();
        } catch {
          return value;
        }
      };

      const images = Array.from(document.images).map((img) => ({
        src: absolute(img.currentSrc || img.src),
        alt: img.hasAttribute("alt") ? img.getAttribute("alt") ?? "" : null,
      }));

      const links = Array.from(document.querySelectorAll("a[href]"))
        .map((a) => {
          const href = a.getAttribute("href") ?? "";
          return {
            href: absolute(href),
            text: (a.textContent ?? "").trim().slice(0, 120),
          };
        })
        .filter((l) => /^https?:\/\//i.test(l.href));

      const forms = Array.from(document.querySelectorAll("form")).map((form) => ({
        action: absolute(form.getAttribute("action") || document.baseURI),
        method: (form.getAttribute("method") || "get").toUpperCase(),
        inputs: form.querySelectorAll("input, textarea, select").length,
        external: false,
      }));

      const stylesheets = Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map((el) =>
        absolute(el.getAttribute("href"))
      );
      const scripts = Array.from(document.querySelectorAll("script[src]")).map((el) =>
        absolute(el.getAttribute("src"))
      );

      const ids = Array.from(document.querySelectorAll("[id]")).map((el) => el.id);
      const counts = new Map<string, number>();
      for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
      const duplicateIds = Array.from(counts.entries())
        .filter(([, count]) => count > 1)
        .map(([id]) => id)
        .slice(0, 20);

      const metaRefresh = document.querySelector('meta[http-equiv="refresh" i]')?.getAttribute("content") ?? null;

      let inlineRedirect: string | null = null;
      const inlineText = Array.from(document.querySelectorAll("script:not([src])"))
        .map((s) => s.textContent ?? "")
        .join("\n");
      const redirectMatch = inlineText.match(/(?:window\.)?location(?:\.href)?\s*=\s*["'](https?:\/\/[^"']+)["']/i) ||
        inlineText.match(/window\.location\.replace\(\s*["'](https?:\/\/[^"']+)["']\s*\)/i);
      if (redirectMatch) inlineRedirect = redirectMatch[1];

      const externalScriptHosts = Array.from(
        new Set(
          scripts
            .filter((src) => {
              try {
                return new URL(src).origin !== window.location.origin;
              } catch {
                return false;
              }
            })
            .map((src) => {
              try {
                return new URL(src).host;
              } catch {
                return src;
              }
            })
        )
      ).slice(0, 20);

      return {
        title: document.title ?? "",
        metaDescription:
          document.querySelector('meta[name="description" i]')?.getAttribute("content") ?? "",
        canonical: absolute(document.querySelector('link[rel="canonical" i]')?.getAttribute("href") ?? ""),
        lang: document.documentElement.getAttribute("lang") ?? "",
        h1: Array.from(document.querySelectorAll("h1")).map((h) => (h.textContent ?? "").trim()).slice(0, 10),
        images,
        links,
        forms,
        stylesheets,
        scripts,
        metaRefresh,
        inlineRedirect,
        hasViewport: Boolean(document.querySelector('meta[name="viewport" i]')),
        hasFaviconLink: Boolean(document.querySelector('link[rel~="icon" i]')),
        htmlBytes: document.documentElement.outerHTML.length,
        duplicateIds,
        externalScriptHosts,
        doctype: document.doctype ? document.doctype.name : "",
      };
    });

    let screenshot: Buffer | undefined;
    if (options.screenshotPath) {
      fs.mkdirSync(path.dirname(options.screenshotPath), { recursive: true });
      screenshot = await page.screenshot({ type: "jpeg", quality: 68, fullPage: false });
      fs.writeFileSync(options.screenshotPath, screenshot);
    }

    const finalUrl = page.url();
    const origin = new URL(finalUrl).origin;

    const snapshot: PageSnapshot = {
      url: startUrl,
      finalUrl,
      status: response?.status() ?? 0,
      title: data.title,
      metaDescription: data.metaDescription,
      canonical: data.canonical,
      lang: data.lang,
      h1: data.h1,
      images: data.images,
      links: data.links.map((link) => ({
        ...link,
        internal: link.href.startsWith(origin),
      })),
      forms: data.forms.map((form) => ({
        ...form,
        external: !form.action.startsWith(origin),
      })),
      scriptErrors: [...new Set(scriptErrors)],
      consoleErrors: [...new Set(consoleErrors)],
      failedRequests,
      stylesheets: data.stylesheets,
      scripts: data.scripts,
      metaRefresh: data.metaRefresh,
      inlineRedirect: data.inlineRedirect,
      hasViewport: data.hasViewport,
      hasFaviconLink: data.hasFaviconLink,
      htmlBytes: data.htmlBytes,
      loadTimeMs: Date.now() - started,
      duplicateIds: data.duplicateIds,
      externalScriptHosts: data.externalScriptHosts,
      linksToExternalFromScript: [],
    };

    return { snapshot, screenshot };
  } finally {
    await browser?.close().catch(() => undefined);
  }
}

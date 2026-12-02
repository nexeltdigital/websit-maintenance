import tls from "node:tls";
import dns from "node:dns/promises";
import { env } from "@/lib/env";
import { safeFetch, type FetchResult } from "./http";
import { fail, info, pass, skip, warn, type ScanContext, type SslInfo } from "./types";

const SECURITY_HEADERS: { name: string; label: string; severity: "LOW" | "MEDIUM" | "HIGH" }[] = [
  { name: "strict-transport-security", label: "HSTS", severity: "MEDIUM" },
  { name: "content-security-policy", label: "Content-Security-Policy", severity: "MEDIUM" },
  { name: "x-frame-options", label: "X-Frame-Options", severity: "LOW" },
  { name: "x-content-type-options", label: "X-Content-Type-Options", severity: "LOW" },
  { name: "referrer-policy", label: "Referrer-Policy", severity: "LOW" },
  { name: "permissions-policy", label: "Permissions-Policy", severity: "LOW" },
];

export async function checkDns(ctx: ScanContext): Promise<void> {
  try {
    const records = await dns.lookup(ctx.host, { all: true, verbatim: true });
    if (records.length === 0) {
      fail(ctx, "dns.resolution", "availability", "DNS resolution", "No DNS records found for the website hostname.", "CRITICAL", {
        host: ctx.host,
      });
      return;
    }
    pass(ctx, "dns.resolution", "availability", "DNS resolution", "Hostname resolves successfully.", {
      host: ctx.host,
      records: records.map((r) => ({ address: r.address, family: r.family })),
    });
  } catch (error) {
    fail(
      ctx,
      "dns.resolution",
      "availability",
      "DNS resolution",
      "DNS resolution failed. Visitors cannot reach this website.",
      "CRITICAL",
      { host: ctx.host, error: error instanceof Error ? error.message : "unknown error" }
    );
  }
}

function statusSeverity(status: number): "CRITICAL" | "HIGH" | "MEDIUM" {
  if (status === 0) return "CRITICAL";
  if (status >= 500) return "CRITICAL";
  if (status === 404 || status === 410) return "CRITICAL";
  if (status === 401 || status === 403) return "HIGH";
  return "HIGH";
}

export async function checkAvailability(ctx: ScanContext, home: FetchResult): Promise<void> {
  if (home.error) {
    fail(
      ctx,
      "availability.homepage",
      "availability",
      "Homepage availability",
      `The homepage could not be loaded: ${home.error}`,
      "CRITICAL",
      { url: ctx.startUrl, error: home.error, responseTimeMs: home.timeMs },
      ctx.startUrl
    );
  } else if (home.status >= 400) {
    fail(
      ctx,
      "availability.homepage",
      "availability",
      "Homepage HTTP status",
      `The homepage returned HTTP ${home.status} ${home.statusText}. Visitors see an error page.`,
      statusSeverity(home.status),
      { url: home.finalUrl, status: home.status, statusText: home.statusText },
      ctx.startUrl
    );
  } else {
    pass(ctx, "availability.homepage", "availability", "Homepage availability", `Homepage responded with HTTP ${home.status}.`, {
      url: home.finalUrl,
      status: home.status,
      responseTimeMs: home.timeMs,
    });
  }

  const rtt = home.timeMs;
  if (home.error || rtt <= 0) return;
  if (rtt > 6000) {
    fail(
      ctx,
      "performance.response_time",
      "performance",
      "Homepage response time",
      `The homepage took ${(rtt / 1000).toFixed(1)} seconds to respond. This is far above the recommended 2.5 seconds.`,
      "HIGH",
      { responseTimeMs: rtt, thresholdMs: 6000 },
      ctx.startUrl
    );
  } else if (rtt > 2500) {
    warn(
      ctx,
      "performance.response_time",
      "performance",
      "Homepage response time",
      `The homepage took ${(rtt / 1000).toFixed(1)} seconds to respond. Aim for under 2.5 seconds.`,
      "MEDIUM",
      { responseTimeMs: rtt, thresholdMs: 2500 },
      ctx.startUrl
    );
  } else {
    pass(ctx, "performance.response_time", "performance", "Homepage response time", `Responded in ${rtt} ms.`, {
      responseTimeMs: rtt,
    });
  }
}

export async function checkSsl(ctx: ScanContext): Promise<SslInfo> {
  const url = new URL(ctx.startUrl);
  if (url.protocol !== "https:") {
    skip(ctx, "security.ssl", "security", "SSL certificate", "SSL checks require HTTPS. This website is configured over HTTP.");
    return { valid: false, authorized: false, expiresAt: null, daysRemaining: null, error: "Not HTTPS" };
  }

  const result = await new Promise<SslInfo>((resolve) => {
    let settled = false;
    let socket: tls.TLSSocket | null = null;
    const finish = (value: SslInfo) => {
      if (settled) return;
      settled = true;
      socket?.destroy();
      resolve(value);
    };

    const client = tls.connect(
      {
        host: ctx.host,
        port: 443,
        servername: ctx.host,
        rejectUnauthorized: false,
        timeout: 12000,
      },
      () => {
        try {
          const cert = client.getPeerCertificate();
          if (!cert || Object.keys(cert).length === 0) {
            finish({ valid: false, authorized: client.authorized, expiresAt: null, daysRemaining: null, error: "No certificate returned" });
            return;
          }
          const validTo = cert.valid_to ? new Date(cert.valid_to) : null;
          const daysRemaining = validTo
            ? Math.floor((validTo.getTime() - Date.now()) / 86_400_000)
            : null;
          const issuer = cert.issuer?.O || cert.issuer?.CN || "Unknown issuer";
          finish({
            valid: true,
            authorized: client.authorized,
            expiresAt: validTo ? validTo.toISOString() : null,
            daysRemaining,
            issuer,
            subject: cert.subject?.CN ?? ctx.host,
            protocol: client.getProtocol() ?? undefined,
            error: client.authorizationError ? String(client.authorizationError) : undefined,
          });
        } catch (error) {
          finish({
            valid: false,
            authorized: false,
            expiresAt: null,
            daysRemaining: null,
            error: error instanceof Error ? error.message : "Certificate error",
          });
        }
      }
    );

    socket = client;
    client.on("error", (error) => {
      finish({ valid: false, authorized: false, expiresAt: null, daysRemaining: null, error: error.message });
    });
    client.on("timeout", () => {
      finish({ valid: false, authorized: false, expiresAt: null, daysRemaining: null, error: "TLS connection timed out" });
    });
  });

  if (!result.valid) {
    fail(
      ctx,
      "security.ssl",
      "security",
      "SSL certificate",
      `The SSL certificate could not be validated: ${result.error ?? "unknown TLS error"}`,
      "CRITICAL",
      result
    );
    return result;
  }

  if (!result.authorized) {
    fail(
      ctx,
      "security.ssl",
      "security",
      "SSL certificate",
      `The SSL certificate is not trusted by browsers${result.error ? ` (${result.error})` : ""}. Visitors will see a security warning.`,
      "CRITICAL",
      result
    );
  } else if (result.daysRemaining !== null && result.daysRemaining < 0) {
    fail(ctx, "security.ssl", "security", "SSL certificate", "The SSL certificate has expired.", "CRITICAL", result);
  } else if (result.daysRemaining !== null && result.daysRemaining <= ctx.settings.sslWarningDays) {
    warn(
      ctx,
      "security.ssl",
      "security",
      "SSL certificate expiry",
      `The SSL certificate expires in ${result.daysRemaining} day(s) on ${result.expiresAt ? new Date(result.expiresAt).toISOString().slice(0, 10) : "an unknown date"}.`,
      "HIGH",
      result
    );
  } else {
    pass(
      ctx,
      "security.ssl",
      "security",
      "SSL certificate",
      `Certificate is valid and expires in ${result.daysRemaining ?? "?"} days (${result.issuer ?? "unknown issuer"}).`,
      result
    );
  }
  return result;
}

export async function checkRedirects(ctx: ScanContext, home: FetchResult): Promise<void> {
  if (home.error) {
    skip(ctx, "seo.redirects", "seo", "Redirect configuration", "Redirects could not be evaluated because the homepage did not load.");
    return;
  }

  const host = new URL(ctx.startUrl).hostname.replace(/^www\./, "");
  const finalHost = (() => {
    try {
      return new URL(home.finalUrl).hostname.replace(/^www\./, "");
    } catch {
      return host;
    }
  })();

  if (home.redirects.length === 0) {
    pass(ctx, "seo.redirects", "seo", "Redirect configuration", "No redirects on the homepage.");
    return;
  }

  const chain = home.redirects.map((r) => ({ from: r.from, to: r.to, status: r.status }));
  if (finalHost !== host) {
    warn(
      ctx,
      "seo.redirects",
      "seo",
      "Cross-domain redirect",
      `The homepage redirects to a different domain: ${home.finalUrl}. Verify this is intentional.`,
      "HIGH",
      { redirects: chain, finalUrl: home.finalUrl },
      ctx.startUrl
    );
  } else if (home.redirects.length > 2) {
    warn(
      ctx,
      "seo.redirects",
      "seo",
      "Redirect chain",
      `The homepage uses ${home.redirects.length} redirects before loading. Reduce the chain to a single redirect.`,
      "MEDIUM",
      { redirects: chain }
    );
  } else {
    const secureUpgrade = new URL(ctx.startUrl).protocol === "http:" && new URL(home.finalUrl).protocol === "https:";
    info(
      ctx,
      "seo.redirects",
      "seo",
      "Redirect configuration",
      secureUpgrade ? "HTTP correctly redirects to HTTPS." : `Homepage redirects to ${home.finalUrl}.`,
      { redirects: chain, finalUrl: home.finalUrl }
    );
  }
}

export async function checkCrawlFiles(ctx: ScanContext): Promise<void> {
  const [robots, sitemap, wpSitemap, favicon] = await Promise.all([
    safeFetch(`${ctx.origin}/robots.txt`, { timeoutMs: 15000, maxBytes: 200_000 }),
    safeFetch(`${ctx.origin}/sitemap.xml`, { timeoutMs: 15000, maxBytes: 500_000 }),
    safeFetch(`${ctx.origin}/wp-sitemap.xml`, { timeoutMs: 15000, maxBytes: 500_000 }),
    safeFetch(`${ctx.origin}/favicon.ico`, { method: "HEAD", timeoutMs: 15000 }),
  ]);

  const robotsOk = robots.status >= 200 && robots.status < 300;
  if (robotsOk) {
    pass(ctx, "seo.robots", "seo", "robots.txt", "robots.txt is available.", { status: robots.status });
  } else {
    warn(
      ctx,
      "seo.robots",
      "seo",
      "Missing robots.txt",
      `robots.txt returned HTTP ${robots.status || "error"}. Search engine directives may be missing.`,
      "LOW",
      { status: robots.status, error: robots.error }
    );
  }

  const isXml = (body: string) => /<urlset|<sitemapindex/i.test(body);
  let sitemapStatus = sitemap.status;
  let sitemapFound = sitemapStatus >= 200 && sitemapStatus < 300 && isXml(sitemap.body);
  if (!sitemapFound && wpSitemap.status >= 200 && wpSitemap.status < 300 && isXml(wpSitemap.body)) {
    sitemapFound = true;
    sitemapStatus = wpSitemap.status;
  }
  if (sitemapFound) {
    pass(ctx, "seo.sitemap", "seo", "XML sitemap", "A valid XML sitemap is available.", {
      url: sitemapStatus === wpSitemap.status ? `${ctx.origin}/wp-sitemap.xml` : `${ctx.origin}/sitemap.xml`,
    });
  } else if (sitemapStatus >= 200 && sitemapStatus < 300) {
    warn(
      ctx,
      "seo.sitemap",
      "seo",
      "Sitemap looks invalid",
      "A response was returned at /sitemap.xml but it does not appear to be a valid XML sitemap.",
      "LOW",
      { status: sitemapStatus }
    );
  } else {
    warn(
      ctx,
      "seo.sitemap",
      "seo",
      "Missing XML sitemap",
      `No sitemap was found at /sitemap.xml or /wp-sitemap.xml (HTTP ${sitemapStatus || "error"}).`,
      "LOW",
      { status: sitemapStatus, wpStatus: wpSitemap.status }
    );
  }

  const faviconOk =
    favicon.status >= 200 && favicon.status < 300 ||
    Boolean(ctx.page?.hasFaviconLink);
  if (faviconOk) {
    pass(ctx, "seo.favicon", "seo", "Favicon", "A favicon is present.");
  } else {
    warn(
      ctx,
      "seo.favicon",
      "seo",
      "Missing favicon",
      `No favicon was found at /favicon.ico and the homepage has no icon link (HTTP ${favicon.status || "error"}).`,
      "LOW",
      { status: favicon.status }
    );
  }

  if (robotsOk) {
    const sitemapInRobots = /^\s*sitemap:\s*\S+/im.test(robots.body);
    info(ctx, "seo.robots_sitemap_ref", "seo", "Sitemap discovery", sitemapInRobots ? "robots.txt references a sitemap." : "robots.txt does not reference a sitemap.", {
      referenced: sitemapInRobots,
    });
  }
}

export async function checkSecurityHeaders(ctx: ScanContext, home: FetchResult): Promise<void> {
  if (home.error) {
    skip(ctx, "security.headers", "security", "Security headers", "Security headers could not be checked because the homepage did not load.");
    return;
  }

  const present: string[] = [];
  const missing: { name: string; severity: string }[] = [];
  for (const header of SECURITY_HEADERS) {
    const value = home.headers.get(header.name);
    if (value && value.trim()) present.push(header.label);
    else missing.push({ name: header.label, severity: header.severity });
  }

  if (missing.length === 0) {
    pass(ctx, "security.headers", "security", "Security headers", "All recommended security headers are present.", { present });
    return;
  }

  const severity = missing.some((m) => m.severity === "MEDIUM") ? "MEDIUM" : "LOW";
  warn(
    ctx,
    "security.headers",
    "security",
    "Missing security headers",
    `Missing ${missing.length} recommended security header(s): ${missing.map((m) => m.name).join(", ")}.`,
    severity,
    { present, missing: missing.map((m) => m.name) },
    ctx.startUrl
  );

  // Expose each missing header in evidence but keep one aggregated issue.
  ctx.checks.push({
    key: "security.headers.info",
    category: "security",
    label: "Security header inventory",
    status: "INFO",
    message: `Present: ${present.length ? present.join(", ") : "none"}. Missing: ${missing.map((m) => m.name).join(", ")}.`,
    details: { present, missing: missing.map((m) => m.name) },
  });
}

export async function checkSoft404(ctx: ScanContext): Promise<void> {
  const probe = `${ctx.origin}/nexelt-website-manager-agent-not-found-${Date.now().toString(36)}`;
  const response = await safeFetch(probe, { timeoutMs: 15000, maxBytes: 50_000 });
  if (response.status === 404 || response.status === 410) {
    pass(ctx, "seo.404_handling", "seo", "404 handling", "Unknown pages correctly return HTTP 404.");
  } else if (response.status >= 200 && response.status < 300) {
    warn(
      ctx,
      "seo.404_handling",
      "seo",
      "Soft 404 response",
      "A non-existent page returns HTTP 200 instead of 404. This can cause search engines to index broken URLs.",
      "MEDIUM",
      { probeUrl: probe, status: response.status },
      probe
    );
  } else {
    info(ctx, "seo.404_handling", "seo", "404 handling", `Unknown pages returned HTTP ${response.status || "error"}.`, {
      status: response.status,
    });
  }
}

export async function checkBrokenLinks(ctx: ScanContext): Promise<void> {
  const links = ctx.page?.links ?? [];
  if (links.length === 0) {
    skip(ctx, "links.broken", "links", "Broken links", "No hyperlinks were discovered to test.");
    return;
  }

  const seen = new Set<string>();
  const startPath = new URL(ctx.startUrl);
  const candidates = links
    .filter((link) => {
      try {
        const url = new URL(link.href);
        if (url.origin === startPath.origin && url.pathname === startPath.pathname && url.search === startPath.search) return false;
        url.hash = "";
        const key = url.toString();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      } catch {
        return false;
      }
    })
    .sort((a, b) => Number(b.internal) - Number(a.internal))
    .slice(0, env.scan.maxLinks);

  const results: { url: string; status: number; ok: boolean; internal: boolean; error?: string }[] = [];
  let checked = 0;

  const workerCount = 3;
  let cursor = 0;
  async function worker() {
    while (cursor < candidates.length) {
      const link = candidates[cursor++];
      const method = link.internal ? "HEAD" : "HEAD";
      let response = await safeFetch(link.href, {
        method,
        timeoutMs: 20000,
        maxBytes: 40_000,
        readBody: false,
        maxRedirects: 4,
      });
      // Some hosts reject HEAD; retry once with GET (body not read).
      if (response.status === 405 || response.status === 501 || response.status === 0) {
        response = await safeFetch(link.href, {
          method: "GET",
          timeoutMs: 20000,
          maxBytes: 40_000,
          readBody: false,
          maxRedirects: 4,
        });
      }
      checked += 1;
      const ok = response.status >= 200 && response.status < 400;
      results.push({
        url: link.href,
        status: response.status,
        ok,
        internal: link.internal,
        error: response.error,
      });
      if (!ok) {
        const code = response.status;
        const label = code > 0 ? `HTTP ${code}` : response.error ?? "connection failed";
        const kind = link.internal ? "internal" : "external";
        fail(
          ctx,
          `links.broken.${kind}`,
          "links",
          kind === "internal" ? "Broken internal link" : "Broken external link",
          `The ${kind} link ${link.href} is broken (${label}).`,
          kind === "internal" ? "HIGH" : "MEDIUM",
          {
            url: link.href,
            status: code,
            error: response.error,
            anchorText: link.text,
          },
          link.href
        );
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(workerCount, candidates.length) }, worker));

  const brokenInternal = results.filter((r) => !r.ok && r.internal).length;
  const brokenExternal = results.filter((r) => !r.ok && !r.internal).length;
  const okCount = results.filter((r) => r.ok).length;

  if (brokenInternal + brokenExternal === 0) {
    pass(
      ctx,
      "links.broken",
      "links",
      "Broken links",
      `All ${results.length} tested links responded successfully (${checked} checked).`,
      { checked: results.length, internal: results.filter((r) => r.internal).length, external: results.filter((r) => !r.internal).length }
    );
  } else {
    info(
      ctx,
      "links.broken.summary",
      "links",
      "Link check summary",
      `${okCount} links OK, ${brokenInternal} broken internal, ${brokenExternal} broken external.`,
      { checked: results.length }
    );
  }
}

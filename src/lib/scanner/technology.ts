import { hmacSha256, timingSafeEqual, decryptSecret } from "@/lib/crypto";
import { env } from "@/lib/env";
import { safeFetch, type FetchResult } from "./http";
import {
  errorFinding,
  fail,
  info,
  pass,
  skip,
  warn,
  type ScanContext,
} from "./types";

const WP_PLUGIN_RE = /\/wp-content\/plugins\/([a-z0-9-_]+)\/[^"'\s>]*?(?:\?ver=([\d.]+))?/gi;
const WP_THEME_RE = /\/wp-content\/themes\/([a-z0-9-_]+)\/[^"'\s>]*?(?:\?ver=([\d.]+))?/gi;

type PluginInfo = { slug: string; version: string | null; source: string };

type Advisory = {
  plugin: string;
  affectedBelow: string;
  severity: "CRITICAL" | "HIGH" | "MEDIUM";
  title: string;
  reference: string;
};

/**
 * A deliberately small, curated advisory list. It is not a replacement for a
 * vulnerability feed; matches are reported as "possible" and require review.
 */
const CURATED_ADVISORIES: Advisory[] = [
  {
    plugin: "wp-file-manager",
    affectedBelow: "6.9",
    severity: "CRITICAL",
    title: "Arbitrary file upload vulnerability in File Manager",
    reference: "CVE-2020-25213",
  },
  {
    plugin: "duplicator",
    affectedBelow: "1.3.28",
    severity: "HIGH",
    title: "Unauthenticated file download / path traversal in Duplicator",
    reference: "CVE-2020-11738",
  },
  {
    plugin: "elementor",
    affectedBelow: "3.6.3",
    severity: "HIGH",
    title: "Authorization bypass in Elementor",
    reference: "CVE-2022-1329",
  },
];

function versionLower(a: string, b: string): boolean {
  const pa = a.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const length = Math.max(pa.length, pb.length);
  for (let i = 0; i < length; i++) {
    if ((pa[i] ?? 0) < (pb[i] ?? 0)) return true;
    if ((pa[i] ?? 0) > (pb[i] ?? 0)) return false;
  }
  return false;
}

function extractPlugins(html: string): PluginInfo[] {
  const found = new Map<string, PluginInfo>();
  for (const match of html.matchAll(WP_PLUGIN_RE)) {
    const slug = match[1].toLowerCase();
    const version = match[2] ?? null;
    const existing = found.get(slug);
    if (!existing || (!existing.version && version)) {
      found.set(slug, { slug, version, source: "public asset URL" });
    }
  }
  return Array.from(found.values());
}

function extractThemes(html: string): { slug: string; version: string | null }[] {
  const found = new Map<string, string | null>();
  for (const match of html.matchAll(WP_THEME_RE)) {
    const slug = match[1].toLowerCase();
    const version = match[2] ?? null;
    if (!found.has(slug) || !found.get(slug)) found.set(slug, version);
  }
  return Array.from(found.entries()).map(([slug, version]) => ({ slug, version }));
}

export type TechnologyDetection = {
  technology: "WORDPRESS" | "ELEMENTOR" | "WOOCOMMERCE" | "LARAVEL" | "CORE_PHP" | "STATIC" | "OTHER";
  evidence: string[];
  phpVersion: string | null;
  wordpressVersion: string | null;
  laravelVersion: string | null;
  plugins: PluginInfo[];
  themes: { slug: string; version: string | null }[];
  woocommerce: boolean;
  elementor: boolean;
  restApiUrl: string | null;
};

export function detectTechnology(ctx: ScanContext, home: FetchResult): TechnologyDetection {
  const html = home.body;
  const headers = home.headers;
  const cookies = headers.get("set-cookie") ?? "";
  const poweredBy = headers.get("x-powered-by") ?? "";
  const generator = html.match(/<meta[^>]+name=["']generator["'][^>]+content=["']([^"']+)["']/i)?.[1] ?? "";
  const assetOrigin = (() => {
    try {
      return new URL(home.finalUrl).origin;
    } catch {
      return ctx.origin;
    }
  })();

  const evidence: string[] = [];
  const plugins = extractPlugins(html);
  const themes = extractThemes(html);

  let technology: TechnologyDetection["technology"] = "OTHER";
  const wpMarkers: string[] = [];
  if (/wp-content|wp-includes|wp-json/i.test(html)) wpMarkers.push("WordPress asset paths in HTML");
  if (/wordpress/i.test(generator)) wpMarkers.push(`generator: ${generator}`);
  if (/x-pingback/i.test(headers.get("x-pingback") ?? "")) wpMarkers.push("X-Pingback header");
  if (wpMarkers.length > 0 || plugins.length > 0) {
    technology = "WORDPRESS";
    evidence.push(...wpMarkers);
  }

  const elementor = /elementor/i.test(html) || plugins.some((p) => p.slug.startsWith("elementor"));
  const woocommerce =
    /woocommerce|wc-block|wc-cart/i.test(html) || plugins.some((p) => p.slug.startsWith("woocommerce"));
  if (elementor) {
    technology = "ELEMENTOR";
    evidence.push("Elementor assets detected");
  }
  if (woocommerce) {
    technology = "WOOCOMMERCE";
    evidence.push("WooCommerce assets detected");
  }

  const laravelMarkers: string[] = [];
  if (/laravel_session/i.test(cookies)) laravelMarkers.push("laravel_session cookie");
  if (/csrf-token/i.test(html) && /laravel/i.test(cookies + html)) laravelMarkers.push("Laravel CSRF token");
  if (/laravel/i.test(headers.get("x-powered-by") ?? "")) laravelMarkers.push("X-Powered-By mentions Laravel");
  if (/\/vendor\/laravel\//i.test(html)) laravelMarkers.push("Laravel vendor asset path");
  if (laravelMarkers.length > 0 && technology === "OTHER") {
    technology = "LARAVEL";
    evidence.push(...laravelMarkers);
  } else if (laravelMarkers.length > 0) {
    evidence.push(...laravelMarkers);
  }

  const staticMarkers: string[] = [];
  if (technology === "OTHER" && /\bphp\b/i.test(poweredBy)) {
    technology = "CORE_PHP";
    evidence.push(`X-Powered-By: ${poweredBy}`);
  }
  if (technology === "OTHER" && /\bphp\b/i.test(cookies)) {
    technology = "CORE_PHP";
    evidence.push("PHP session cookie");
  }
  if (technology === "OTHER") {
    const hasDynamicMarkers = /\.php|\.aspx|\.jsp|csrf|session/i.test(html);
    if (!hasDynamicMarkers) {
      technology = "STATIC";
      evidence.push("No server-side technology markers detected; treated as static HTML");
    } else {
      staticMarkers.push("Dynamic markers found but no framework verified");
      evidence.push(...staticMarkers);
    }
  }

  const wpVersion =
    generator.match(/wordpress\s*([\d.]+)/i)?.[1] ??
    html.match(/[?&]ver=([\d.]+)[^"']*wp-includes/i)?.[1] ??
    html.match(/wp-includes\/[^"']*[?&]ver=([\d.]+)/i)?.[1] ??
    null;
  const laravelVersion = html.match(/laravel[^0-9]{0,20}(v?[\d]+\.[\d]+(?:\.[\d]+)?)/i)?.[1] ?? null;
  const phpVersion =
    poweredBy.match(/php\/([\d.]+)/i)?.[1] ??
    headers.get("x-php-version") ??
    null;

  const restApiUrl = technology !== "OTHER" && /wp-json/.test(html) ? `${assetOrigin}/wp-json/` : null;

  return {
    technology,
    evidence,
    phpVersion,
    wordpressVersion: wpVersion,
    laravelVersion,
    plugins,
    themes,
    woocommerce,
    elementor,
    restApiUrl,
  };
}

export function reportTechnologyDetection(ctx: ScanContext, detection: TechnologyDetection): void {
  pass(ctx, "tech.detection", "technology", "Technology detection", `Detected ${detection.technology}.`, {
    technology: detection.technology,
    evidence: detection.evidence,
  });

  if (ctx.target.technology !== "OTHER" && ctx.target.technology !== detection.technology) {
    info(
      ctx,
      "tech.mismatch",
      "technology",
      "Technology mismatch",
      `Inventory lists ${ctx.target.technology}, but the public site looks like ${detection.technology}. Update the inventory if needed.`,
      { configured: ctx.target.technology, detected: detection.technology }
    );
  }

  const phpBased = ["WORDPRESS", "ELEMENTOR", "WOOCOMMERCE", "LARAVEL", "CORE_PHP"].includes(
    detection.technology
  );
  if (detection.phpVersion) {
    pass(ctx, "tech.php_version", "technology", "PHP version", `Publicly reported PHP version: ${detection.phpVersion}.`, {
      phpVersion: detection.phpVersion,
    });
  } else if (phpBased) {
    skip(
      ctx,
      "tech.php_version",
      "technology",
      "PHP version",
      "The PHP version is not publicly exposed. It cannot be verified without an authenticated integration."
    );
  }
}

/* -------------------------------------------------------------------------- */
/* WordPress                                                                   */
/* -------------------------------------------------------------------------- */

async function fetchWpIntegration(
  ctx: ScanContext,
  detection: TechnologyDetection
): Promise<Record<string, unknown> | null> {
  if (!ctx.target.wpIntegrationEnabled) return null;
  const secret = decryptSecret(ctx.target.integrationSecret);
  if (!secret) {
    errorFinding(ctx, "wordpress.integration", "wordpress", "WordPress integration", "Integration is enabled but no valid shared secret is stored.");
    return null;
  }

  const path = "/wp-json/nexelt-website-manager-agent/v1/status";
  const url = `${ctx.origin}${path}`;
  const timestamp = new Date().toISOString();
  const signature = hmacSha256(`${timestamp}\n${path}`, secret);
  const response = await safeFetch(url, {
    timeoutMs: 20000,
    maxBytes: 1_000_000,
    headers: {
      "X-NWMA-Timestamp": timestamp,
      "X-NWMA-Signature": signature,
      Accept: "application/json",
    },
  });

  if (!response.ok || response.status !== 200) {
    errorFinding(
      ctx,
      "wordpress.integration",
      "wordpress",
      "WordPress integration",
      `The Nexelt Website Manager Agent WordPress plugin endpoint could not be reached (HTTP ${response.status || "error"}). ${response.error ?? ""}`.trim(),
      { status: response.status, url }
    );
    return null;
  }
  try {
    const data = JSON.parse(response.body) as Record<string, unknown>;
    pass(ctx, "wordpress.integration", "wordpress", "WordPress integration", "Authenticated plugin data received.", {
      pluginVersion: data.pluginVersion,
    });
    return data;
  } catch {
    errorFinding(ctx, "wordpress.integration", "wordpress", "WordPress integration", "The plugin endpoint returned invalid JSON.");
    return null;
  }
}

export async function runWordPressAudit(
  ctx: ScanContext,
  detection: TechnologyDetection,
  home: FetchResult
): Promise<Record<string, unknown> | null> {
  // Version
  if (detection.wordpressVersion) {
    info(ctx, "wordpress.version", "wordpress", "WordPress version", `WordPress ${detection.wordpressVersion} is publicly detectable.`, {
      version: detection.wordpressVersion,
    });
  } else {
    skip(
      ctx,
      "wordpress.version",
      "wordpress",
      "WordPress version",
      "The WordPress version is hidden from public HTML and could not be verified."
    );
  }

  // REST API
  const [rest, login, users, cart, checkout] = await Promise.all([
    safeFetch(`${ctx.origin}/wp-json/`, { timeoutMs: 15000, maxBytes: 300_000 }),
    safeFetch(`${ctx.origin}/wp-login.php`, { timeoutMs: 15000, maxBytes: 200_000 }),
    safeFetch(`${ctx.origin}/wp-json/wp/v2/users`, { timeoutMs: 15000, maxBytes: 300_000 }),
    detection.woocommerce ? safeFetch(`${ctx.origin}/cart/`, { timeoutMs: 15000, maxBytes: 200_000 }) : Promise.resolve(null),
    detection.woocommerce ? safeFetch(`${ctx.origin}/checkout/`, { timeoutMs: 15000, maxBytes: 200_000 }) : Promise.resolve(null),
  ]);

  if (rest.status >= 200 && rest.status < 300 && /application\/json/i.test(rest.headers.get("content-type") ?? "")) {
    pass(ctx, "wordpress.rest_api", "wordpress", "WordPress REST API", "The REST API is available.", { status: rest.status });
  } else {
    warn(
      ctx,
      "wordpress.rest_api",
      "wordpress",
      "WordPress REST API",
      `The WordPress REST API did not return JSON (HTTP ${rest.status || "error"}). Some integrations and blocks may not work.`,
      "LOW",
      { status: rest.status }
    );
  }

  if (users.status === 200 && /application\/json/i.test(users.headers.get("content-type") ?? "")) {
    let userCount = 0;
    try {
      const parsed = JSON.parse(users.body);
      if (Array.isArray(parsed)) userCount = parsed.length;
    } catch {
      // ignore
    }
    if (userCount > 0) {
      warn(
        ctx,
        "wordpress.user_enumeration",
        "wordpress",
        "Public user enumeration",
        `The REST API exposes ${userCount} user record(s) at /wp-json/wp/v2/users. Consider restricting this endpoint.`,
        "MEDIUM",
        { url: `${ctx.origin}/wp-json/wp/v2/users`, count: userCount },
        `${ctx.origin}/wp-json/wp/v2/users`
      );
    } else {
      pass(ctx, "wordpress.user_enumeration", "wordpress", "User enumeration", "The users endpoint did not expose user records.");
    }
  } else {
    info(ctx, "wordpress.user_enumeration", "wordpress", "User enumeration", `The users endpoint returned HTTP ${users.status || "error"}.`, {
      status: users.status,
    });
  }

  if (login.status === 200) {
    info(ctx, "wordpress.login_page", "wordpress", "Login page", "The default WordPress login page is publicly reachable.", {
      url: `${ctx.origin}/wp-login.php`,
      status: login.status,
    });
  } else {
    info(ctx, "wordpress.login_page", "wordpress", "Login page", `The default login page returned HTTP ${login.status || "error"}.`, {
      status: login.status,
    });
  }

  // Plugins and themes
  if (detection.plugins.length > 0) {
    info(
      ctx,
      "wordpress.plugins",
      "wordpress",
      "Detected plugins",
      `${detection.plugins.length} plugin(s) were detectable from public asset URLs.`,
      { plugins: detection.plugins.slice(0, 50) }
    );

    const withoutVersion = detection.plugins.filter((p) => !p.version);
    if (withoutVersion.length > 0) {
      skip(
        ctx,
        "wordpress.plugin_versions",
        "wordpress",
        "Plugin versions",
        `${withoutVersion.length} plugin(s) do not expose a version publicly. Exact versions require the monitoring plugin.`,
        { plugins: withoutVersion.map((p) => p.slug) }
      );
    }

    for (const plugin of detection.plugins) {
      if (!plugin.version) continue;
      for (const advisory of CURATED_ADVISORIES) {
        if (plugin.slug === advisory.plugin && versionLower(plugin.version, advisory.affectedBelow)) {
          fail(
            ctx,
            "wordpress.vulnerable_plugin",
            "wordpress",
            "Possibly vulnerable plugin",
            `Plugin "${plugin.slug}" version ${plugin.version} matches a curated advisory (${advisory.reference}). ${advisory.title} Verify against the vendor advisory before acting.`,
            advisory.severity,
            {
              plugin: plugin.slug,
              version: plugin.version,
              advisory: advisory.reference,
              advisoryTitle: advisory.title,
              reference: `https://nvd.nist.gov/vuln/detail/${advisory.reference}`,
              confidence: "possible",
            },
            ctx.startUrl
          );
        }
      }
    }
  } else {
    skip(ctx, "wordpress.plugins", "wordpress", "Plugin inventory", "No plugin assets were publicly detectable. Use the WordPress plugin for an exact inventory.");
  }

  if (detection.themes.length > 0) {
    info(ctx, "wordpress.theme", "wordpress", "Theme detection", `Detected theme(s): ${detection.themes.map((t) => t.slug).join(", ")}.`, {
      themes: detection.themes,
    });
  } else {
    skip(ctx, "wordpress.theme", "wordpress", "Theme detection", "No theme assets were publicly detectable.");
  }

  if (detection.woocommerce) {
    const cartOk = cart && cart.status >= 200 && cart.status < 400;
    const checkoutOk = checkout && checkout.status >= 200 && checkout.status < 400;
    if (cartOk && checkoutOk) {
      pass(ctx, "wordpress.woocommerce", "wordpress", "WooCommerce", "WooCommerce is active and cart/checkout pages respond.", {
        cartStatus: cart?.status,
        checkoutStatus: checkout?.status,
      });
    } else {
      warn(
        ctx,
        "wordpress.woocommerce",
        "wordpress",
        "WooCommerce",
        `WooCommerce is active but cart/checkout returned HTTP ${cart?.status ?? "?"}/${checkout?.status ?? "?"}.`,
        "HIGH",
        { cartStatus: cart?.status, checkoutStatus: checkout?.status }
      );
    }
  } else {
    info(ctx, "wordpress.woocommerce", "wordpress", "WooCommerce", "WooCommerce was not detected on the homepage.");
  }

  if (detection.elementor) {
    pass(ctx, "wordpress.elementor", "wordpress", "Elementor", "Elementor assets are present and loading.");
  } else {
    info(ctx, "wordpress.elementor", "wordpress", "Elementor", "Elementor was not detected on the homepage.");
  }

  // Authenticated plugin data
  const integration = await fetchWpIntegration(ctx, detection);
  if (integration) {
    const plugins = Array.isArray(integration.plugins) ? (integration.plugins as Record<string, unknown>[]) : [];
    const pluginsWithUpdates = plugins.filter((p) => p.hasUpdate === true);
    if (pluginsWithUpdates.length > 0) {
      fail(
        ctx,
        "wordpress.plugin_updates",
        "wordpress",
        "Plugin updates available",
        `${pluginsWithUpdates.length} plugin update(s) are available according to the WordPress plugin.`,
        "MEDIUM",
        { plugins: pluginsWithUpdates.map((p) => ({ name: p.name, current: p.version, available: p.updateVersion })) }
      );
    } else {
      pass(ctx, "wordpress.plugin_updates", "wordpress", "Plugin updates", "No plugin updates reported by the monitoring plugin.", {
        pluginCount: plugins.length,
      });
    }

    const themeUpdates = Array.isArray(integration.themeUpdates) ? integration.themeUpdates : [];
    if (themeUpdates.length > 0) {
      warn(ctx, "wordpress.theme_updates", "wordpress", "Theme updates", `${themeUpdates.length} theme update(s) are available.`, "LOW", {
        themeUpdates,
      });
    } else {
      pass(ctx, "wordpress.theme_updates", "wordpress", "Theme updates", "No theme updates reported.");
    }

    if (integration.phpVersion) {
      pass(ctx, "wordpress.php_version", "wordpress", "PHP version", `PHP ${integration.phpVersion} reported by the plugin.`, {
        phpVersion: integration.phpVersion,
        outdated: typeof integration.phpOutdated === "boolean" ? integration.phpOutdated : undefined,
      });
    }
    if (integration.dbSizeMb !== undefined) {
      const dbSize = Number(integration.dbSizeMb);
      if (Number.isFinite(dbSize) && dbSize > 1024) {
        warn(ctx, "wordpress.database", "wordpress", "Database size", `The WordPress database is ${dbSize.toFixed(0)} MB. Review revisions and transients.`, "LOW", {
          dbSizeMb: dbSize,
        });
      } else {
        pass(ctx, "wordpress.database", "wordpress", "Database health", `Database size is ${Number.isFinite(dbSize) ? dbSize.toFixed(1) : "?"} MB. No table overhead data was supplied.`, {
          dbSizeMb: dbSize,
        });
      }
    } else {
      skip(ctx, "wordpress.database", "wordpress", "Database health", "The monitoring plugin did not provide database metrics.");
    }

    if (integration.backup && typeof integration.backup === "object") {
      const backup = integration.backup as Record<string, unknown>;
      if (backup.lastBackupAt) {
        const last = new Date(String(backup.lastBackupAt));
        const ageDays = Math.floor((Date.now() - last.getTime()) / 86_400_000);
        if (ageDays > 7) {
          warn(ctx, "wordpress.backup", "wordpress", "Backup freshness", `The last backup was ${ageDays} day(s) ago.`, "HIGH", {
            lastBackupAt: backup.lastBackupAt,
            ageDays,
            provider: backup.provider,
          });
        } else {
          pass(ctx, "wordpress.backup", "wordpress", "Backup status", `Last backup was ${ageDays} day(s) ago (${backup.provider ?? "unknown provider"}).`, {
            lastBackupAt: backup.lastBackupAt,
          });
        }
      } else {
        warn(ctx, "wordpress.backup", "wordpress", "Backup status", "The monitoring plugin reports no backup timestamp.", "MEDIUM", backup);
      }
    } else {
      skip(ctx, "wordpress.backup", "wordpress", "Backup status", "No backup integration is configured. Backup status cannot be verified.");
    }
  } else {
    const reason = ctx.target.wpIntegrationEnabled
      ? "The WordPress monitoring plugin did not return data."
      : "The optional WordPress monitoring plugin is not enabled for this site.";
    skip(ctx, "wordpress.plugin_updates", "wordpress", "Plugin updates", `${reason} Available updates cannot be verified.`);
    skip(ctx, "wordpress.theme_updates", "wordpress", "Theme updates", `${reason}`);
    skip(ctx, "wordpress.database", "wordpress", "Database health", `${reason}`);
    skip(ctx, "wordpress.backup", "wordpress", "Backup status", `${reason}`);
  }

  return integration;
}

/* -------------------------------------------------------------------------- */
/* Laravel                                                                     */
/* -------------------------------------------------------------------------- */

export async function runLaravelAudit(ctx: ScanContext, detection: TechnologyDetection, home: FetchResult): Promise<void> {
  if (detection.laravelVersion) {
    info(ctx, "laravel.version", "laravel", "Laravel version", `Laravel ${detection.laravelVersion} is publicly detectable.`, {
      version: detection.laravelVersion,
    });
  } else {
    skip(
      ctx,
      "laravel.version",
      "laravel",
      "Laravel version",
      "The Laravel version is not publicly exposed. It cannot be verified without an authenticated integration."
    );
  }

  const [up, health, probe, envFile, logFile] = await Promise.all([
    safeFetch(`${ctx.origin}/up`, { timeoutMs: 15000, maxBytes: 100_000 }),
    safeFetch(`${ctx.origin}/health`, { timeoutMs: 15000, maxBytes: 100_000 }),
    safeFetch(`${ctx.origin}/nexelt-website-manager-agent-debug-probe-${Date.now().toString(36)}`, { timeoutMs: 15000, maxBytes: 300_000 }),
    safeFetch(`${ctx.origin}/.env`, { timeoutMs: 15000, maxBytes: 100_000 }),
    safeFetch(`${ctx.origin}/storage/logs/laravel.log`, { timeoutMs: 15000, maxBytes: 100_000 }),
  ]);

  if (up.status === 200 || health.status === 200) {
    pass(ctx, "laravel.health_endpoint", "laravel", "Application health endpoint", "A health endpoint responded with HTTP 200.", {
      upStatus: up.status,
      healthStatus: health.status,
    });
  } else {
    info(
      ctx,
      "laravel.health_endpoint",
      "laravel",
      "Application health endpoint",
      `No health endpoint was found at /up or /health (HTTP ${up.status || "error"}/${health.status || "error"}). This is informational.`,
      { upStatus: up.status, healthStatus: health.status }
    );
  }

  const probeBody = probe.body.toLowerCase();
  const debugMarkers = ["whoops", "ignition", "stack trace", "sqlstate[", "laravel\\framework", "vendor/laravel"].filter((marker) =>
    probeBody.includes(marker)
  );
  if (probe.status >= 500 && debugMarkers.length > 0) {
    fail(
      ctx,
      "laravel.debug_mode",
      "laravel",
      "Debug mode exposed",
      `A failed request exposed debug output (${debugMarkers.join(", ")}). Set APP_DEBUG=false in production.`,
      "HIGH",
      { probeUrl: probe.finalUrl, status: probe.status, markers: debugMarkers },
      ctx.origin
    );
  } else if (probe.status >= 500) {
    warn(
      ctx,
      "laravel.error_handling",
      "laravel",
      "Error response",
      `A non-existent route returned HTTP ${probe.status}. The site may be unhealthy, but no debug output was detected.`,
      "MEDIUM",
      { status: probe.status }
    );
  } else {
    pass(ctx, "laravel.debug_mode", "laravel", "Debug mode exposure", "No debug stack trace was exposed on a failed request.");
  }

  if (envFile.status === 200 && /APP_KEY|DB_PASSWORD|APP_ENV/i.test(envFile.body)) {
    fail(
      ctx,
      "laravel.env_exposed",
      "laravel",
      "Exposed .env file",
      "The Laravel .env file is publicly accessible and contains application secrets. Block it at the web server immediately.",
      "CRITICAL",
      { url: `${ctx.origin}/.env`, status: envFile.status },
      `${ctx.origin}/.env`
    );
  } else {
    pass(ctx, "laravel.env_exposed", "laravel", "Environment file exposure", "The .env file is not publicly accessible.");
  }

  if (logFile.status === 200 && /\[\d{4}-\d{2}-\d{2}/.test(logFile.body)) {
    fail(
      ctx,
      "laravel.log_exposed",
      "laravel",
      "Exposed log file",
      "The Laravel log file is publicly accessible and may contain sensitive data.",
      "HIGH",
      { url: `${ctx.origin}/storage/logs/laravel.log`, status: logFile.status },
      `${ctx.origin}/storage/logs/laravel.log`
    );
  } else {
    pass(ctx, "laravel.log_exposed", "laravel", "Log file exposure", "No publicly accessible Laravel log was found.");
  }

  // Application-level security headers were already checked. Here we flag
  // framework-specific configuration that cannot be verified remotely.
  skip(
    ctx,
    "laravel.runtime",
    "laravel",
    "Storage, cache, queue and scheduler",
    "Queue, scheduler and storage health require an authenticated Laravel integration. They were not verified."
  );

  info(ctx, "laravel.error_patterns", "laravel", "Error response patterns", "Error responses were probed without authenticating or modifying the application.", {
    homepageStatus: home.status,
    probeStatus: probe.status,
  });
}

/* -------------------------------------------------------------------------- */
/* Core PHP                                                                    */
/* -------------------------------------------------------------------------- */

const EXPOSURE_PROBES = [
  { path: "/.env", markers: /APP_KEY|DB_PASSWORD|DB_HOST|SECRET/i, label: "Environment file", severity: "CRITICAL" as const },
  { path: "/config.php.bak", markers: /db_pass|password|mysqli|PDO/i, label: "Backup config file", severity: "CRITICAL" as const },
  { path: "/config.php~", markers: /db_pass|password|mysqli|PDO/i, label: "Editor backup config", severity: "CRITICAL" as const },
  { path: "/.git/config", markers: /\[core\]|repositoryformatversion/i, label: "Exposed Git directory", severity: "HIGH" as const },
  { path: "/composer.json", markers: /"require"|"autoload"/i, label: "Composer manifest", severity: "LOW" as const },
];

export async function runCorePhpAudit(ctx: ScanContext, detection: TechnologyDetection, home: FetchResult): Promise<void> {
  if (detection.phpVersion) {
    pass(ctx, "php.version", "core-php", "PHP version", `PHP ${detection.phpVersion} is publicly reported.`, { phpVersion: detection.phpVersion });
  } else {
    skip(ctx, "php.version", "core-php", "PHP version", "The PHP version is not publicly exposed and could not be verified.");
  }

  const errorMarkers = [
    "Fatal error:",
    "Parse error:",
    "Warning: ",
    "Notice: ",
    "Deprecated: ",
    "Uncaught Error:",
    "Uncaught Exception:",
  ].filter((marker) => home.body.includes(marker));

  if (errorMarkers.length > 0) {
    fail(
      ctx,
      "php.display_errors",
      "core-php",
      "PHP errors displayed",
      `PHP error output was found on the homepage (${errorMarkers.join(", ")}). Disable display_errors in production.`,
      "HIGH",
      { markers: errorMarkers, url: ctx.startUrl },
      ctx.startUrl
    );
  } else {
    pass(ctx, "php.display_errors", "core-php", "PHP error output", "No PHP error output was found in the homepage HTML.");
  }

  const probes = await Promise.all(
    EXPOSURE_PROBES.map(async (probe) => ({
      probe,
      response: await safeFetch(`${ctx.origin}${probe.path}`, { timeoutMs: 15000, maxBytes: 200_000 }),
    }))
  );

  let exposures = 0;
  for (const { probe, response } of probes) {
    if (response.status === 200 && probe.markers.test(response.body)) {
      exposures += 1;
      fail(
        ctx,
        `php.exposure.${probe.path.replace(/[^a-z0-9]/gi, "_")}`,
        "core-php",
        `Exposed ${probe.label.toLowerCase()}`,
        `${probe.label} is publicly accessible at ${probe.path} and contains sensitive markers.`,
        probe.severity,
        { url: `${ctx.origin}${probe.path}`, status: response.status, label: probe.label },
        `${ctx.origin}${probe.path}`
      );
    }
  }
  if (exposures === 0) {
    pass(ctx, "php.exposure", "core-php", "Configuration exposure", "No exposed environment or configuration files were found in the standard probe paths.");
  }

  // Common informational pages. Absence is not necessarily a defect, so these
  // are informational rather than failures.
  const commonPages = ["/contact", "/about", "/privacy-policy"];
  const pageChecks = await Promise.all(
    commonPages.map(async (path) => ({ path, response: await safeFetch(`${ctx.origin}${path}`, { timeoutMs: 12000, maxBytes: 20_000, readBody: false }) }))
  );
  const missing = pageChecks.filter((p) => p.response.status === 404 || p.response.status === 410).map((p) => p.path);
  if (missing.length > 0) {
    info(
      ctx,
      "php.required_pages",
      "core-php",
      "Common pages",
      `These common pages returned 404: ${missing.join(", ")}. Confirm whether the site requires them.`,
      { missing }
    );
  } else {
    pass(ctx, "php.required_pages", "core-php", "Common pages", "Contact, about and privacy pages are reachable (or redirected).");
  }

  const forms = ctx.page?.forms ?? [];
  if (forms.length === 0) {
    info(ctx, "php.forms", "core-php", "Forms", "No forms were found on the homepage.");
  } else {
    const externalForms = forms.filter((f) => f.external);
    const emptyActions = forms.filter((f) => !f.action);
    if (externalForms.length > 0) {
      warn(
        ctx,
        "php.forms_external",
        "core-php",
        "Form posts to external domain",
        `${externalForms.length} form(s) submit to a different domain. Verify this is intentional.`,
        "MEDIUM",
        { forms: externalForms.map((f) => f.action) }
      );
    }
    if (emptyActions.length > 0) {
      warn(ctx, "php.forms_action", "core-php", "Form missing action", `${emptyActions.length} form(s) have no action URL.`, "LOW");
    }
    skip(
      ctx,
      "php.forms_submission",
      "core-php",
      "Form submission",
      "Forms were inventoried but not submitted. Nexelt Website Manager Agent is read-only and does not create test submissions on production websites."
    );
  }

  const externalRefresh = ctx.page?.metaRefresh && /https?:\/\//i.test(ctx.page.metaRefresh) && !ctx.page.metaRefresh.includes(ctx.host);
  const externalInline = ctx.page?.inlineRedirect && !ctx.page.inlineRedirect.includes(ctx.host);
  if (externalRefresh || externalInline) {
    warn(
      ctx,
      "php.suspicious_redirect",
      "core-php",
      "Suspicious client-side redirect",
      "The homepage contains a client-side redirect to a different domain.",
      "HIGH",
      { metaRefresh: ctx.page?.metaRefresh, inlineRedirect: ctx.page?.inlineRedirect }
    );
  } else {
    pass(ctx, "php.suspicious_redirect", "core-php", "Client-side redirects", "No suspicious external client-side redirect was detected.");
  }
}

/* -------------------------------------------------------------------------- */
/* Static HTML                                                                 */
/* -------------------------------------------------------------------------- */

export async function runStaticAudit(ctx: ScanContext, home: FetchResult): Promise<void> {
  const page = ctx.page;
  if (!page) {
    skip(ctx, "static.html", "static", "HTML structure", "The rendered page could not be inspected.");
    return;
  }

  const issues: string[] = [];
  if (!/^<!doctype html>/i.test(home.body.trim().slice(0, 200))) issues.push("missing HTML5 doctype");
  if (!page.lang) issues.push("missing <html lang>");
  if (!/charset=/i.test(home.body.slice(0, 3000))) issues.push("missing character encoding declaration");
  if (!page.hasViewport) issues.push("missing viewport meta tag");
  if (page.duplicateIds.length > 0) issues.push(`duplicate element ids (${page.duplicateIds.slice(0, 5).join(", ")})`);

  if (issues.length > 0) {
    warn(
      ctx,
      "static.html_structure",
      "static",
      "HTML validation indicators",
      `Basic HTML issues detected: ${issues.join("; ")}.`,
      "LOW",
      { issues }
    );
  } else {
    pass(ctx, "static.html_structure", "static", "HTML validation indicators", "Doctype, language, charset, viewport and element IDs look valid.");
  }

  const meta: string[] = [];
  if (!page.title) meta.push("missing <title>");
  else if (page.title.length < 15 || page.title.length > 65) meta.push(`title length is ${page.title.length} characters (recommended 15–65)`);
  if (!page.metaDescription) meta.push("missing meta description");
  else if (page.metaDescription.length < 50 || page.metaDescription.length > 165) meta.push(`meta description length is ${page.metaDescription.length} characters (recommended 50–165)`);
  if (!page.canonical) meta.push("missing canonical link");
  if (page.h1.length === 0) meta.push("missing H1 heading");
  else if (page.h1.length > 1) meta.push(`${page.h1.length} H1 headings found`);
  if (!/property=["']og:/i.test(home.body)) meta.push("missing Open Graph tags");

  if (meta.length > 0) {
    warn(ctx, "static.metadata", "seo", "Metadata", `Metadata issues: ${meta.join("; ")}.`, "LOW", { issues: meta }, ctx.startUrl);
  } else {
    pass(ctx, "static.metadata", "seo", "Metadata", "Title, description, canonical, heading and social metadata are present.");
  }

  const missingAlt = page.images.filter((img) => img.alt === null || img.alt.trim() === "");
  if (missingAlt.length > 0) {
    fail(
      ctx,
      "static.image_alt",
      "accessibility",
      "Images missing alt text",
      `${missingAlt.length} of ${page.images.length} image(s) are missing alt text.`,
      "MEDIUM",
      { count: missingAlt.length, total: page.images.length, images: missingAlt.slice(0, 20) },
      ctx.startUrl
    );
  } else {
    pass(ctx, "static.image_alt", "accessibility", "Image alt text", `All ${page.images.length} image(s) have alt text.`);
  }

  if (page.scriptErrors.length > 0) {
    fail(
      ctx,
      "static.js_errors",
      "javascript",
      "JavaScript errors",
      `${page.scriptErrors.length} JavaScript error(s) occurred while loading the homepage.`,
      "HIGH",
      { errors: page.scriptErrors.slice(0, 15) },
      ctx.startUrl
    );
  } else {
    pass(ctx, "static.js_errors", "javascript", "JavaScript errors", "No uncaught JavaScript errors occurred while loading the homepage.");
  }

  const cssFailures = page.failedRequests.filter((r) => /\.css(\?|$)/i.test(r.url));
  if (cssFailures.length > 0) {
    fail(
      ctx,
      "static.css_errors",
      "css",
      "Stylesheet loading errors",
      `${cssFailures.length} stylesheet(s) failed to load.`,
      "MEDIUM",
      { failures: cssFailures.slice(0, 15) },
      ctx.startUrl
    );
  } else {
    pass(ctx, "static.css_errors", "css", "Stylesheet loading", "No stylesheet load failures were detected.");
  }

  if (page.consoleErrors.length > 0) {
    info(ctx, "static.console_errors", "javascript", "Console errors", `${page.consoleErrors.length} console error(s) were logged.`, {
      errors: page.consoleErrors.slice(0, 15),
    });
  }

  if (page.failedRequests.length > 0) {
    const nonCss = page.failedRequests.filter((r) => !/\.css(\?|$)/i.test(r.url));
    if (nonCss.length > 0) {
      warn(
        ctx,
        "static.failed_requests",
        "assets",
        "Failed asset requests",
        `${nonCss.length} resource(s) failed to load.`,
        "LOW",
        { failures: nonCss.slice(0, 15) },
        ctx.startUrl
      );
    }
  }

  const externalRedirect = page.metaRefresh && /https?:\/\//i.test(page.metaRefresh) && !page.metaRefresh.includes(ctx.host);
  if (externalRedirect) {
    warn(ctx, "static.meta_refresh", "seo", "Meta refresh redirect", "The page uses a meta refresh redirect, which is an outdated and fragile pattern.", "LOW", {
      content: page.metaRefresh,
    });
  }
}

/* -------------------------------------------------------------------------- */
/* Cross-technology performance checks                                          */
/* -------------------------------------------------------------------------- */

export function runPerformanceChecks(ctx: ScanContext, lh: import("./lighthouse").LighthouseResult): void {
  if (!lh.available) {
    skip(
      ctx,
      "performance.lighthouse",
      "performance",
      "Lighthouse audit",
      `Lighthouse could not complete: ${lh.error ?? "unknown error"}. Performance scores were not verified.`
    );
    return;
  }

  const { scores, metrics, audits } = lh;
  const performance = scores.performance;
  if (performance !== null) {
    if (performance < 50) {
      fail(ctx, "performance.score", "performance", "Performance score", `Lighthouse mobile performance score is ${performance}/100.`, "HIGH", {
        score: performance,
      }, ctx.startUrl);
    } else if (performance < 80) {
      warn(ctx, "performance.score", "performance", "Performance score", `Lighthouse mobile performance score is ${performance}/100.`, "MEDIUM", {
        score: performance,
      }, ctx.startUrl);
    } else {
      pass(ctx, "performance.score", "performance", "Performance score", `Lighthouse mobile performance score is ${performance}/100.`, {
        score: performance,
      });
    }
  }

  const categoryChecks: { key: string; label: string; value: number | null; failBelow: number; warnBelow: number }[] = [
    { key: "performance.accessibility", label: "Accessibility score", value: scores.accessibility, failBelow: 50, warnBelow: 85 },
    { key: "performance.seo", label: "SEO score", value: scores.seo, failBelow: 50, warnBelow: 85 },
    { key: "performance.best_practices", label: "Best Practices score", value: scores.bestPractices, failBelow: 50, warnBelow: 85 },
  ];
  for (const item of categoryChecks) {
    if (item.value === null) {
      skip(ctx, item.key, "performance", item.label, "Lighthouse did not return this category.");
      continue;
    }
    if (item.value < item.failBelow) {
      fail(ctx, item.key, "performance", item.label, `${item.label} is ${item.value}/100.`, "HIGH", { score: item.value }, ctx.startUrl);
    } else if (item.value < item.warnBelow) {
      warn(ctx, item.key, "performance", item.label, `${item.label} is ${item.value}/100.`, "MEDIUM", { score: item.value }, ctx.startUrl);
    } else {
      pass(ctx, item.key, "performance", item.label, `${item.label} is ${item.value}/100.`, { score: item.value });
    }
  }

  const lcp = metrics.lcpMs;
  if (lcp !== null) {
    if (lcp > 4000) {
      fail(ctx, "performance.lcp", "performance", "Largest Contentful Paint", `LCP is ${(lcp / 1000).toFixed(2)}s (target <= 2.5s).`, "HIGH", { lcpMs: lcp }, ctx.startUrl);
    } else if (lcp > 2500) {
      warn(ctx, "performance.lcp", "performance", "Largest Contentful Paint", `LCP is ${(lcp / 1000).toFixed(2)}s (target <= 2.5s).`, "MEDIUM", { lcpMs: lcp }, ctx.startUrl);
    } else {
      pass(ctx, "performance.lcp", "performance", "Largest Contentful Paint", `LCP is ${(lcp / 1000).toFixed(2)}s.`, { lcpMs: lcp });
    }
  }

  const cls = metrics.cls;
  if (cls !== null) {
    if (cls > 0.25) {
      fail(ctx, "performance.cls", "performance", "Cumulative Layout Shift", `CLS is ${cls.toFixed(3)} (target <= 0.1).`, "HIGH", { cls }, ctx.startUrl);
    } else if (cls > 0.1) {
      warn(ctx, "performance.cls", "performance", "Cumulative Layout Shift", `CLS is ${cls.toFixed(3)} (target <= 0.1).`, "MEDIUM", { cls }, ctx.startUrl);
    } else {
      pass(ctx, "performance.cls", "performance", "Cumulative Layout Shift", `CLS is ${cls.toFixed(3)}.`, { cls });
    }
  }

  const inp = metrics.inpMs !== null ? Math.round(metrics.inpMs) : null;
  if (inp !== null) {
    if (inp > 500) {
      fail(ctx, "performance.inp", "performance", "Interaction to Next Paint", `INP is ${inp} ms (target <= 200 ms).`, "HIGH", { inpMs: inp }, ctx.startUrl);
    } else if (inp > 200) {
      warn(ctx, "performance.inp", "performance", "Interaction to Next Paint", `INP is ${inp} ms (target <= 200 ms).`, "MEDIUM", { inpMs: inp }, ctx.startUrl);
    } else {
      pass(ctx, "performance.inp", "performance", "Interaction to Next Paint", `INP is ${inp} ms.`, { inpMs: inp });
    }
  } else {
    skip(ctx, "performance.inp", "performance", "Interaction to Next Paint", "INP was not available from this Lighthouse run.");
  }

  if (metrics.ttfbMs !== null) {
    const ttfb = Math.round(metrics.ttfbMs);
    if (ttfb > 1800) {
      warn(ctx, "performance.ttfb", "performance", "Time to First Byte", `TTFB is ${ttfb} ms (target <= 800 ms).`, "MEDIUM", { ttfbMs: ttfb }, ctx.startUrl);
    } else {
      pass(ctx, "performance.ttfb", "performance", "Time to First Byte", `TTFB is ${ttfb} ms.`, { ttfbMs: ttfb });
    }
  }

  if (metrics.pageLoadMs !== null && metrics.pageLoadMs > 5000) {
    warn(ctx, "performance.page_load", "performance", "Page loading time", `Observed page load time is ${(metrics.pageLoadMs / 1000).toFixed(1)}s.`, "MEDIUM", {
      pageLoadMs: metrics.pageLoadMs,
    }, ctx.startUrl);
  }

  if (audits.largeImages.length > 0) {
    const wasted = audits.largeImages.reduce((sum, item) => sum + item.wastedBytes, 0);
    warn(
      ctx,
      "performance.large_images",
      "performance",
      "Large / unoptimized images",
      `${audits.largeImages.length} image(s) could save approximately ${Math.round(wasted / 1024)} KB when compressed or resized.`,
      wasted > 500_000 ? "MEDIUM" : "LOW",
      { images: audits.largeImages.slice(0, 15), wastedBytes: wasted },
      ctx.startUrl
    );
  } else {
    pass(ctx, "performance.large_images", "performance", "Image optimization", "No significant image optimization opportunities were reported.");
  }

  if (audits.unusedCssBytes > 50_000) {
    warn(ctx, "performance.unused_css", "performance", "Unused CSS", `Approximately ${Math.round(audits.unusedCssBytes / 1024)} KB of CSS is unused on this page.`, "LOW", {
      unusedCssBytes: audits.unusedCssBytes,
    }, ctx.startUrl);
  } else {
    pass(ctx, "performance.unused_css", "performance", "Unused CSS", "No significant unused CSS was reported.");
  }

  if (audits.unusedJsBytes > 100_000) {
    warn(ctx, "performance.unused_js", "performance", "Unused JavaScript", `Approximately ${Math.round(audits.unusedJsBytes / 1024)} KB of JavaScript is unused on this page.`, "LOW", {
      unusedJsBytes: audits.unusedJsBytes,
    }, ctx.startUrl);
  } else {
    pass(ctx, "performance.unused_js", "performance", "Unused JavaScript", "No significant unused JavaScript was reported.");
  }

  if (audits.renderBlocking.length > 0) {
    warn(
      ctx,
      "performance.render_blocking",
      "performance",
      "Render-blocking resources",
      `${audits.renderBlocking.length} render-blocking resource(s) delay first paint.`,
      "MEDIUM",
      { resources: audits.renderBlocking },
      ctx.startUrl
    );
  } else {
    pass(ctx, "performance.render_blocking", "performance", "Render-blocking resources", "No render-blocking resources were reported.");
  }

  if (audits.compression === false) {
    warn(ctx, "performance.compression", "performance", "Text compression", "Text resources are not served with gzip/Brotli compression.", "MEDIUM", {}, ctx.startUrl);
  } else if (audits.compression === true) {
    pass(ctx, "performance.compression", "performance", "Text compression", "Text resources use compression.");
  } else {
    skip(ctx, "performance.compression", "performance", "Text compression", "Compression status was not available.");
  }

  if (audits.caching === false) {
    warn(ctx, "performance.caching", "performance", "Cache configuration", "Static assets have short cache lifetimes.", "LOW", {}, ctx.startUrl);
  } else if (audits.caching === true) {
    pass(ctx, "performance.caching", "performance", "Cache configuration", "Static assets use effective cache lifetimes.");
  } else {
    skip(ctx, "performance.caching", "performance", "Cache configuration", "Cache configuration was not available.");
  }

  if (audits.mobileFriendly === false) {
    warn(ctx, "performance.mobile_friendly", "performance", "Mobile viewport", "The page is not mobile-friendly according to Lighthouse.", "MEDIUM");
  }

  info(ctx, "performance.metrics", "performance", "Core Web Vitals", "Lighthouse mobile measurement summary.", {
    scores,
    metrics,
  });
}

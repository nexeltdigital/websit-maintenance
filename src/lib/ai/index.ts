import { env } from "@/lib/env";
import type { Finding } from "@/lib/scanner/types";

export type AiRecommendation = {
  recommendation: string;
  rootCause?: string;
  developerSteps?: string[];
};

export type AiAnalysis = {
  mode: "ai" | "deterministic";
  provider: string;
  summary: string;
  recurringPatterns: string[];
  recommendations: Record<string, AiRecommendation>;
  topPriorities: { checkKey: string; title: string; reason: string }[];
  validation?: { ok: boolean; warnings: string[] };
  error?: string;
};

const NETWORK_HINTS =
  "Check server load, DNS/TTFB, caching and the hosting plan. Confirm the issue with a second scan before changing production code.";

function deterministicRecommendation(finding: Finding): AiRecommendation {
  const key = finding.key;
  const d = (finding.details ?? {}) as Record<string, unknown>;
  const num = (value: unknown) => (typeof value === "number" ? value : null);

  if (key === "availability.homepage" || key === "dns.resolution") {
    return {
      recommendation:
        "Verify the domain and DNS records first, then check the web server, PHP/application logs and hosting status. Escalate to the hosting provider if the origin is unreachable.",
      rootCause: "The homepage could not be loaded. Evidence points to DNS, TLS, network or origin server failure; the exact cause is not yet verified.",
      developerSteps: [
        "Run `dig`/`nslookup` against the authoritative nameservers.",
        "Check hosting status and origin error logs.",
        "Confirm the site loads from an alternate network or via the hosting panel.",
      ],
    };
  }
  if (key === "performance.response_time" || key === "performance.ttfb") {
    const ms = num(d.responseTimeMs ?? d.ttfbMs);
    return {
      recommendation:
        "Investigate server response time before front-end optimization: enable page/object caching, review slow database queries and PHP workers, and confirm the hosting resources are adequate." + (ms ? ` Current measurement: ${ms} ms.` : ""),
      rootCause: "Slow origin/server response. Large images or render-blocking assets alone would not explain a slow first byte; server-side work is the likely contributor.",
      developerSteps: [
        "Measure TTFB repeatedly from multiple locations.",
        "Enable full-page cache/CDN for cacheable pages.",
        "Profile slow queries and expensive plugins/modules.",
        "Review PHP-FPM/worker and memory limits with the host.",
      ],
    };
  }
  if (key === "security.ssl") {
    const days = num(d.daysRemaining);
    return {
      recommendation: days !== null && days >= 0
        ? "Renew or reissue the TLS certificate before expiry and confirm auto-renewal is working. No scan can install the certificate automatically."
        : "Reinstall a valid TLS certificate, verify the full chain and fix the hostname mismatch. Do not proceed with other audits until HTTPS is trusted by browsers.",
      rootCause: "TLS certificate validation failed or the certificate is close to expiry.",
      developerSteps: [
        "Inspect the certificate chain and expiry date.",
        "Check the auto-renewal job (Let's Encrypt/cPanel/host panel).",
        "Reload the web server after installing the renewed certificate.",
      ],
    };
  }
  if (key === "security.headers") {
    return {
      recommendation:
        "Add the missing security headers at the web-server or application level, starting with HSTS, a Content-Security-Policy and X-Content-Type-Options. Test in report-only mode before enforcing CSP.",
      developerSteps: [
        "Add headers in Nginx/Apache or middleware.",
        "Use CSP-Report-Only while tuning the policy.",
        "Verify with a fresh scan.",
      ],
    };
  }
  if (key.startsWith("links.broken")) {
    const url = typeof d.url === "string" ? d.url : finding.affectedUrl;
    return {
      recommendation: `Repair, replace or remove the broken link${url ? ` (${url})` : ""}. If the destination moved, update the href to the new URL and consider a 301 redirect for inbound links.`,
      rootCause: "The linked resource returned an error or did not respond. The destination may have been removed, renamed, or blocked.",
      developerSteps: [
        "Open the URL and confirm the response.",
        "Update the link or add a redirect where appropriate.",
        "Re-run the scan to verify.",
      ],
    };
  }
  if (key === "performance.lcp") {
    return {
      recommendation:
        "Identify the LCP element in Lighthouse, then optimize it: compress/responsively size the hero image, preload critical assets, and remove render-blocking CSS/JS above the fold.",
      rootCause: "The largest above-the-fold element is loading slowly, commonly due to an unoptimized image or render-blocking resources.",
      developerSteps: [
        "Inspect the LCP element in Lighthouse/DevTools.",
        "Serve modern image formats at the correct size.",
        "Preload the hero asset and defer non-critical JS.",
      ],
    };
  }
  if (key === "performance.cls") {
    return {
      recommendation:
        "Reserve explicit width/height (or aspect-ratio) for images, embeds and ads, and avoid injecting content above existing content after load.",
      rootCause: "Layout shifts after render, typically from images/iframes without reserved dimensions or late-loading fonts/ads.",
      developerSteps: [
        "Set width/height or aspect-ratio on media.",
        "Preload fonts and use font-display.",
        "Reserve space for dynamic embeds.",
      ],
    };
  }
  if (key === "performance.inp" || key === "performance.score") {
    return {
      recommendation:
        "Reduce JavaScript execution on interaction: defer non-critical scripts, split large bundles, and remove/optimize heavy plugins or third-party tags.",
      rootCause: "Long main-thread tasks or excessive JavaScript are the most likely causes; confirm with a Lighthouse trace.",
      developerSteps: [
        "Use Lighthouse/Performance panel to find long tasks.",
        "Defer or remove unused scripts and plugins.",
        "Re-measure on a throttled mobile profile.",
      ],
    };
  }
  if (key === "performance.large_images") {
    const images = Array.isArray(d.images) ? d.images : [];
    return {
      recommendation: `Compress and correctly size the reported images, and serve WebP/AVIF where supported. ${images.length > 0 ? "Start with the images listed in the evidence." : ""}`,
      developerSteps: ["Export images at display dimensions.", "Use WebP/AVIF with fallbacks.", "Enable lazy-loading below the fold."],
    };
  }
  if (key === "performance.render_blocking" || key === "performance.unused_css" || key === "performance.unused_js") {
    return {
      recommendation:
        "Reduce render-blocking CSS/JS: inline critical CSS, defer non-critical scripts and remove unused bundles. Verify each change with a new scan.",
      developerSteps: ["Identify the flagged assets.", "Defer or remove them.", "Re-run Lighthouse."],
    };
  }
  if (key === "performance.compression" || key === "performance.caching") {
    return {
      recommendation:
        "Configure gzip/Brotli compression and long-lived cache headers for static assets at the web server or CDN. Keep HTML cache lifetimes short and fingerprint asset filenames.",
      developerSteps: ["Enable Brotli/gzip in Nginx/Apache.", "Set Cache-Control for hashed assets.", "Purge the CDN cache and rescan."],
    };
  }
  if (key === "seo.favicon" || key === "seo.robots" || key === "seo.sitemap") {
    return {
      recommendation: "Add the missing SEO file and submit the sitemap in Google Search Console. These are low-risk, verifiable fixes.",
      developerSteps: ["Create the file at the site root.", "Reference the sitemap in robots.txt.", "Validate the URL returns HTTP 200."],
    };
  }
  if (key === "wordpress.user_enumeration") {
    return {
      recommendation:
        "Restrict public access to /wp-json/wp/v2/users and disable author archives that reveal usernames. Do not rely on this alone for authentication security.",
      developerSteps: ["Add a server/WAF rule or filter for the users endpoint.", "Confirm REST API blocks still work.", "Rescan."],
    };
  }
  if (key === "wordpress.plugin_updates") {
    return {
      recommendation:
        "Review the listed plugin updates, test them on staging, and update during a maintenance window. The scan did not apply any updates.",
      developerSteps: ["Back up the site.", "Update on staging and test key flows.", "Deploy to production and rescan."],
    };
  }
  if (key === "wordpress.vulnerable_plugin") {
    return {
      recommendation:
        "Treat this as a possible vulnerability, not a confirmed exploit. Check the vendor advisory, update or remove the plugin, and review logs for suspicious activity.",
      rootCause: "The detected plugin version falls below a curated advisory threshold. Version detection from public assets may be incomplete.",
      developerSteps: ["Confirm the installed version in wp-admin.", "Back up and update the plugin.", "If no patched version exists, remove it.", "Review access logs."],
    };
  }
  if (key === "wordpress.backup") {
    return {
      recommendation: "Verify the backup provider's schedule and retention, then perform a test restore on a staging copy.",
      developerSteps: ["Confirm the latest backup timestamp.", "Test a restore.", "Store one off-site copy."],
    };
  }
  if (key === "laravel.debug_mode" || key === "laravel.env_exposed" || key === "laravel.log_exposed") {
    return {
      recommendation:
        "Treat this as a security incident: disable debug mode, block .env/log files at the web server, rotate any exposed credentials and review access logs.",
      rootCause: "Sensitive application configuration or debug output is publicly reachable.",
      developerSteps: [
        "Set APP_DEBUG=false and APP_ENV=production.",
        "Deny dotfiles and storage logs in the web-server config.",
        "Rotate exposed keys/passwords.",
        "Review access logs for exploitation.",
      ],
    };
  }
  if (key.startsWith("php.exposure")) {
    return {
      recommendation:
        "Block the exposed file at the web server immediately and rotate any credentials it contained. Remove backup files from the web root.",
      developerSteps: ["Deny the path in Nginx/Apache.", "Rotate secrets.", "Review access logs.", "Rescan to confirm."],
    };
  }
  if (key === "php.display_errors") {
    return {
      recommendation: "Disable display_errors in production, log errors server-side, and fix the underlying PHP warning/fatal error.",
      developerSteps: ["Set display_errors=Off.", "Review the PHP error log.", "Fix and deploy the reported error."],
    };
  }
  if (key === "static.image_alt") {
    return {
      recommendation:
        "Add meaningful alt text to informative images and empty alt=\"\" to purely decorative images. Do not use alt text as keyword stuffing.",
      developerSteps: ["Review the reported images.", "Add concise descriptive alt text.", "Re-run the accessibility audit."],
    };
  }
  if (key === "static.js_errors") {
    return {
      recommendation:
        "Reproduce the console errors in a browser, then fix or remove the failing script. Check third-party scripts and recently deployed code first.",
      developerSteps: ["Open DevTools Console on the page.", "Identify the failing script.", "Fix, deploy and rescan."],
    };
  }
  if (key === "static.css_errors") {
    return {
      recommendation: "Restore or update the stylesheet reference. A missing CSS file usually indicates a bad deploy, cache purge or renamed asset.",
    };
  }
  if (key === "static.metadata") {
    return {
      recommendation:
        "Add a concise title, meta description, canonical URL, a single H1 and Open Graph tags. These improve search snippets and sharing previews.",
    };
  }
  if (key === "static.html_structure") {
    return {
      recommendation:
        "Fix the basic HTML structure issues: add the HTML5 doctype, lang attribute, charset, viewport meta tag and unique element IDs.",
    };
  }
  if (key === "seo.404_handling") {
    return {
      recommendation: "Return a proper 404 status for unknown URLs instead of a 200 response with an error page.",
    };
  }
  if (key === "seo.redirects") {
    return {
      recommendation: "Reduce redirect chains to one hop, redirect to the canonical hostname/HTTPS, and avoid redirecting to unrelated domains.",
    };
  }
  if (key === "php.suspicious_redirect") {
    return {
      recommendation: "Review the client-side redirect code immediately; external redirects can indicate malware or an unintended campaign tag.",
    };
  }
  if (key.startsWith("wordpress.rest_api")) {
    return { recommendation: "Check the REST API response and plugin/security rules that may be blocking it. Confirm blocks and integrations still work." };
  }
  if (key.startsWith("wordpress.woocommerce")) {
    return { recommendation: "Check WooCommerce pages and logs. Confirm cart/checkout are published and not blocked by security or caching rules." };
  }
  if (key === "performance.lighthouse") {
    return { recommendation: "Run Lighthouse manually in Chrome DevTools to obtain performance data; the scheduled audit could not complete." };
  }
  if (key === "wordpress.integration" || key === "laravel.runtime") {
    return { recommendation: "Verify the integration URL, shared secret and plugin version. No conclusions can be drawn until the authenticated endpoint responds." };
  }
  if (key.startsWith("tech.") || key.startsWith("performance.metrics")) {
    return { recommendation: "Informational finding. No action is required unless it indicates an inventory mismatch." };
  }

  const host = finding.affectedUrl ? ` on ${finding.affectedUrl}` : "";
  return {
    recommendation: `Review the evidence${host}, reproduce the problem, make the smallest safe fix, and rescan to verify. ${NETWORK_HINTS}`,
  };
}

function buildDeterministic(findings: Finding[], websiteName: string): AiAnalysis {
  const actionable = findings.filter((f) => f.status === "FAIL" || f.status === "WARN");
  const recommendations: Record<string, AiRecommendation> = {};
  for (const finding of actionable) {
    recommendations[finding.key] = deterministicRecommendation(finding);
  }

  const critical = actionable.filter((f) => f.severity === "CRITICAL");
  const high = actionable.filter((f) => f.severity === "HIGH");
  const categories = Array.from(new Set(actionable.map((f) => f.category)));

  const summaryParts: string[] = [];
  if (actionable.length === 0) {
    summaryParts.push(`No actionable problems were found on ${websiteName} in this scan.`);
  } else {
    summaryParts.push(
      `${websiteName} has ${actionable.length} actionable finding(s): ${critical.length} critical, ${high.length} high.`
    );
    if (categories.length > 0) summaryParts.push(`Affected areas: ${categories.join(", ")}.`);
    const worst = actionable
      .sort(
        (a, b) =>
          ["CRITICAL", "HIGH", "MEDIUM", "LOW"].indexOf(a.severity ?? "LOW") -
          ["CRITICAL", "HIGH", "MEDIUM", "LOW"].indexOf(b.severity ?? "LOW")
      )
      .slice(0, 5);
    summaryParts.push(`Priority fixes: ${worst.map((f) => f.label).join("; ")}.`);
  }
  summaryParts.push(
    "This analysis is based only on verified scan evidence. No fixes have been applied and no unverified checks are reported as passing."
  );

  const recurringPatterns: string[] = [];
  const keyCounts = new Map<string, number>();
  for (const finding of actionable) {
    const base = finding.key.split(".").slice(0, 2).join(".");
    keyCounts.set(base, (keyCounts.get(base) ?? 0) + 1);
  }
  for (const [key, count] of keyCounts) {
    if (count >= 3) recurringPatterns.push(`${count} findings relate to "${key}" — treat this as a systemic pattern rather than isolated defects.`);
  }

  return {
    mode: "deterministic",
    provider: "rule-based",
    summary: summaryParts.join(" "),
    recurringPatterns,
    recommendations,
    validation: { ok: true, warnings: [] },
    topPriorities: actionable
      .sort(
        (a, b) =>
          ["CRITICAL", "HIGH", "MEDIUM", "LOW"].indexOf(a.severity ?? "LOW") -
          ["CRITICAL", "HIGH", "MEDIUM", "LOW"].indexOf(b.severity ?? "LOW")
      )
      .slice(0, 5)
      .map((f) => ({ checkKey: f.key, title: f.label, reason: f.message })),
  };
}

type LlmPayload = {
  summary?: string;
  recurringPatterns?: string[];
  recommendations?: { checkKey: string; recommendation?: string; rootCause?: string; developerSteps?: string[] }[];
  topPriorities?: { checkKey: string; title: string; reason: string }[];
};

function buildPrompt(websiteName: string, findings: Finding[]): string {
  const safeFindings = findings.map((f) => ({
    key: f.key,
    label: f.label,
    category: f.category,
    status: f.status,
    severity: f.severity,
    message: f.message,
    url: f.affectedUrl,
    details: f.details,
  }));
  return `You are a senior website maintenance engineer analyzing a READ-ONLY automated scan.
Website: ${websiteName}
Verified scan findings (JSON):
${JSON.stringify(safeFindings).slice(0, 30000)}

Rules:
- Only use the findings above. Never invent issues or claim that a fix was applied.
- Do not claim a check passed unless it appears with status PASS.
- For findings with status SKIP or ERROR, say data is unavailable.
- Group related findings into probable root causes when evidence supports it; do not create unrelated recommendations for symptoms of the same issue.
- Clearly distinguish confirmed evidence from hypotheses.
- Be concise and practical. Use plain language plus developer steps.
- Return STRICT JSON with this shape:
{"summary":"...","recurringPatterns":["..."],"recommendations":[{"checkKey":"exact key","rootCause":"...","recommendation":"...","developerSteps":["..."]}],"topPriorities":[{"checkKey":"...","title":"...","reason":"..."}]}
Return JSON only, no markdown.`;
}

async function callOpenAiCompatible(prompt: string, baseUrl: string, model?: string): Promise<string> {
  const defaultModel = env.ai.provider === "openrouter" ? "openai/gpt-4o-mini" : "gpt-4o-mini";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.ai.timeoutMs);
  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.ai.apiKey}`,
        ...(env.ai.provider === "openrouter"
          ? { "HTTP-Referer": env.appUrl, "X-Title": "Nexelt Website Manager Agent" }
          : {}),
      },
      body: JSON.stringify({
        model: model || defaultModel,
        temperature: 0.2,
        max_tokens: 1800,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: "You analyze website audit data. You never invent evidence. You return only JSON." },
          { role: "user", content: prompt },
        ],
      }),
    });
    if (!response.ok) throw new Error(`AI provider returned HTTP ${response.status}`);
    const json = (await response.json()) as { choices?: { message?: { content?: string } }[] };
    const content = json.choices?.[0]?.message?.content;
    if (!content) throw new Error("AI provider returned an empty response");
    return content;
  } finally {
    clearTimeout(timer);
  }
}

async function callGemini(prompt: string, selectedModel?: string): Promise<string> {
  const model = selectedModel || env.ai.model || "gemini-2.0-flash";
  const base = env.ai.baseUrl || "https://generativelanguage.googleapis.com/v1beta";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.ai.timeoutMs);
  try {
    const response = await fetch(
      `${base.replace(/\/$/, "")}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.ai.apiKey)}`,
      {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 1800, responseMimeType: "application/json" },
        }),
      }
    );
    if (!response.ok) throw new Error(`Gemini returned HTTP ${response.status}`);
    const json = (await response.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const content = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("");
    if (!content) throw new Error("Gemini returned an empty response");
    return content;
  } finally {
    clearTimeout(timer);
  }
}

function parseJson(content: string): LlmPayload | null {
  const cleaned = content.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  try {
    return JSON.parse(cleaned) as LlmPayload;
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as LlmPayload;
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * Analyze verified findings with the configured LLM, then merge over the
 * deterministic baseline. Any provider failure is surfaced but never blocks
 * a scan or fabricates analysis.
 */


export function validateAiAnalysis(analysis: Pick<AiAnalysis, "summary" | "recommendations" | "topPriorities">, findings: Finding[]): { ok: boolean; warnings: string[] } {
  const validKeys = new Set(findings.map((f) => f.key));
  const warnings: string[] = [];
  for (const p of analysis.topPriorities) { if (!validKeys.has(p.checkKey)) warnings.push(`Dropped unknown priority key: ${p.checkKey}`); }
  for (const key of Object.keys(analysis.recommendations)) { if (!validKeys.has(key)) warnings.push(`Dropped recommendation for unknown key: ${key}`); }
  if (analysis.summary && /fixed|resolved|applied/i.test(analysis.summary) && !/no fixes have been applied/i.test(analysis.summary)) warnings.push("Summary contained fix-claim language; appended safety note.");
  return { ok: warnings.length === 0, warnings };
}
export async function analyzeScan(
  findings: Finding[],
  websiteName: string,
  config?: { provider?: string; model?: string }
): Promise<AiAnalysis> {
  const baseline = buildDeterministic(findings, websiteName);
  const configuredProvider = (config?.provider ?? "").toLowerCase();
  const provider =
    configuredProvider && configuredProvider !== "none" ? configuredProvider : env.ai.provider;
  const model = config?.model?.trim() || env.ai.model;

  if (provider === "none" || !env.ai.apiKey) {
    return baseline;
  }

  try {
    const prompt = buildPrompt(websiteName, findings);
    let content: string;
    if (provider === "gemini") {
      content = await callGemini(prompt, model);
    } else if (provider === "openai") {
      content = await callOpenAiCompatible(prompt, env.ai.baseUrl || "https://api.openai.com/v1", model);
    } else if (provider === "openrouter") {
      content = await callOpenAiCompatible(prompt, env.ai.baseUrl || "https://openrouter.ai/api/v1", model);
    } else {
      return { ...baseline, error: `Unsupported AI provider: ${provider}` };
    }

    const parsed = parseJson(content);
    if (!parsed) return { ...baseline, error: "AI provider returned unparseable JSON" };

    const merged = { ...baseline };
    merged.mode = "ai";
    merged.provider = provider;
    if (parsed.summary && parsed.summary.trim()) merged.summary = parsed.summary.trim();
    if (Array.isArray(parsed.recurringPatterns)) merged.recurringPatterns = parsed.recurringPatterns.slice(0, 10);
    if (Array.isArray(parsed.topPriorities)) {
      merged.topPriorities = parsed.topPriorities.slice(0, 10).filter((p) => p.checkKey);
    }
    if (Array.isArray(parsed.recommendations)) {
      for (const rec of parsed.recommendations) {
        if (!rec.checkKey || !rec.recommendation) continue;
        const existing = merged.recommendations[rec.checkKey];
        merged.recommendations[rec.checkKey] = {
          recommendation: rec.recommendation,
          rootCause: rec.rootCause ?? existing?.rootCause,
          developerSteps: Array.isArray(rec.developerSteps) ? rec.developerSteps.slice(0, 8) : existing?.developerSteps,
        };
      }
    }

    merged.validation = validateAiAnalysis(merged, findings);
    // apply cleanup
    const validKeys = new Set(findings.map((f) => f.key));
    merged.topPriorities = merged.topPriorities.filter((p) => validKeys.has(p.checkKey));
    for (const key of Object.keys(merged.recommendations)) { if (!validKeys.has(key)) delete merged.recommendations[key]; }
    if (merged.summary && /fixed|resolved|applied/i.test(merged.summary) && !/no fixes have been applied/i.test(merged.summary)) {
      merged.summary += " No fixes have been applied by the scanner.";
    }
    return merged;
  } catch (error) {
    return {
      ...baseline,
      error: error instanceof Error ? error.message : "AI analysis failed",
    };
  }
}

export function getAiConfigSummary() {
  return {
    provider: env.ai.provider || "none",
    model: env.ai.model || null,
    configured: env.ai.provider !== "none" && Boolean(env.ai.apiKey),
  };
}

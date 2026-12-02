import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { isPrivateAddress, validateOutboundUrl, UnsafeUrlError } from "../src/lib/scanner/safe-url";
import { computeHealthScore } from "../src/lib/scanner/runner";
import { issueFingerprint, type Finding } from "../src/lib/scanner/types";
import { snapshotToCsv, type ReportSnapshot } from "../src/lib/reports/data";
import { normalizeFrequency, normalizeTechnology } from "../src/lib/validation";
import { normalizeUrlInput } from "../src/lib/utils";

test("SSRF: private and reserved IPv4 ranges are blocked", () => {
  for (const ip of [
    "127.0.0.1",
    "10.0.0.5",
    "172.16.4.2",
    "172.31.255.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "192.0.2.10",
  ]) {
    assert.equal(isPrivateAddress(ip), true, `${ip} should be private`);
  }
});

test("SSRF: public IPv4 and IPv6 addresses are allowed", () => {
  for (const ip of ["1.1.1.1", "8.8.8.8", "93.184.216.34", "192.0.43.8"]) {
    assert.equal(isPrivateAddress(ip), false, `${ip} should be public`);
  }
});

test("SSRF: private IPv6 ranges are blocked", () => {
  for (const ip of ["::1", "::", "fc00::1", "fd12:3456::1", "fe80::1", "::ffff:127.0.0.1"]) {
    assert.equal(isPrivateAddress(ip), true, `${ip} should be private`);
  }
});

test("SSRF: non-http protocols and credentials are rejected", async () => {
  await assert.rejects(() => validateOutboundUrl("file:///etc/passwd"), UnsafeUrlError);
  await assert.rejects(() => validateOutboundUrl("ftp://example.com/file"), UnsafeUrlError);
  await assert.rejects(() => validateOutboundUrl("https://user:pass@example.com"), UnsafeUrlError);
  await assert.rejects(() => validateOutboundUrl("not a url"), UnsafeUrlError);
});

test("SSRF: private IP literals and blocked hostnames are rejected", async () => {
  await assert.rejects(() => validateOutboundUrl("https://127.0.0.1/"), UnsafeUrlError);
  await assert.rejects(() => validateOutboundUrl("https://192.168.0.10/"), UnsafeUrlError);
  await assert.rejects(() => validateOutboundUrl("https://localhost/"), UnsafeUrlError);
  await assert.rejects(() => validateOutboundUrl("https://metadata.google.internal/"), UnsafeUrlError);
});

test("SSRF: disallowed ports are rejected", async () => {
  await assert.rejects(() => validateOutboundUrl("https://example.com:8443/"), UnsafeUrlError);
});

test("SSRF: unresolvable hostnames are classified as DNS failures", async () => {
  await assert.rejects(
    () => validateOutboundUrl("https://nexelt-website-manager-agent-e2e-nonexistent.example/"),
    (error: unknown) => error instanceof UnsafeUrlError && error.code === "dns_failure"
  );
});

test("health score: weighted deductions, warnings at half weight, clamped", () => {
  const finding = (status: Finding["status"], severity: Finding["severity"]): Finding => ({
    key: `check.${status}.${severity}`,
    category: "test",
    label: "Test",
    status,
    severity,
    message: "test",
  });

  assert.equal(computeHealthScore([], false), 100);
  assert.equal(computeHealthScore([finding("PASS", "CRITICAL")], false), 100);
  assert.equal(computeHealthScore([finding("FAIL", "CRITICAL")], false), 75);
  assert.equal(computeHealthScore([finding("FAIL", "HIGH"), finding("FAIL", "LOW")], false), 86);
  assert.equal(computeHealthScore([finding("WARN", "HIGH")], false), 94);
  assert.equal(computeHealthScore([finding("FAIL", "CRITICAL")], true), 0);
  assert.equal(
    computeHealthScore(
      [finding("FAIL", "CRITICAL"), finding("FAIL", "CRITICAL"), finding("FAIL", "CRITICAL"), finding("FAIL", "CRITICAL")],
      false
    ),
    0
  );
});

test("fingerprint: stable across fragments, query strings and trailing slashes", () => {
  const a = issueFingerprint("links.internal", "https://Example.com/blog/post/?utm=1#section");
  const b = issueFingerprint("links.internal", "https://example.com/blog/post");
  assert.equal(a, b);
  assert.notEqual(a, issueFingerprint("links.internal", "https://example.com/blog/other"));
  assert.notEqual(a, issueFingerprint("ssl.expiry", "https://example.com/blog/post"));
  assert.equal(issueFingerprint("dns.resolution", null), issueFingerprint("dns.resolution", ""));
});

test("import normalization: technology and frequency aliases", () => {
  assert.equal(normalizeTechnology("WooCommerce"), "WOOCOMMERCE");
  assert.equal(normalizeTechnology("Elementor"), "ELEMENTOR");
  assert.equal(normalizeTechnology("WP"), "WORDPRESS");
  assert.equal(normalizeTechnology("Laravel"), "LARAVEL");
  assert.equal(normalizeTechnology("Core PHP"), "CORE_PHP");
  assert.equal(normalizeTechnology("Static HTML"), "STATIC");
  assert.equal(normalizeTechnology("unknown platform"), "OTHER");

  assert.equal(normalizeFrequency("Daily"), "DAILY");
  assert.equal(normalizeFrequency("weekly"), "WEEKLY");
  assert.equal(normalizeFrequency("Monthly"), "MONTHLY");
  assert.equal(normalizeFrequency("manual"), "MANUAL");
  assert.equal(normalizeFrequency(""), "MANUAL");
});

test("import normalization: URL input adds https and strips trailing slash", () => {
  assert.equal(normalizeUrlInput("example.com"), "https://example.com");
  assert.equal(normalizeUrlInput("https://example.com/"), "https://example.com");
  assert.equal(normalizeUrlInput("  https://example.com/path/  "), "https://example.com/path");
});

test("report CSV: escaping, headers and empty-period fallback", () => {
  const snapshot: ReportSnapshot = {
    title: "Portfolio report",
    subtitle: "Test",
    type: "PORTFOLIO",
    generatedAt: "2026-12-02T00:00:00.000Z",
    periodStart: "2026-12-01T00:00:00.000Z",
    periodEnd: "2026-12-02T00:00:00.000Z",
    summary: {
      websites: 2,
      healthy: 1,
      warning: 1,
      critical: 0,
      down: 0,
      unknown: 0,
      openIssues: 1,
      criticalIssues: 0,
      highIssues: 1,
      fixedInPeriod: 0,
      averageHealth: 82,
      averagePerformance: 78,
    },
    websites: [],
    issues: [
      {
        id: "issue_1",
        website: "Example, Inc.",
        websiteUrl: "https://example.com",
        clientName: "Example, Inc.",
        title: 'Broken "hero" image',
        severity: "HIGH",
        status: "OPEN",
        category: "images",
        affectedUrl: "https://example.com/a?b=1",
        detectedAt: "2026-12-01T10:00:00.000Z",
        fixedAt: null,
        aiRecommendation: "Replace the missing file\nand re-run the scan.",
        resolutionNotes: null,
      },
    ],
    fixedIssues: [],
  };

  const csv = snapshotToCsv(snapshot);
  assert.match(csv, /^Website,Website URL,Client,Issue title,/);
  assert.match(csv, /"Example, Inc\."/);
  assert.match(csv, /"Broken ""hero"" image"/);
  assert.match(csv, /"Replace the missing file\nand re-run the scan\."/);

  const empty = snapshotToCsv({ ...snapshot, issues: [] });
  assert.match(empty, /No issues in this period/);
  assert.match(empty, /average health 82/);
});

import type { CheckStatus, Severity } from "@prisma/client";
import { sha256 } from "@/lib/crypto";

export type Finding = {
  key: string;
  category: string;
  label: string;
  status: CheckStatus;
  severity?: Severity | null;
  message: string;
  details?: Record<string, unknown>;
  affectedUrl?: string;
};

export type PageSnapshot = {
  url: string;
  finalUrl: string;
  status: number;
  title: string;
  metaDescription: string;
  canonical: string;
  lang: string;
  h1: string[];
  images: { src: string; alt: string | null }[];
  links: { href: string; text: string; internal: boolean }[];
  forms: { action: string; method: string; inputs: number; external: boolean }[];
  scriptErrors: string[];
  consoleErrors: string[];
  failedRequests: { url: string; error: string }[];
  stylesheets: string[];
  scripts: string[];
  metaRefresh: string | null;
  inlineRedirect: string | null;
  hasViewport: boolean;
  hasFaviconLink: boolean;
  htmlBytes: number;
  loadTimeMs: number;
  duplicateIds: string[];
  externalScriptHosts: string[];
  linksToExternalFromScript: string[];
};

export type SslInfo = {
  valid: boolean;
  authorized: boolean;
  expiresAt: string | null;
  daysRemaining: number | null;
  issuer?: string;
  subject?: string;
  protocol?: string;
  error?: string;
};

export type WebsiteScanTarget = {
  id: string;
  name: string;
  url: string;
  technology: string;
  clientName: string;
  wpIntegrationEnabled: boolean;
  integrationSecret: string | null;
  authorized: boolean;
  paymentGatewayName: string | null;
  paymentGatewayUrl: string | null;
};

export type ScanContext = {
  target: WebsiteScanTarget;
  startUrl: string;
  origin: string;
  host: string;
  settings: {
    sslWarningDays: number;
  };
  checks: Finding[];
  page?: PageSnapshot;
  ssl?: SslInfo;
  detectedTechnology?: string;
  integrationData?: Record<string, unknown> | null;
  logger: (message: string) => void;
};

export function addFinding(ctx: ScanContext, finding: Finding): void {
  ctx.checks.push(finding);
}

export function pass(
  ctx: ScanContext,
  key: string,
  category: string,
  label: string,
  message: string,
  details?: Record<string, unknown>
): void {
  addFinding(ctx, { key, category, label, status: "PASS", message, details });
}

export function warn(
  ctx: ScanContext,
  key: string,
  category: string,
  label: string,
  message: string,
  severity: Severity = "MEDIUM",
  details?: Record<string, unknown>,
  affectedUrl?: string
): void {
  addFinding(ctx, { key, category, label, status: "WARN", severity, message, details, affectedUrl });
}

export function fail(
  ctx: ScanContext,
  key: string,
  category: string,
  label: string,
  message: string,
  severity: Severity = "HIGH",
  details?: Record<string, unknown>,
  affectedUrl?: string
): void {
  addFinding(ctx, { key, category, label, status: "FAIL", severity, message, details, affectedUrl });
}

export function info(
  ctx: ScanContext,
  key: string,
  category: string,
  label: string,
  message: string,
  details?: Record<string, unknown>
): void {
  addFinding(ctx, { key, category, label, status: "INFO", message, details });
}

export function skip(
  ctx: ScanContext,
  key: string,
  category: string,
  label: string,
  reason: string,
  details?: Record<string, unknown>
): void {
  addFinding(ctx, { key, category, label, status: "SKIP", message: reason, details });
}

export function errorFinding(
  ctx: ScanContext,
  key: string,
  category: string,
  label: string,
  message: string,
  details?: Record<string, unknown>
): void {
  addFinding(ctx, { key, category, label, status: "ERROR", severity: "MEDIUM", message, details });
}

export function issueFingerprint(checkKey: string, affectedUrl?: string | null): string {
  return sha256(`${checkKey}|${normalizeForFingerprint(affectedUrl ?? "")}`);
}

function normalizeForFingerprint(value: string): string {
  try {
    const url = new URL(value);
    url.hash = "";
    url.search = "";
    return `${url.origin}${url.pathname.replace(/\/+$/, "") || "/"}`;
  } catch {
    return value.trim().toLowerCase();
  }
}

export const SCANNER_VERSION = "1.0.0";

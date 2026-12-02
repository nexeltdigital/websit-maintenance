import dns from "node:dns/promises";
import net from "node:net";
import { env } from "@/lib/env";

export class UnsafeUrlError extends Error {
  code: "blocked" | "dns_failure";

  constructor(message: string, code: "blocked" | "dns_failure" = "blocked") {
    super(message);
    this.name = "UnsafeUrlError";
    this.code = code;
  }
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "metadata.google.internal",
  "metadata",
]);

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 192 && b === 0 && (parts[2] === 0 || parts[2] === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIPv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === "::1" || normalized === "::") return true;
  if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true;
  if (normalized.startsWith("fe8") || normalized.startsWith("fe9") || normalized.startsWith("fea") || normalized.startsWith("feb")) return true;
  if (normalized.startsWith("::ffff:")) return isPrivateIPv4(normalized.slice(7));
  return false;
}

export function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) return isPrivateIPv4(ip);
  if (net.isIPv6(ip)) return isPrivateIPv6(ip);
  return true;
}

export type ValidatedUrl = {
  url: URL;
  addresses: string[];
};

/**
 * Validates a URL for outbound scanning and resolves its DNS records.
 *
 * This is the primary SSRF gate: only http(s), allow-listed ports, public
 * hostnames and public IP addresses are permitted. Hostnames are resolved
 * before every request and on every redirect hop.
 */
export async function validateOutboundUrl(input: string): Promise<ValidatedUrl> {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new UnsafeUrlError("Invalid URL");
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new UnsafeUrlError("Only http(s) URLs are allowed");
  }
  if (url.protocol === "http:" && !env.scan.allowHttp) {
    throw new UnsafeUrlError("HTTP is disabled; only HTTPS websites may be scanned");
  }
  if (url.username || url.password) {
    throw new UnsafeUrlError("URLs with embedded credentials are not allowed");
  }
  if (url.hostname.length === 0) throw new UnsafeUrlError("Missing hostname");

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (BLOCKED_HOSTNAMES.has(host)) throw new UnsafeUrlError("Local hostnames are blocked");
  if (host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".home.arpa")) {
    throw new UnsafeUrlError("Internal hostnames are blocked");
  }

  const port = url.port ? Number.parseInt(url.port, 10) : url.protocol === "https:" ? 443 : 80;
  if (!env.scan.allowedPorts.includes(port)) {
    throw new UnsafeUrlError(`Port ${port} is not allowed for scanning`);
  }

  if (net.isIP(host)) {
    if (!env.scan.allowPrivate && isPrivateAddress(host)) {
      throw new UnsafeUrlError("Private or reserved IP addresses are blocked");
    }
    return { url, addresses: [host] };
  }

  let records: { address: string; family: number }[];
  try {
    records = await dns.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new UnsafeUrlError(`DNS resolution failed for ${host}`, "dns_failure");
  }
  if (records.length === 0) throw new UnsafeUrlError("Hostname did not resolve", "dns_failure");

  if (!env.scan.allowPrivate) {
    for (const record of records) {
      if (isPrivateAddress(record.address)) {
        throw new UnsafeUrlError("Hostname resolves to a private or reserved address");
      }
    }
  }

  return { url, addresses: records.map((r) => r.address) };
}

export async function assertSafeRedirect(from: string, to: string): Promise<URL> {
  const next = new URL(to, from);
  const validated = await validateOutboundUrl(next.toString());
  return validated.url;
}

export function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

export function normalizeScanUrl(input: string): string {
  let value = input.trim();
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
  const url = new URL(value);
  url.hash = "";
  if (url.pathname === "/" && !url.search) {
    return url.origin + "/";
  }
  return url.toString();
}

import { env } from "@/lib/env";
import { assertSafeRedirect, UnsafeUrlError, validateOutboundUrl } from "./safe-url";

export type FetchResult = {
  ok: boolean;
  status: number;
  statusText: string;
  headers: Headers;
  body: string;
  finalUrl: string;
  redirects: { from: string; to: string; status: number }[];
  timeMs: number;
  bytes: number;
  error?: string;
};

export type SafeFetchOptions = {
  method?: "GET" | "HEAD" | "POST";
  timeoutMs?: number;
  maxRedirects?: number;
  headers?: Record<string, string>;
  body?: string;
  maxBytes?: number;
  readBody?: boolean;
};

/**
 * Process-wide outbound request pacing. Prevents a single scan (or multiple
 * parallel scans) from hammering one client's hosting.
 */
let nextAvailable = 0;
const spacingMs = Math.ceil(60000 / Math.max(1, env.scan.requestsPerMinute));

async function pace(): Promise<void> {
  const now = Date.now();
  const wait = Math.max(0, nextAvailable - now);
  nextAvailable = Math.max(now, nextAvailable) + spacingMs;
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}

const USER_AGENT = `Nexelt Website Manager Agent-Monitor/1.0 (+${env.appUrl}; read-only maintenance checks)`;

/** SSRF-safe fetch with manual redirect validation and response size caps. */
export async function safeFetch(input: string, options: SafeFetchOptions = {}): Promise<FetchResult> {
  const method = options.method ?? "GET";
  const timeoutMs = options.timeoutMs ?? env.scan.pageTimeoutMs;
  const maxRedirects = options.maxRedirects ?? 5;
  const maxBytes = options.maxBytes ?? 2 * 1024 * 1024;
  const readBody = options.readBody ?? method !== "HEAD";

  const redirects: FetchResult["redirects"] = [];
  let current = input;
  const started = Date.now();

  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const validated = await validateOutboundUrl(current);
      await pace();

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let response: Response;
      try {
        response = await fetch(validated.url.toString(), {
          method,
          redirect: "manual",
          signal: controller.signal,
          headers: {
            "User-Agent": USER_AGENT,
            Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.9",
            ...options.headers,
          },
          body: options.body,
        });
      } finally {
        clearTimeout(timer);
      }

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) {
          const body = readBody ? await readLimited(response, maxBytes) : "";
          return {
            ok: response.ok,
            status: response.status,
            statusText: response.statusText,
            headers: response.headers,
            body,
            finalUrl: validated.url.toString(),
            redirects,
            timeMs: Date.now() - started,
            bytes: body.length,
          };
        }
        if (hop === maxRedirects) {
          throw new Error(`Too many redirects (more than ${maxRedirects})`);
        }
        const next = await assertSafeRedirect(validated.url.toString(), location);
        redirects.push({ from: validated.url.toString(), to: next.toString(), status: response.status });
        current = next.toString();
        continue;
      }

      const body = readBody ? await readLimited(response, maxBytes) : "";
      return {
        ok: response.ok,
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
        body,
        finalUrl: validated.url.toString(),
        redirects,
        timeMs: Date.now() - started,
        bytes: body.length,
      };
    }
    throw new Error("Redirect limit exceeded");
  } catch (error) {
    const message =
      error instanceof UnsafeUrlError
        ? error.message
        : error instanceof Error && error.name === "AbortError"
          ? `Request timed out after ${timeoutMs}ms`
          : error instanceof Error
            ? error.message
            : "Request failed";
    return {
      ok: false,
      status: 0,
      statusText: "ERROR",
      headers: new Headers(),
      body: "",
      finalUrl: input,
      redirects,
      timeMs: Date.now() - started,
      bytes: 0,
      error: message,
    };
  }
}

async function readLimited(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const remaining = maxBytes - total;
      const slice = value.byteLength > remaining ? value.slice(0, remaining) : value;
      chunks.push(slice);
      total += slice.byteLength;
    }
  } finally {
    reader.cancel().catch(() => undefined);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString("utf8");
}

export function headerValue(headers: Headers, name: string): string | null {
  return headers.get(name);
}

export function hasHeader(headers: Headers, name: string): boolean {
  const value = headers.get(name);
  return Boolean(value && value.trim().length > 0);
}

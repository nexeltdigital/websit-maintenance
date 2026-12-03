import { NextResponse } from "next/server";
import { HttpError } from "./auth";

export const PUBLIC_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

export function publicJson(data: unknown, init?: ResponseInit) {
  const headers = new Headers(init?.headers);
  for (const [name, value] of Object.entries(PUBLIC_CORS_HEADERS)) {
    headers.set(name, value);
  }
  return NextResponse.json(data, { ...init, headers });
}

export function publicOptions() {
  return new NextResponse(null, { status: 204, headers: PUBLIC_CORS_HEADERS });
}

/** Keep CORS headers on validation/rate-limit errors so widgets can read them. */
export function withPublicCors(response: NextResponse) {
  for (const [name, value] of Object.entries(PUBLIC_CORS_HEADERS)) {
    response.headers.set(name, value);
  }
  return response;
}

/**
 * Client widgets use `sendBeacon`, which is restricted to simple content types
 * and may deliver a JSON string as text/plain. Parse either representation.
 */
export async function readPublicJson<T = unknown>(request: Request): Promise<T> {
  const text = await request.text();
  if (!text) throw new HttpError(400, "Request body is required", "invalid_body");
  if (text.length > 20_000) throw new HttpError(413, "Request body is too large", "payload_too_large");
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(400, "Invalid JSON body", "invalid_body");
  }
}

import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { HttpError } from "./auth";

export function ok<T>(data: T, init?: ResponseInit) {
  return NextResponse.json(data, init);
}

export function fail(message: string, status = 400, code = "error", details?: unknown) {
  return NextResponse.json({ error: { message, code, details } }, { status });
}

export function handleApiError(error: unknown) {
  if (error instanceof HttpError) {
    return fail(error.message, error.status, error.code);
  }
  if (error instanceof ZodError) {
    return fail("Validation failed", 422, "validation_error", error.issues);
  }
  const message = error instanceof Error ? error.message : "Unexpected error";
  console.error("[api]", message);
  return fail("Internal server error", 500, "internal_error");
}

export async function readJson<T = unknown>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    throw new HttpError(400, "Invalid JSON body", "invalid_body");
  }
}

export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return request.headers.get("x-real-ip") ?? "unknown";
}

export function getPagination(url: URL, defaultLimit = 25) {
  const page = Math.max(1, Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1);
  const limit = Math.min(200, Math.max(1, Number.parseInt(url.searchParams.get("limit") ?? String(defaultLimit), 10) || defaultLimit));
  return { page, limit, skip: (page - 1) * limit };
}

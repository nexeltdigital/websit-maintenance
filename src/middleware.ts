import { NextResponse } from "next/server";

const PUBLIC_PATHS = ["/login", "/api/auth/login", "/api/health", "/monitor.js"];
const PUBLIC_PREFIXES = ["/_next", "/favicon", "/images/", "/api/public/", "/api/internal/cron/"];

/**
 * Edge middleware performs a cheap, non-cryptographic gate only:
 * it checks that a session cookie shaped like a JWT is present.
 *
 * The signature is verified in the Node runtime on every request that matters:
 *  - the authenticated app layout calls getCurrentUser() and redirects;
 *  - every API route calls requireUser()/requireRole().
 *
 * Keeping verification out of the Edge bundle avoids relying on build-time
 * inlining of AUTH_SECRET, which is not guaranteed for arbitrary secrets.
 */
export async function middleware(request: Request) {
  const url = new URL(request.url);
  const { pathname } = url;

  if (
    PUBLIC_PATHS.includes(pathname) ||
    PUBLIC_PREFIXES.some((p) => pathname.startsWith(p))
  ) {
    return NextResponse.next();
  }

  const cookie = request.headers.get("cookie") ?? "";
  const match = cookie.match(/(?:^|;\s*)nwma_session=([^;]+)/);
  const token = match?.[1];
  const looksLikeJwt = typeof token === "string" && token.split(".").length === 3;

  if (!looksLikeJwt) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { error: { message: "Authentication required", code: "unauthenticated" } },
        { status: 401 }
      );
    }
    const login = new URL("/login", url);
    login.searchParams.set("next", pathname);
    return NextResponse.redirect(login);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};

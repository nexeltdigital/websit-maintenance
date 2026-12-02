import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import { createSessionToken, SESSION_COOKIE } from "@/lib/auth";
import { loginSchema } from "@/lib/validation";
import { handleApiError, readJson, clientIp } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { audit } from "@/lib/audit";
import { env } from "@/lib/env";

export async function POST(request: Request) {
  try {
    const ip = clientIp(request);
    const body = await readJson(request);
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { message: "Enter a valid email and password.", code: "invalid_credentials" } },
        { status: 422 }
      );
    }

    const limit = await rateLimit(`login:${ip}:${parsed.data.email.toLowerCase()}`, 10, 15 * 60);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: { message: "Too many login attempts. Try again later.", code: "rate_limited" } },
        { status: 429 }
      );
    }

    const user = await prisma.user.findUnique({ where: { email: parsed.data.email.toLowerCase() } });
    const valid = user ? await bcrypt.compare(parsed.data.password, user.passwordHash) : false;

    if (!user || !valid || !user.active) {
      await audit({
        userId: user?.id ?? null,
        action: "auth.login_failed",
        entity: "User",
        entityId: user?.id ?? null,
        ip,
        userAgent: request.headers.get("user-agent"),
      });
      return NextResponse.json(
        { error: { message: "Invalid email or password.", code: "invalid_credentials" } },
        { status: 401 }
      );
    }

    const token = await createSessionToken({
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    });

    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await audit({
      userId: user.id,
      action: "auth.login",
      entity: "User",
      entityId: user.id,
      ip,
      userAgent: request.headers.get("user-agent"),
    });

    const response = NextResponse.json({
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    });
    response.cookies.set({
      name: SESSION_COOKIE,
      value: token,
      httpOnly: true,
      secure: env.isProd,
      sameSite: "lax",
      path: "/",
      maxAge: env.authSessionHours * 3600,
    });
    return response;
  } catch (error) {
    return handleApiError(error);
  }
}

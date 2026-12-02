import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { env } from "./env";
import { prisma } from "./db";
import type { Role } from "@prisma/client";

export const SESSION_COOKIE = "nwma_session";

export type SessionUser = {
  id: string;
  email: string;
  name: string;
  role: Role;
};

const secret = new TextEncoder().encode(env.authSecret);

export async function createSessionToken(user: SessionUser): Promise<string> {
  return new SignJWT({
    email: user.email,
    name: user.name,
    role: user.role,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt()
    .setIssuer("nexelt-website-manager-agent")
    .setAudience("nexelt-website-manager-agent-web")
    .setExpirationTime(`${env.authSessionHours}h`)
    .sign(secret);
}

export async function verifySessionToken(token: string): Promise<SessionUser | null> {
  try {
    const { payload } = await jwtVerify(token, secret, {
      issuer: "nexelt-website-manager-agent",
      audience: "nexelt-website-manager-agent-web",
    });
    if (!payload.sub || !payload.email || !payload.role) return null;
    return {
      id: payload.sub,
      email: String(payload.email),
      name: String(payload.name ?? ""),
      role: payload.role as Role,
    };
  } catch {
    return null;
  }
}

export async function getSession(): Promise<SessionUser | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return verifySessionToken(token);
}

export async function getCurrentUser(): Promise<SessionUser | null> {
  const session = await getSession();
  if (!session) return null;
  const user = await prisma.user.findUnique({
    where: { id: session.id },
    select: { id: true, email: true, name: true, role: true, active: true },
  });
  if (!user || !user.active) return null;
  return { id: user.id, email: user.email, name: user.name, role: user.role };
}

export const roleRank: Record<Role, number> = { VIEWER: 1, DEVELOPER: 2, ADMIN: 3 };

export function hasRole(user: SessionUser, minimum: Role): boolean {
  return roleRank[user.role] >= roleRank[minimum];
}

export async function setSessionCookie(token: string) {
  const store = await cookies();
  return store.set({
    name: SESSION_COOKIE,
    value: token,
    httpOnly: true,
    secure: env.isProd,
    sameSite: "lax",
    path: "/",
    maxAge: env.authSessionHours * 60 * 60,
  });
}

export async function clearSessionCookie() {
  const store = await cookies();
  store.set({
    name: SESSION_COOKIE,
    value: "",
    httpOnly: true,
    secure: env.isProd,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, message: string, code = "error") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function requireUser(minimum: Role = "VIEWER"): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new HttpError(401, "Authentication required", "unauthenticated");
  if (!hasRole(user, minimum)) throw new HttpError(403, "Insufficient permissions", "forbidden");
  return user;
}

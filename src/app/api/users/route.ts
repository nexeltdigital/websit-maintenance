import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handleApiError, ok, readJson, clientIp } from "@/lib/api";
import { userCreateSchema } from "@/lib/validation";
import { audit } from "@/lib/audit";

export async function GET() {
  try {
    await requireUser("ADMIN");
    const users = await prisma.user.findMany({
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        active: true,
        lastLoginAt: true,
        createdAt: true,
        _count: { select: { assignedIssues: true, assignedWebsites: true } },
      },
      orderBy: { name: "asc" },
    });
    return ok({ users });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const admin = await requireUser("ADMIN");
    const data = userCreateSchema.parse(await readJson(request));
    const existing = await prisma.user.findUnique({ where: { email: data.email.toLowerCase() } });
    if (existing) throw new HttpError(409, "A user with this email already exists.", "duplicate_email");

    const user = await prisma.user.create({
      data: {
        email: data.email.toLowerCase(),
        name: data.name,
        passwordHash: await bcrypt.hash(data.password, 12),
        role: data.role,
      },
      select: { id: true, email: true, name: true, role: true, active: true, createdAt: true },
    });

    await audit({
      userId: admin.id,
      action: "user.created",
      entity: "User",
      entityId: user.id,
      meta: { email: user.email, role: user.role },
      ip: clientIp(request),
      userAgent: request.headers.get("user-agent"),
    });
    return ok({ user }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}

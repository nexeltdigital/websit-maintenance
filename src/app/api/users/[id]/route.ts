import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handleApiError, ok, readJson, clientIp } from "@/lib/api";
import { audit } from "@/lib/audit";

type Params = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  role: z.enum(["ADMIN", "DEVELOPER", "VIEWER"]).optional(),
  active: z.boolean().optional(),
  password: z.string().min(10).max(200).optional(),
});

export async function PATCH(request: Request, { params }: Params) {
  try {
    const admin = await requireUser("ADMIN");
    const { id } = await params;
    const data = patchSchema.parse(await readJson(request));
    const existing = await prisma.user.findUnique({ where: { id } });
    if (!existing) throw new HttpError(404, "User not found", "not_found");

    if (id === admin.id && data.active === false) {
      throw new HttpError(422, "You cannot deactivate your own account.", "invalid_operation");
    }
    if (id === admin.id && data.role && data.role !== "ADMIN") {
      throw new HttpError(422, "You cannot remove your own administrator role.", "invalid_operation");
    }

    const update: Record<string, unknown> = {};
    if (data.name) update.name = data.name;
    if (data.role) update.role = data.role;
    if (data.active !== undefined) update.active = data.active;
    if (data.password) update.passwordHash = await bcrypt.hash(data.password, 12);

    const user = await prisma.user.update({
      where: { id },
      data: update,
      select: { id: true, email: true, name: true, role: true, active: true },
    });

    await audit({
      userId: admin.id,
      action: "user.updated",
      entity: "User",
      entityId: id,
      meta: { fields: Object.keys(update), email: user.email },
      ip: clientIp(request),
      userAgent: request.headers.get("user-agent"),
    });

    return ok({ user });
  } catch (error) {
    return handleApiError(error);
  }
}

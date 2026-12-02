import { requireUser } from "@/lib/auth";
import { handleApiError, ok, readJson } from "@/lib/api";
import { markNotificationsRead } from "@/lib/notifications";

export async function POST(request: Request) {
  try {
    await requireUser();
    const body = await readJson<{ ids?: string[] }>(request).catch(() => ({ ids: [] as string[] }));
    const count = await markNotificationsRead(body.ids);
    return ok({ updated: count });
  } catch (error) {
    return handleApiError(error);
  }
}

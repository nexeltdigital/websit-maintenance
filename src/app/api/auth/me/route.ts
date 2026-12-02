import { getCurrentUser } from "@/lib/auth";
import { handleApiError, fail, ok } from "@/lib/api";
import { getAiConfigSummary } from "@/lib/ai";
import { getSettings } from "@/lib/settings";

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user) return fail("Authentication required", 401, "unauthenticated");
    const [settings, ai] = await Promise.all([getSettings(), Promise.resolve(getAiConfigSummary())]);
    return ok({ user, ai, settings: { maintenanceWindow: settings.maintenanceWindow } });
  } catch (error) {
    return handleApiError(error);
  }
}

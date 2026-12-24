import { requireUser } from "@/lib/auth";
import { fail, handleApiError, ok, readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { maskRecipient } from "@/lib/nexelt";
import { configured, getWhatsAppSettings, provider, sendTestWhatsApp, webhookConfigured, whatsappSchema } from "@/lib/whatsapp";

export async function GET() {
  try {
    await requireUser("ADMIN");
    const settings = await getWhatsAppSettings();
    const rows = await prisma.whatsAppDelivery.findMany({
      select: { id: true, kind: true, recipient: true, status: true, attempts: true, errorCode: true, updatedAt: true },
      orderBy: { updatedAt: "desc" }, take: 20,
    });
    return ok({
      settings, provider: provider(), configured: configured(),
      webhook: provider() === "meta" && webhookConfigured(),
      logs: rows.map(row => ({ ...row, recipient: maskRecipient(row.recipient) })),
    });
  } catch (error) { return handleApiError(error); }
}

export async function PATCH(request: Request) {
  try {
    const user = await requireUser("ADMIN");
    const settings = whatsappSchema.parse(await readJson(request));
    if (settings.enabled && !configured()) return fail("Set the WhatsApp server credentials first.");
    const key = "whatsapp";
    await prisma.$transaction([
      prisma.setting.upsert({ where: { key }, update: { value: settings }, create: { key, value: settings } }),
      prisma.whatsAppDelivery.updateMany({
        where: {
          status: { in: ["pending", "retry"] },
          ...(settings.enabled ? { recipient: { notIn: settings.recipients } } : {}),
        },
        data: { status: "cancelled", nextAttempt: null },
      }),
    ]);
    await audit({ userId: user.id, action: "whatsapp.updated", entity: "Setting", entityId: key,
      meta: { enabled: settings.enabled, recipientCount: settings.recipients.length } });
    return ok({ settings });
  } catch (error) { return handleApiError(error); }
}

export async function POST(request: Request) {
  try {
    const user = await requireUser("ADMIN");
    const body = await readJson<{ confirm?: boolean; recipient?: string }>(request);
    if (body?.confirm !== true) return fail("Confirm the test first.");
    const recipient = (body.recipient ?? "").trim();
    if (!/^\+?[1-9]\d{7,14}$/.test(recipient)) return fail("Enter a valid international phone number.");
    const normalized = "+" + recipient.replace(/^\+/, "");
    const settings = await getWhatsAppSettings();
    if (!settings.recipients.includes(normalized)) return fail("Choose one of the saved recipients.");
    if (!settings.enabled || !configured() || !(await getSettings()).notificationsEnabled) {
      return fail("Enable outbound notifications and configure WhatsApp first.");
    }
    const accepted = await sendTestWhatsApp(settings, normalized);
    await audit({ userId: user.id, action: "whatsapp.test", entity: "Setting", entityId: "whatsapp",
      meta: { provider: provider(), accepted, recipient: maskRecipient(normalized) } });
    return ok({ accepted, total: 1, recipient: maskRecipient(normalized) });
  } catch (error) { return handleApiError(error); }
}

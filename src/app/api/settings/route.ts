import { accessSync, constants } from "node:fs";
import { requireUser } from "@/lib/auth";
import { handleApiError, ok, readJson, clientIp } from "@/lib/api";
import { settingsSchema } from "@/lib/validation";
import { getSettings, updateSettings, defaultSettings } from "@/lib/settings";
import { env } from "@/lib/env";
import { getAiConfigSummary } from "@/lib/ai";
import { audit } from "@/lib/audit";
import { configured, provider } from "@/lib/whatsapp";

export async function GET() {
  try {
    await requireUser();
    const settings = await getSettings();
    let sendmail = false;
    if (!env.notifications.smtp.host) {
      try {
        accessSync(process.env.SENDMAIL_PATH?.trim() || "/usr/sbin/sendmail", constants.X_OK);
        sendmail = true;
      } catch { /* Local mail transport unavailable. */ }
    }
    return ok({
      settings,
      defaults: defaultSettings,
      runtime: {
        scanConcurrency: env.scan.concurrency,
        requestsPerMinute: env.scan.requestsPerMinute,
        lighthouseEnabled: env.scan.lighthouseEnabled,
        chromeConfigured: Boolean(env.scan.chromePath),
        redisConfigured: Boolean(env.redisUrl),
        ai: getAiConfigSummary(),
        notifications: {
          channels: env.notifications.channels,
          emailConfigured: Boolean((env.notifications.smtp.host || sendmail) && (env.notifications.emailTo || env.notifications.emailCc)),
          slackConfigured: Boolean(env.notifications.slackWebhookUrl),
          webhookConfigured: Boolean(env.notifications.webhookUrl),
        },
        whatsapp: {
          provider: provider(),
          configured: configured(),
          dailyTemplate: env.whatsapp.dailyTemplate,
          reportTime: env.whatsapp.reportTime,
          timezone: env.whatsapp.timezone,
        },
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const user = await requireUser("ADMIN");
    const data = settingsSchema.parse(await readJson(request));
    const settings = await updateSettings(data);
    await audit({
      userId: user.id,
      action: "settings.updated",
      entity: "Setting",
      entityId: "platform",
      meta: data,
      ip: clientIp(request),
      userAgent: request.headers.get("user-agent"),
    });
    return ok({ settings });
  } catch (error) {
    return handleApiError(error);
  }
}

import { prisma } from "./db";

export type PlatformSettings = {
  scanConcurrency: number;
  requestsPerMinute: number;
  notificationsEnabled: boolean;
  notificationChannels: string[];
  sslWarningDays: number;
  performanceDropThreshold: number;
  aiProvider: string;
  aiModel: string;
  dailyDigest: boolean;
  /** Preferred daily report time in HH:MM (24h), interpreted in scanTimezone. */
  dailyDigestTime: string;
  maintenanceWindow: string;
  defaultFrequency: string;
  /** Preferred daily/weekly/monthly scan time in HH:MM (24h). Empty = rolling schedule. */
  scheduledScanTime: string;
  /** IANA timezone for scheduledScanTime, e.g. "Asia/Kolkata". */
  scanTimezone: string;
};

export const defaultSettings: PlatformSettings = {
  scanConcurrency: 2,
  requestsPerMinute: 30,
  notificationsEnabled: true,
  notificationChannels: ["console"],
  sslWarningDays: 21,
  performanceDropThreshold: 15,
  aiProvider: "none",
  aiModel: "",
  dailyDigest: true,
  dailyDigestTime: "09:00",
  maintenanceWindow: "",
  defaultFrequency: "WEEKLY",
  scheduledScanTime: "08:00",
  scanTimezone: "Asia/Kolkata",
};

export async function getSettings(): Promise<PlatformSettings> {
  try {
    const row = await prisma.setting.findUnique({ where: { key: "platform" } });
    if (!row) return defaultSettings;
    return { ...defaultSettings, ...(row.value as Partial<PlatformSettings>) };
  } catch {
    return defaultSettings;
  }
}

export async function updateSettings(patch: Partial<PlatformSettings>): Promise<PlatformSettings> {
  const current = await getSettings();
  const next = { ...current, ...patch };
  await prisma.setting.upsert({
    where: { key: "platform" },
    create: { key: "platform", value: next },
    update: { value: next },
  });
  return next;
}

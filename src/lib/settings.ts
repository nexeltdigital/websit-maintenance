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
  maintenanceWindow: string;
  defaultFrequency: string;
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
  dailyDigest: false,
  maintenanceWindow: "",
  defaultFrequency: "WEEKLY",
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

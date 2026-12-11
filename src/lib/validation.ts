import { z } from "zod";

export const technologies = [
  "WORDPRESS",
  "ELEMENTOR",
  "WOOCOMMERCE",
  "LARAVEL",
  "CORE_PHP",
  "STATIC",
  "OTHER",
] as const;

export const frequencies = ["DAILY", "WEEKLY", "MONTHLY", "MANUAL"] as const;
export const severities = ["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const;
export const issueStatuses = ["OPEN", "IN_PROGRESS", "FIXED", "IGNORED"] as const;

export const websiteCreateSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(160),
  url: z.string().trim().url("A valid URL is required").max(500),
  clientName: z.string().trim().min(1, "Client name is required").max(160),
  technology: z.enum(technologies).default("OTHER"),
  hostingProvider: z.string().trim().max(160).optional().nullable(),
  serverType: z.string().trim().max(160).optional().nullable(),
  frequency: z.enum(frequencies).default("WEEKLY"),
  assignedDeveloperId: z.string().trim().optional().nullable(),
  notes: z.string().trim().max(5000).optional().nullable(),
  tags: z.array(z.string().trim().max(50)).max(20).optional(),
  authorized: z.boolean().optional(),
  monitoringEnabled: z.boolean().optional(),
  wpIntegrationEnabled: z.boolean().optional(),
  integrationSecret: z.string().trim().max(200).optional().nullable(),
  paymentGatewayName: z.string().trim().max(80).optional().nullable(),
  paymentGatewayUrl: z.string().trim().url("A valid gateway URL is required").max(500).optional().nullable().or(z.literal("")),
});

export const websiteUpdateSchema = websiteCreateSchema.partial();

export const issueUpdateSchema = z.object({
  status: z.enum(issueStatuses).optional(),
  severity: z.enum(severities).optional(),
  reviewStatus: z.enum(["CONFIRMED", "NEEDS_REVIEW", "DISMISSED"]).optional(),
  assignedDeveloperId: z.string().nullable().optional(),
  resolutionNotes: z.string().max(5000).nullable().optional(),
});

export const commentSchema = z.object({
  body: z.string().trim().min(1, "Comment cannot be empty").max(5000),
});

export const bulkScanSchema = z.object({
  websiteIds: z.array(z.string()).min(1).max(500).optional(),
  all: z.boolean().optional(),
});

export const importRowSchema = z.object({
  name: z.string().trim().min(1),
  url: z.string().trim().min(3),
  clientName: z.string().trim().min(1),
  technology: z.string().trim().optional(),
  hostingProvider: z.string().trim().optional(),
  serverType: z.string().trim().optional(),
  frequency: z.string().trim().optional(),
  assignedDeveloperEmail: z.string().trim().optional(),
  notes: z.string().trim().optional(),
  tags: z.string().trim().optional(),
});

export const reportRequestSchema = z.object({
  type: z.enum(["PORTFOLIO", "CLIENT", "WEBSITE", "DAILY", "WEEKLY"]),
  format: z.enum(["PDF", "CSV"]).default("PDF"),
  websiteId: z.string().optional(),
  clientName: z.string().optional(),
  periodStart: z.string().datetime().optional(),
  periodEnd: z.string().datetime().optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(200),
});

export const userCreateSchema = z.object({
  email: z.string().trim().email(),
  name: z.string().trim().min(2).max(120),
  password: z.string().min(10, "Password must be at least 10 characters").max(200),
  role: z.enum(["ADMIN", "DEVELOPER", "VIEWER"]).default("DEVELOPER"),
});

export const settingsSchema = z.object({
  scanConcurrency: z.number().int().min(1).max(16).optional(),
  requestsPerMinute: z.number().int().min(1).max(300).optional(),
  notificationsEnabled: z.boolean().optional(),
  notificationChannels: z.array(z.enum(["console", "email", "slack", "webhook"])).optional(),
  sslWarningDays: z.number().int().min(1).max(90).optional(),
  performanceDropThreshold: z.number().int().min(1).max(100).optional(),
  aiProvider: z.enum(["none", "openai", "gemini", "openrouter"]).optional(),
  aiModel: z.string().max(120).optional(),
  dailyDigest: z.boolean().optional(),
  dailyDigestTime: z.string().regex(/^$|^([01]\d|2[0-3]):([0-5]\d)$/, "Use HH:MM (24h)").optional(),
  maintenanceWindow: z.string().max(120).optional(),
  defaultFrequency: z.enum(frequencies).optional(),
  scheduledScanTime: z.string().regex(/^$|^([01]\d|2[0-3]):([0-5]\d)$/, "Use HH:MM (24h) or leave empty").optional(),
  scanTimezone: z.string().max(80).optional(),
});

export function normalizeTechnology(value?: string | null): (typeof technologies)[number] {
  const v = (value ?? "").toLowerCase().replace(/[\s_-]/g, "");
  if (v.includes("woo")) return "WOOCOMMERCE";
  if (v.includes("elementor")) return "ELEMENTOR";
  if (v.includes("wordpress") || v === "wp") return "WORDPRESS";
  if (v.includes("laravel")) return "LARAVEL";
  if (v.includes("corephp") || v === "php") return "CORE_PHP";
  if (v.includes("static") || v.includes("html")) return "STATIC";
  return "OTHER";
}

export function normalizeFrequency(value?: string | null): (typeof frequencies)[number] {
  const v = (value ?? "").toLowerCase().trim();
  if (v.startsWith("man")) return "MANUAL";
  if (v.startsWith("d")) return "DAILY";
  if (v.startsWith("w")) return "WEEKLY";
  if (v.startsWith("m")) return "MONTHLY";
  return "MANUAL";
}

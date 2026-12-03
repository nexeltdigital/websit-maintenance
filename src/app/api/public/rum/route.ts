import { z } from "zod";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/api";
import { clientIp } from "@/lib/api";
import { HttpError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { publicJson, publicOptions, readPublicJson, withPublicCors } from "@/lib/public-api";
import { sanitizePath, VITAL_NAMES } from "@/lib/client-signals";

const schema = z.object({
  key: z.string().trim().min(8).max(100),
  path: z.string().max(500).optional().nullable(),
  device: z.enum(["mobile", "tablet", "desktop"]).optional().nullable(),
  connection: z.string().max(50).optional().nullable(),
  metrics: z
    .array(
      z.object({
        name: z.enum(VITAL_NAMES),
        value: z.number().finite().min(0).max(600_000),
        path: z.string().max(500).optional().nullable(),
        rating: z.string().max(40).optional().nullable(),
      })
    )
    .min(1)
    .max(50),
});

export async function OPTIONS() {
  return publicOptions();
}

/**
 * Real-user Core Web Vitals collector. This endpoint is intentionally public:
 * it authenticates the website by an unguessable public key and only stores
 * anonymous performance measurements.
 */
export async function POST(request: Request) {
  try {
    const body = await readPublicJson(request);
    const data = schema.parse(body);
    const ip = clientIp(request);
    const limit = await rateLimit(`public:rum:${data.key}:${ip}`, 120, 300);
    if (!limit.allowed) {
      throw new HttpError(429, "Too many measurements. Please retry later.", "rate_limited");
    }

    const website = await prisma.website.findUnique({
      where: { publicKey: data.key },
      select: { id: true },
    });
    if (!website) throw new HttpError(404, "Unknown monitoring key", "not_found");

    const fallbackPath = sanitizePath(data.path);
    await prisma.rumMetric.createMany({
      data: data.metrics.map((metric) => ({
        websiteId: website.id,
        name: metric.name,
        value: metric.value,
        rating: metric.rating ?? null,
        path: sanitizePath(metric.path) ?? fallbackPath,
        device: data.device ?? null,
        connection: data.connection ?? null,
      })),
    });

    return publicJson({ ok: true }, { status: 202 });
  } catch (error) {
    return withPublicCors(handleApiError(error));
  }
}

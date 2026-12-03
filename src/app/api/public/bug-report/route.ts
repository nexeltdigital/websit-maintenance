import { z } from "zod";
import { prisma } from "@/lib/db";
import { clientIp, handleApiError } from "@/lib/api";
import { HttpError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { notify } from "@/lib/notifications";
import { publicJson, publicOptions, readPublicJson, withPublicCors } from "@/lib/public-api";

const schema = z.object({
  key: z.string().trim().min(8).max(100),
  description: z.string().trim().min(5, "Please describe the problem").max(5000),
  pageUrl: z.string().trim().max(500).optional().nullable(),
  name: z.string().trim().max(120).optional().nullable(),
  email: z.string().trim().email().max(200).optional().nullable().or(z.literal("")),
});

export async function OPTIONS() {
  return publicOptions();
}

/** Bug report submitted by a client through the embeddable widget. */
export async function POST(request: Request) {
  try {
    const body = await readPublicJson(request);
    const data = schema.parse(body);
    const ip = clientIp(request);
    const limit = await rateLimit(`public:bug:${data.key}:${ip}`, 6, 3600);
    if (!limit.allowed) {
      throw new HttpError(429, "Too many reports. Please retry later.", "rate_limited");
    }

    const website = await prisma.website.findUnique({
      where: { publicKey: data.key },
      select: { id: true, name: true },
    });
    if (!website) throw new HttpError(404, "Unknown report key", "not_found");

    const userAgent = request.headers.get("user-agent");
    const created = await prisma.bugReport.create({
      data: {
        websiteId: website.id,
        description: data.description,
        pageUrl: data.pageUrl?.slice(0, 500) || null,
        name: data.name || null,
        email: data.email || null,
        userAgent: userAgent?.slice(0, 500) || null,
      },
    });

    await notify({
      type: "BUG_REPORT",
      severity: "MEDIUM",
      title: `Bug report: ${website.name}`,
      message: `${data.description.slice(0, 300)}${data.description.length > 300 ? "…" : ""}`,
      websiteId: website.id,
      metadata: { bugReportId: created.id, reporter: data.name ?? null, pageUrl: data.pageUrl ?? null },
    }).catch(() => undefined);

    return publicJson({ ok: true, id: created.id }, { status: 201 });
  } catch (error) {
    return withPublicCors(handleApiError(error));
  }
}

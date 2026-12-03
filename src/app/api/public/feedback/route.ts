import { z } from "zod";
import { prisma } from "@/lib/db";
import { clientIp, handleApiError } from "@/lib/api";
import { HttpError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { notify } from "@/lib/notifications";
import { publicJson, publicOptions, readPublicJson, withPublicCors } from "@/lib/public-api";
import { deviceFromUserAgent, npsCategory } from "@/lib/client-signals";

const schema = z.object({
  key: z.string().trim().min(8).max(100),
  score: z.number().int().min(0).max(10),
  comment: z.string().trim().max(2000).optional().nullable(),
  pageUrl: z.string().trim().max(500).optional().nullable(),
  email: z.string().trim().email().max(200).optional().nullable().or(z.literal("")),
});

export async function OPTIONS() {
  return publicOptions();
}

/** NPS-style client satisfaction response from the embeddable widget. */
export async function POST(request: Request) {
  try {
    const body = await readPublicJson(request);
    const data = schema.parse(body);
    const ip = clientIp(request);
    const limit = await rateLimit(`public:feedback:${data.key}:${ip}`, 6, 3600);
    if (!limit.allowed) {
      throw new HttpError(429, "Too many responses. Please retry later.", "rate_limited");
    }

    const website = await prisma.website.findUnique({
      where: { publicKey: data.key },
      select: { id: true, name: true },
    });
    if (!website) throw new HttpError(404, "Unknown feedback key", "not_found");

    const userAgent = request.headers.get("user-agent");
    const created = await prisma.feedbackResponse.create({
      data: {
        websiteId: website.id,
        score: data.score,
        comment: data.comment || null,
        pageUrl: data.pageUrl?.slice(0, 500) || null,
        email: data.email || null,
        userAgent: userAgent?.slice(0, 500) || null,
      },
    });

    const category = npsCategory(data.score);
    await notify({
      type: "CLIENT_FEEDBACK",
      severity: category === "DETRACTOR" ? "HIGH" : "LOW",
      title: `Client feedback (${data.score}/10): ${website.name}`,
      message: `${category === "PROMOTER" ? "Promoter" : category === "PASSIVE" ? "Passive" : "Detractor"}${data.comment ? ` — ${data.comment}` : ""}`,
      websiteId: website.id,
      metadata: { feedbackId: created.id, score: data.score, category, device: deviceFromUserAgent(userAgent) },
    }).catch(() => undefined);

    return publicJson({ ok: true, id: created.id }, { status: 201 });
  } catch (error) {
    return withPublicCors(handleApiError(error));
  }
}

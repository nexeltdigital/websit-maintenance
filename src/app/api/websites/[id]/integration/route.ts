import { prisma } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handleApiError, ok, clientIp } from "@/lib/api";
import { randomToken, encryptSecret } from "@/lib/crypto";
import { audit } from "@/lib/audit";

type Params = { params: Promise<{ id: string }> };

/**
 * Generate (or rotate) the shared secret used by the Nexelt Website Manager Agent WordPress
 * plugin. The plaintext is returned exactly once and is never logged.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const user = await requireUser("ADMIN");
    const { id } = await params;
    const website = await prisma.website.findUnique({ where: { id }, select: { id: true, url: true, name: true } });
    if (!website) throw new HttpError(404, "Website not found", "not_found");
    if (website.url.startsWith("http://")) {
      throw new HttpError(422, "The WordPress integration requires HTTPS.", "insecure_integration");
    }

    const secret = randomToken(32);
    await prisma.website.update({
      where: { id },
      data: { wpIntegrationEnabled: true, integrationSecretEnc: encryptSecret(secret) },
    });

    await audit({
      userId: user.id,
      action: "website.integration_secret_created",
      entity: "Website",
      entityId: id,
      meta: { name: website.name },
      ip: clientIp(request),
      userAgent: request.headers.get("user-agent"),
    });

    return ok({
      secret,
      endpoint: `${new URL(website.url).origin}/wp-json/nexelt-website-manager-agent/v1/status`,
      instructions:
        "Install the Nexelt Website Manager Agent Monitoring plugin from wordpress-plugin/nexelt-website-manager-agent-monitor.php, define NEXELT-WEBSITE-MANAGER-AGENT_SHARED_SECRET in wp-config.php with this secret, then save. The secret is shown only once.",
    });
  } catch (error) {
    return handleApiError(error);
  }
}

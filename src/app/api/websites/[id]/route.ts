import { prisma } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handleApiError, ok, readJson, clientIp } from "@/lib/api";
import { websiteUpdateSchema } from "@/lib/validation";
import { normalizeUrlInput, nextScanFromFrequency } from "@/lib/utils";
import { getSettings } from "@/lib/settings";
import { encryptSecret } from "@/lib/crypto";
import { audit } from "@/lib/audit";
import { env } from "@/lib/env";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  try {
    await requireUser();
    const { id } = await params;
    const website = await prisma.website.findUnique({
      where: { id },
      include: {
        assignedDeveloper: { select: { id: true, name: true, email: true } },
        _count: { select: { issues: true, scans: true } },
      },
    });
    if (!website) throw new HttpError(404, "Website not found", "not_found");
    return ok({ website: { ...website, integrationSecretEnc: undefined, hasIntegrationSecret: Boolean(website.integrationSecretEnc) } });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const user = await requireUser("DEVELOPER");
    const { id } = await params;
    const body = await readJson(request);
    const data = websiteUpdateSchema.parse(body);
    const existing = await prisma.website.findUnique({ where: { id } });
    if (!existing) throw new HttpError(404, "Website not found", "not_found");

    const isAdmin = user.role === "ADMIN";
    let normalizedUrl = existing.url;
    if (data.url) {
      normalizedUrl = normalizeUrlInput(data.url);
      if (normalizedUrl.startsWith("http://") && !env.scan.allowHttp) {
        throw new HttpError(422, "HTTP URLs are not allowed. Use HTTPS.", "invalid_url");
      }
      if (normalizedUrl !== existing.url) {
        const duplicate = await prisma.website.findUnique({ where: { url: normalizedUrl } });
        if (duplicate) throw new HttpError(409, "Another website already uses this URL.", "duplicate_url");
      }
    }

    const urlChanged = normalizedUrl !== existing.url;
    if (!isAdmin) {
      if (data.authorized !== undefined && data.authorized !== existing.authorized) {
        throw new HttpError(403, "Only administrators can authorize websites for scanning.", "forbidden");
      }
      if (data.wpIntegrationEnabled !== undefined && data.wpIntegrationEnabled !== existing.wpIntegrationEnabled) {
        throw new HttpError(403, "Only administrators can change integration settings.", "forbidden");
      }
    }

    const update: Record<string, unknown> = {};
    if (data.name !== undefined) update.name = data.name;
    if (data.url !== undefined) update.url = normalizedUrl;
    if (data.clientName !== undefined) update.clientName = data.clientName;
    if (data.technology !== undefined) update.technology = data.technology;
    if (data.hostingProvider !== undefined) update.hostingProvider = data.hostingProvider;
    if (data.serverType !== undefined) update.serverType = data.serverType;
    if (data.frequency !== undefined) {
      const settings = await getSettings();
      update.frequency = data.frequency;
      update.nextScanAt = data.frequency === "MANUAL"
        ? null
        : nextScanFromFrequency(data.frequency, new Date(), { time: settings.scheduledScanTime, timezone: settings.scanTimezone });
    }
    if (data.assignedDeveloperId !== undefined) update.assignedDeveloperId = data.assignedDeveloperId || null;
    if (data.notes !== undefined) update.notes = data.notes;
    if (data.tags !== undefined) update.tags = data.tags;
    if (data.monitoringEnabled !== undefined) update.monitoringEnabled = data.monitoringEnabled;
    if (data.authorized !== undefined) update.authorized = data.authorized;
    if (data.wpIntegrationEnabled !== undefined) update.wpIntegrationEnabled = data.wpIntegrationEnabled;
    if (data.paymentGatewayName !== undefined) update.paymentGatewayName = data.paymentGatewayName || null;
    if (data.paymentGatewayUrl !== undefined) {
      if (!data.paymentGatewayUrl) {
        update.paymentGatewayUrl = null;
      } else {
        const gatewayUrl = normalizeUrlInput(data.paymentGatewayUrl);
        if (!gatewayUrl.startsWith("https://")) {
          throw new HttpError(422, "Payment gateway monitoring requires an HTTPS URL.", "invalid_url");
        }
        update.paymentGatewayUrl = gatewayUrl;
      }
    }

    // Authorization is never carried across a URL change by a non-admin.
    if (urlChanged && !isAdmin) {
      update.authorized = false;
      update.status = "UNKNOWN";
      update.healthScore = null;
    }

    if (isAdmin && data.integrationSecret !== undefined) {
      update.integrationSecretEnc = data.integrationSecret
        ? encryptSecret(data.integrationSecret)
        : null;
    }

    const website = await prisma.website.update({ where: { id }, data: update });
    await audit({
      userId: user.id,
      action: "website.updated",
      entity: "Website",
      entityId: id,
      meta: { changed: Object.keys(update), urlChanged },
      ip: clientIp(request),
      userAgent: request.headers.get("user-agent"),
    });

    return ok({
      website: { ...website, integrationSecretEnc: undefined, hasIntegrationSecret: Boolean(website.integrationSecretEnc) },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(request: Request, { params }: Params) {
  try {
    const user = await requireUser("ADMIN");
    const { id } = await params;
    const existing = await prisma.website.findUnique({ where: { id }, select: { name: true, url: true } });
    if (!existing) throw new HttpError(404, "Website not found", "not_found");

    await prisma.website.delete({ where: { id } });
    await audit({
      userId: user.id,
      action: "website.deleted",
      entity: "Website",
      entityId: id,
      meta: existing,
      ip: clientIp(request),
      userAgent: request.headers.get("user-agent"),
    });
    return ok({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handleApiError, ok, readJson, clientIp, getPagination } from "@/lib/api";
import { websiteCreateSchema } from "@/lib/validation";
import { normalizeUrlInput, nextScanFromFrequency } from "@/lib/utils";
import { getSettings } from "@/lib/settings";
import { encryptSecret } from "@/lib/crypto";
import { audit } from "@/lib/audit";
import { env } from "@/lib/env";
import { newPublicKey } from "@/lib/client-signals";

export async function GET(request: Request) {
  try {
    const user = await requireUser();
    const url = new URL(request.url);
    const { page, limit, skip } = getPagination(url, 25);
    const search = url.searchParams.get("search")?.trim();
    const status = url.searchParams.get("status");
    const technology = url.searchParams.get("technology");
    const client = url.searchParams.get("client");
    const frequency = url.searchParams.get("frequency");
    const assigned = url.searchParams.get("assignedDeveloperId");
    const authorized = url.searchParams.get("authorized");
    const sort = url.searchParams.get("sort") ?? "name";

    const where: Prisma.WebsiteWhereInput = {};
    if (search) {
      where.OR = [
        { name: { contains: search } },
        { url: { contains: search } },
        { clientName: { contains: search } },
        { hostingProvider: { contains: search } },
      ];
    }
    if (status && status !== "ALL") where.status = status as never;
    if (technology && technology !== "ALL") where.technology = technology as never;
    if (frequency && frequency !== "ALL") where.frequency = frequency as never;
    if (client && client !== "ALL") where.clientName = client;
    if (assigned) where.assignedDeveloperId = assigned === "unassigned" ? null : assigned;
    if (authorized === "true") where.authorized = true;
    if (authorized === "false") where.authorized = false;

    const orderBy: Prisma.WebsiteOrderByWithRelationInput =
      sort === "health"
        ? { healthScore: "asc" }
        : sort === "lastScan"
          ? { lastScanAt: "desc" }
          : sort === "issues"
            ? { issues: { _count: "desc" } }
            : { name: "asc" };

    const [websites, total, clients, technologies, developers] = await Promise.all([
      prisma.website.findMany({
        where,
        include: {
          assignedDeveloper: { select: { id: true, name: true, email: true } },
          _count: {
            select: {
              issues: { where: { status: { in: ["OPEN", "IN_PROGRESS"] } } },
              scans: true,
            },
          },
        },
        orderBy,
        skip,
        take: limit,
      }),
      prisma.website.count({ where }),
      prisma.website.groupBy({ by: ["clientName"], _count: { _all: true }, orderBy: { clientName: "asc" } }),
      prisma.website.groupBy({ by: ["technology"], _count: { _all: true } }),
      prisma.user.findMany({
        where: { active: true },
        select: { id: true, name: true, email: true, role: true },
        orderBy: { name: "asc" },
      }),
    ]);

    return ok({
      websites,
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
      facets: {
        clients: clients.map((c) => ({ name: c.clientName, count: c._count._all })),
        technologies: technologies.map((t) => ({ name: t.technology, count: t._count._all })),
        developers,
        canManage: user.role === "ADMIN" || user.role === "DEVELOPER",
        isAdmin: user.role === "ADMIN",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireUser("DEVELOPER");
    const body = await readJson(request);
    const data = websiteCreateSchema.parse(body);
    const normalizedUrl = normalizeUrlInput(data.url);

    if (normalizedUrl.startsWith("http://") && !env.scan.allowHttp) {
      throw new HttpError(422, "HTTP URLs are not allowed. Use HTTPS.", "invalid_url");
    }
    if (data.paymentGatewayUrl) {
      const gatewayUrl = normalizeUrlInput(data.paymentGatewayUrl);
      if (!gatewayUrl.startsWith("https://")) {
        throw new HttpError(422, "Payment gateway monitoring requires an HTTPS URL.", "invalid_url");
      }
    }

    const existing = await prisma.website.findUnique({ where: { url: normalizedUrl } });
    if (existing) throw new HttpError(409, "A website with this URL already exists.", "duplicate_url");

    const isAdmin = user.role === "ADMIN";
    const settings = await getSettings();
    const scheduleOpts = { time: settings.scheduledScanTime, timezone: settings.scanTimezone };
    const website = await prisma.website.create({
      data: {
        name: data.name,
        url: normalizedUrl,
        clientName: data.clientName,
        technology: data.technology,
        hostingProvider: data.hostingProvider ?? null,
        serverType: data.serverType ?? null,
        frequency: data.frequency,
        assignedDeveloperId: data.assignedDeveloperId || null,
        notes: data.notes ?? null,
        tags: data.tags ?? [],
        authorized: isAdmin ? data.authorized ?? false : false,
        monitoringEnabled: data.monitoringEnabled ?? true,
        wpIntegrationEnabled: isAdmin ? data.wpIntegrationEnabled ?? false : false,
        integrationSecretEnc:
          isAdmin && data.integrationSecret ? encryptSecret(data.integrationSecret) : null,
        publicKey: newPublicKey(),
        paymentGatewayName: data.paymentGatewayName || null,
        paymentGatewayUrl: data.paymentGatewayUrl
          ? normalizeUrlInput(data.paymentGatewayUrl)
          : null,
        nextScanAt: data.frequency === "MANUAL" ? null : nextScanFromFrequency(data.frequency, new Date(), scheduleOpts),
      },
    });

    await audit({
      userId: user.id,
      action: "website.created",
      entity: "Website",
      entityId: website.id,
      meta: { name: website.name, url: website.url },
      ip: clientIp(request),
      userAgent: request.headers.get("user-agent"),
    });

    return ok({ website }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}

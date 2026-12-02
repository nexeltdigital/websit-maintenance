import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { handleApiError, ok, readJson, clientIp, fail } from "@/lib/api";
import { reportRequestSchema } from "@/lib/validation";
import { audit } from "@/lib/audit";
import { buildReportSnapshot, createReportRecord, snapshotToCsv, type ReportSnapshot } from "@/lib/reports/data";
import { renderReportPdf } from "@/lib/reports/pdf";
import { storageRoot } from "@/lib/scanner/runner";

export const runtime = "nodejs";

function safeFileName(value: string): string {
  return value.replace(/[^a-z0-9-_]+/gi, "-").replace(/-+/g, "-").slice(0, 80).toLowerCase();
}

export async function GET(request: Request) {
  try {
    await requireUser();
    const url = new URL(request.url);
    const websiteId = url.searchParams.get("websiteId");
    const reports = await prisma.report.findMany({
      where: websiteId ? { websiteId } : {},
      include: {
        website: { select: { id: true, name: true } },
        createdBy: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return ok({ reports });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireUser("DEVELOPER");
    const body = await readJson(request);
    const parsed = reportRequestSchema.parse(body);

    if (parsed.type === "WEBSITE" && !parsed.websiteId) {
      return fail("Select a website for a website report.", 422, "missing_website");
    }
    if (parsed.type === "CLIENT" && !parsed.clientName) {
      return fail("Select a client for a client report.", 422, "missing_client");
    }

    let snapshot: ReportSnapshot;
    try {
      snapshot = await buildReportSnapshot({
        type: parsed.type,
        websiteId: parsed.websiteId,
        clientName: parsed.clientName,
        periodStart: parsed.periodStart ? new Date(parsed.periodStart) : undefined,
        periodEnd: parsed.periodEnd ? new Date(parsed.periodEnd) : undefined,
      });
    } catch (error) {
      return fail(error instanceof Error ? error.message : "Could not build report", 422, "report_build_failed");
    }

    const id = crypto.randomUUID();
    const reportsDir = path.join(storageRoot(), "reports");
    await fs.mkdir(reportsDir, { recursive: true });

    let filePath: string;
    let fileSize: number;
    let fileName: string;

    if (parsed.format === "CSV") {
      const csv = snapshotToCsv(snapshot);
      filePath = path.join(reportsDir, `${id}.csv`);
      await fs.writeFile(filePath, `\uFEFF${csv}`, "utf8");
      fileSize = Buffer.byteLength(csv, "utf8");
      fileName = `${safeFileName(snapshot.title)}.csv`;
    } else {
      const pdf = await renderReportPdf(snapshot);
      filePath = path.join(reportsDir, `${id}.pdf`);
      await fs.writeFile(filePath, pdf);
      fileSize = pdf.length;
      fileName = `${safeFileName(snapshot.title)}.pdf`;
    }

    const report = await createReportRecord({
      id,
      type: parsed.type,
      format: parsed.format,
      title: snapshot.title,
      snapshot,
      websiteId: parsed.websiteId ?? null,
      clientName: parsed.clientName ?? null,
      periodStart: snapshot.periodStart ? new Date(snapshot.periodStart) : null,
      periodEnd: snapshot.periodEnd ? new Date(snapshot.periodEnd) : null,
      createdById: user.id,
      filePath,
      fileSize,
    });

    await audit({
      userId: user.id,
      action: "report.generated",
      entity: "Report",
      entityId: report.id,
      meta: { type: parsed.type, format: parsed.format, title: snapshot.title, fileName, fileSize },
      ip: clientIp(request),
      userAgent: request.headers.get("user-agent"),
    });

    return ok({ report: { ...report, fileName } }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}

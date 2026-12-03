import fs from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handleApiError, ok, readJson, clientIp } from "@/lib/api";
import { bulkScanSchema } from "@/lib/validation";
import { enqueueScan } from "@/lib/queue";
import { audit } from "@/lib/audit";
import { triggerScanBatchInBackground } from "@/lib/scan-trigger";

export async function POST(request: Request) {
  try {
    const user = await requireUser("DEVELOPER");
    const body = await readJson(request);
    const data = bulkScanSchema.parse(body);

    const websites = await prisma.website.findMany({
      where: data.all ? { authorized: true } : { id: { in: data.websiteIds ?? [] }, authorized: true },
      select: { id: true, name: true },
    });

    const active = await prisma.scan.findMany({
      where: { websiteId: { in: websites.map((w) => w.id) }, status: { in: ["QUEUED", "RUNNING"] } },
      select: { websiteId: true },
    });
    const activeIds = new Set(active.map((s) => s.websiteId));

    const queued: string[] = [];
    const skipped: { id: string; name: string; reason: string }[] = [];
    for (const website of websites) {
      if (activeIds.has(website.id)) {
        skipped.push({ id: website.id, name: website.name, reason: "Scan already queued or running" });
        continue;
      }
      queued.push(website.id);
    }

    const scans = await Promise.all(
      queued.map(async (websiteId, index) => {
        const scan = await prisma.scan.create({
          data: { websiteId, triggeredById: user.id, trigger: "MANUAL", status: "QUEUED", currentStep: "Queued" },
        });
        await prisma.scanJob.create({
          data: { websiteId, jobId: scan.id, status: "queued", trigger: "MANUAL" },
        });
        await enqueueScan({ scanId: scan.id, websiteId, trigger: "MANUAL" }, Math.min(index * 4000, 10 * 60_000));
        return { websiteId, scanId: scan.id };
      })
    );

    await prisma.website.updateMany({ where: { id: { in: queued } }, data: { lastScanStatus: "QUEUED" } });
    if (scans.length > 0) triggerScanBatchInBackground(1);

    await audit({
      userId: user.id,
      action: "scan.bulk_queued",
      entity: "Scan",
      meta: { queued: scans.length, skipped: skipped.length },
      ip: clientIp(request),
      userAgent: request.headers.get("user-agent"),
    });

    return ok({ queued: scans.length, skipped, scans }, { status: 202 });
  } catch (error) {
    return handleApiError(error);
  }
}

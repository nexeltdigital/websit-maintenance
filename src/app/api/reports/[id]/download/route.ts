import fs from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { handleApiError, fail } from "@/lib/api";
import { storageRoot } from "@/lib/scanner/runner";
import { audit } from "@/lib/audit";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const report = await prisma.report.findUnique({ where: { id } });
    if (!report || !report.filePath) return fail("Report not found", 404, "not_found");

    const root = path.resolve(storageRoot(), "reports");
    const resolved = path.resolve(report.filePath);
    if (!resolved.startsWith(root + path.sep)) return fail("Invalid report path", 400, "invalid_path");

    let file: Buffer;
    try {
      file = await fs.readFile(resolved);
    } catch {
      return fail("Report file is missing. Generate it again.", 410, "file_missing");
    }

    await audit({
      userId: user.id,
      action: "report.downloaded",
      entity: "Report",
      entityId: id,
      ip: request.headers.get("x-forwarded-for") ?? null,
      userAgent: request.headers.get("user-agent"),
    });

    const extension = report.format === "PDF" ? "pdf" : "csv";
    const contentType = report.format === "PDF" ? "application/pdf" : "text/csv; charset=utf-8";
    const fileName = `${report.title.replace(/[^a-z0-9-_]+/gi, "-").toLowerCase()}.${extension}`;

    return new Response(new Uint8Array(file), {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Content-Length": String(file.length),
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

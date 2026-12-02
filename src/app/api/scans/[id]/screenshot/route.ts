import fs from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { handleApiError, fail } from "@/lib/api";
import { storageRoot } from "@/lib/scanner/runner";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  try {
    await requireUser();
    const { id } = await params;
    const scan = await prisma.scan.findUnique({ where: { id }, select: { screenshotPath: true } });
    if (!scan?.screenshotPath) return fail("No screenshot for this scan", 404, "not_found");

    const root = path.join(storageRoot(), "screenshots");
    const resolved = path.resolve(root, path.basename(scan.screenshotPath));
    if (!resolved.startsWith(path.resolve(root))) return fail("Invalid screenshot path", 400, "invalid_path");

    const file = await fs.readFile(resolved);
    return new Response(new Uint8Array(file), {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (error) {
    if (error instanceof Error && "code" in error && (error as NodeJS.ErrnoException).code === "ENOENT") {
      return fail("Screenshot file not found", 404, "not_found");
    }
    return handleApiError(error);
  }
}

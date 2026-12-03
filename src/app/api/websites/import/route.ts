import * as XLSX from "xlsx";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { handleApiError, ok, fail, clientIp } from "@/lib/api";
import { normalizeTechnology, normalizeFrequency } from "@/lib/validation";
import { nextScanFromFrequency, normalizeUrlInput, toCsv } from "@/lib/utils";
import { getSettings } from "@/lib/settings";
import { audit } from "@/lib/audit";

export const runtime = "nodejs";

const MAX_ROWS = 2000;
const MAX_FILE_BYTES = 10 * 1024 * 1024;

type ImportRow = Record<string, string>;

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function pick(row: Record<string, unknown>, aliases: string[]): string {
  const map: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) map[normalizeKey(key)] = value;
  for (const alias of aliases) {
    const value = map[normalizeKey(alias)];
    if (value !== undefined && value !== null && String(value).trim() !== "") return String(value).trim();
  }
  return "";
}

function normalizeRow(row: Record<string, unknown>): ImportRow {
  return {
    name: pick(row, ["name", "website name", "site name", "website", "site"]),
    url: pick(row, ["url", "website url", "site url", "link", "domain"]),
    clientName: pick(row, ["client name", "client", "company", "customer", "account"]),
    technology: pick(row, ["technology", "tech", "platform", "cms", "type"]),
    hostingProvider: pick(row, ["hosting provider", "hosting", "host", "provider"]),
    serverType: pick(row, ["server type", "server", "environment"]),
    frequency: pick(row, ["maintenance frequency", "scan frequency", "frequency", "schedule"]),
    assignedDeveloperEmail: pick(row, ["assigned developer email", "developer email", "assigned developer", "developer", "assignee"]),
    notes: pick(row, ["notes", "note", "comments"]),
    tags: pick(row, ["tags", "labels"]),
  };
}

export async function GET() {
  try {
    await requireUser();
    const csv = toCsv(
      [
        {
          name: "Example Client Website",
          url: "https://example.com",
          clientName: "Example Client",
          technology: "WordPress",
          hostingProvider: "Cloudways",
          serverType: "Apache / PHP 8.2",
          frequency: "Weekly",
          assignedDeveloperEmail: "developer@example.com",
          notes: "Imported from inventory",
          tags: "woocommerce,priority",
        },
      ],
      ["name", "url", "clientName", "technology", "hostingProvider", "serverType", "frequency", "assignedDeveloperEmail", "notes", "tags"]
    );
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="nexelt-website-manager-agent-import-template.csv"',
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireUser("ADMIN");
    const form = await request.formData();
    const file = form.get("file");
    const authorize = form.get("authorize") === "true";
    const updateExisting = form.get("updateExisting") === "true";

    if (!(file instanceof File)) return fail("Upload a CSV or Excel file.", 422, "missing_file");
    if (file.size > MAX_FILE_BYTES) return fail("File is larger than 10 MB.", 413, "file_too_large");

    const buffer = Buffer.from(await file.arrayBuffer());
    let rows: Record<string, unknown>[] = [];
    try {
      const workbook = XLSX.read(buffer, { type: "buffer", raw: false });
      const sheetName = workbook.SheetNames[0];
      if (!sheetName) return fail("The spreadsheet has no sheets.", 422, "empty_file");
      rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[sheetName], { defval: "" });
    } catch (error) {
      return fail(
        `Could not read the file: ${error instanceof Error ? error.message : "unknown error"}. Use CSV or .xlsx.`,
        422,
        "invalid_file"
      );
    }

    if (rows.length === 0) return fail("No data rows were found.", 422, "empty_file");
    if (rows.length > MAX_ROWS) return fail(`Import is limited to ${MAX_ROWS} rows per file.`, 422, "too_many_rows");

    const developers = await prisma.user.findMany({ select: { id: true, email: true } });
    const developerByEmail = new Map(developers.map((d) => [d.email.toLowerCase(), d.id]));

    const existingWebsites = await prisma.website.findMany({ select: { id: true, url: true } });
    const existingByUrl = new Map(existingWebsites.map((w) => [w.url, w.id]));

    const settings = await getSettings();
    const scheduleOpts = { time: settings.scheduledScanTime, timezone: settings.scanTimezone };
    const errors: { row: number; message: string }[] = [];
    let created = 0;
    let updated = 0;
    let skipped = 0;
    const seenInFile = new Set<string>();

    for (const [index, rawRow] of rows.entries()) {
      const rowNumber = index + 2;
      const row = normalizeRow(rawRow);
      if (!row.name && !row.url) continue;
      if (!row.name) {
        errors.push({ row: rowNumber, message: "Missing website name" });
        continue;
      }
      if (!row.url) {
        errors.push({ row: rowNumber, message: "Missing URL" });
        continue;
      }
      if (!row.clientName) {
        errors.push({ row: rowNumber, message: "Missing client name" });
        continue;
      }

      let url: string;
      try {
        url = normalizeUrlInput(row.url);
        new URL(url);
      } catch {
        errors.push({ row: rowNumber, message: `Invalid URL: ${row.url}` });
        continue;
      }

      if (seenInFile.has(url)) {
        skipped += 1;
        errors.push({ row: rowNumber, message: `Duplicate URL in file: ${url}` });
        continue;
      }
      seenInFile.add(url);

      const technology = normalizeTechnology(row.technology || "Other");
      const frequency = normalizeFrequency(row.frequency || "Weekly");
      const tags = row.tags
        ? row.tags.split(/[,;|]/).map((t) => t.trim()).filter(Boolean).slice(0, 20)
        : [];
      const assignedDeveloperId = row.assignedDeveloperEmail
        ? developerByEmail.get(row.assignedDeveloperEmail.toLowerCase()) ?? null
        : null;
      if (row.assignedDeveloperEmail && !assignedDeveloperId) {
        errors.push({ row: rowNumber, message: `Developer not found: ${row.assignedDeveloperEmail} (imported unassigned)` });
      }

      const existingId = existingByUrl.get(url);
      if (existingId) {
        if (!updateExisting) {
          skipped += 1;
          continue;
        }
        await prisma.website.update({
          where: { id: existingId },
          data: {
            name: row.name,
            clientName: row.clientName,
            technology,
            hostingProvider: row.hostingProvider || null,
            serverType: row.serverType || null,
            frequency,
            assignedDeveloperId,
            notes: row.notes || null,
            tags,
            nextScanAt: frequency === "MANUAL" ? null : nextScanFromFrequency(frequency, new Date(), scheduleOpts),
          },
        });
        updated += 1;
      } else {
        const website = await prisma.website.create({
          data: {
            name: row.name,
            url,
            clientName: row.clientName,
            technology,
            hostingProvider: row.hostingProvider || null,
            serverType: row.serverType || null,
            frequency,
            assignedDeveloperId,
            notes: row.notes || null,
            tags,
            authorized: authorize,
            monitoringEnabled: true,
            nextScanAt: frequency === "MANUAL" ? null : nextScanFromFrequency(frequency, new Date(), scheduleOpts),
          },
        });
        existingByUrl.set(url, website.id);
        created += 1;
      }
    }

    await audit({
      userId: user.id,
      action: "website.imported",
      entity: "Website",
      meta: { created, updated, skipped, errors: errors.length, authorize, updateExisting, fileName: file.name },
      ip: clientIp(request),
      userAgent: request.headers.get("user-agent"),
    });

    return ok({
      created,
      updated,
      skipped,
      errors: errors.slice(0, 100),
      totalRows: rows.length,
      authorized: authorize,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

import { NextResponse } from "next/server";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorized(request: Request): boolean {
  const secret = env.cronSecret;
  if (!secret) return false;
  const auth = request.headers.get("authorization") ?? "";
  if (auth === `Bearer ${secret}`) return true;
  const url = new URL(request.url);
  if (url.searchParams.get("secret") === secret) return true;
  const header = request.headers.get("x-cron-secret");
  return header === secret;
}

async function handle(request: Request) {
  if (!env.cronSecret) {
    return NextResponse.json({ ok: false, error: "CRON_SECRET is not configured" }, { status: 503 });
  }
  if (!authorized(request)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(request.url);
  const force = ["1", "true", "yes"].includes((url.searchParams.get("force") ?? "").toLowerCase());

  try {
    const { sendDailyReport } = await import("@/lib/daily-report");
    const result = await sendDailyReport({ force });
    const failed = Boolean(result.notification.errors.email || result.notification.errors.notify);
    return NextResponse.json({
      ok: !failed,
      sent: result.sent,
      emailed: result.emailed,
      reason: result.reason,
      delivered: result.notification.delivered,
      errors: result.notification.errors,
      summary: result.data
        ? {
            dateLabel: result.data.dateLabel,
            totalWebsites: result.data.totalWebsites,
            scansCompleted: result.data.scansCompleted,
            queued: result.data.queued,
            running: result.data.running,
            down: result.data.byStatus.DOWN ?? 0,
            openIssues: result.data.openIssues,
            fixedIssues: result.data.fixedIssues,
          }
        : null,
    }, { status: failed ? 503 : 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown error";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}

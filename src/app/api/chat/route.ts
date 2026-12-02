import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { handleApiError, ok, readJson } from "@/lib/api";
import { env } from "@/lib/env";

type ChatMessage = { role: "user" | "assistant"; content: string };

function includesAny(hay: string, needles: string[]) {
  return needles.some((n) => hay.includes(n));
}

async function getContext() {
  const now = new Date();
  const todayStart = new Date(now); todayStart.setHours(0, 0, 0, 0);
  const weekAgo = new Date(now.getTime() - 7 * 86400000);
  const monthAgo = new Date(now.getTime() - 30 * 86400000);

  const [totalSites, downSites, criticalIssues, openIssues, resolvedWeek, recentScans, slowSites, topClients, recurring] = await Promise.all([
    prisma.website.count(),
    prisma.website.findMany({ where: { status: "DOWN" }, select: { id: true, name: true, url: true, clientName: true, lastScanAt: true }, take: 20, orderBy: { updatedAt: "desc" } }),
    prisma.issue.findMany({ where: { status: { in: ["OPEN", "IN_PROGRESS"] }, severity: "CRITICAL", reviewStatus: "CONFIRMED" }, select: { id: true, title: true, severity: true, website: { select: { name: true, clientName: true } }, lastSeenAt: true }, take: 20, orderBy: { lastSeenAt: "desc" } }),
    prisma.issue.count({ where: { status: { in: ["OPEN", "IN_PROGRESS"] } } }),
    prisma.issue.findMany({ where: { status: "FIXED", fixedAt: { gte: weekAgo } }, select: { id: true, title: true, severity: true, fixedAt: true, website: { select: { name: true } } }, take: 20, orderBy: { fixedAt: "desc" } }),
    prisma.scan.findMany({ where: { createdAt: { gte: todayStart } }, select: { id: true, status: true, website: { select: { name: true } }, createdAt: true, healthScore: true }, take: 20, orderBy: { createdAt: "desc" } }),
    prisma.website.findMany({ where: { responseTimeMs: { not: null } }, select: { id: true, name: true, responseTimeMs: true, lastScanAt: true }, orderBy: { responseTimeMs: "desc" }, take: 10 }),
    prisma.issue.groupBy({ by: ["websiteId"], where: { status: { in: ["OPEN", "IN_PROGRESS"] } }, _count: { _all: true }, orderBy: { _count: { websiteId: "desc" } }, take: 10 }),
    prisma.issue.findMany({ where: { status: { in: ["OPEN", "IN_PROGRESS"] }, occurrenceCount: { gte: 3 } }, select: { id: true, title: true, occurrenceCount: true, severity: true, website: { select: { name: true, clientName: true } } }, take: 20, orderBy: { occurrenceCount: "desc" } }),
  ]);

  const clientCounts = await prisma.website.findMany({
    where: { id: { in: topClients.map((t) => t.websiteId) } },
    select: { id: true, name: true, clientName: true },
  });
  const byId = new Map(clientCounts.map((w) => [w.id, w]));

  const slowerThanMonth = await prisma.scan.findMany({
    where: { createdAt: { gte: monthAgo }, pageLoadMs: { not: null } },
    select: { websiteId: true, createdAt: true, pageLoadMs: true, ttfbMs: true, website: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
    take: 200,
  }).catch(() => []);

  return { now, totalSites, downSites, criticalIssues, openIssues, resolvedWeek, recentScans, slowSites, topClients: topClients.map((t) => ({ ...t, website: byId.get(t.websiteId) })), recurring, slowerThanMonth };
}

async function answerDeterministic(question: string): Promise<string | null> {
  const q = question.toLowerCase();
  const ctx = await getContext();

  if (includesAny(q, ["down today", "which websites are down", "sites down", "down right now"])) {
    if (ctx.downSites.length === 0) return `No websites are currently marked DOWN out of ${ctx.totalSites} total websites.`;
    return `Currently DOWN (${ctx.downSites.length}/${ctx.totalSites}):\n` + ctx.downSites.map((w) => `- ${w.name} (${w.clientName}) - ${w.url}${w.lastScanAt ? `, last scan ${w.lastScanAt.toISOString()}` : ""}`).join("\n");
  }

  if (includesAny(q, ["critical issues", "critical issue"])) {
    if (ctx.criticalIssues.length === 0) return `No confirmed open/in-progress CRITICAL issues. Total open issues: ${ctx.openIssues}.`;
    return `Confirmed critical issues (${ctx.criticalIssues.length} shown):\n` + ctx.criticalIssues.map((i) => `- [${i.severity}] ${i.title} — ${i.website.name} (${i.website.clientName}), last seen ${i.lastSeenAt.toISOString()}`).join("\n");
  }

  if (includesAny(q, ["most maintenance problems", "most problems", "most issues by client", "which client"])) {
    const clientMap = new Map<string, number>();
    for (const t of ctx.topClients) {
      const name = t.website?.clientName ?? "Unknown client";
      clientMap.set(name, (clientMap.get(name) ?? 0) + t._count._all);
    }
    const top = Array.from(clientMap.entries()).sort((a, b) => b[1] - a[1]).slice(0, 10);
    if (top.length === 0) return "No open issues found by client.";
    return "Clients with most open issues:\n" + top.map(([name, count]) => `- ${name}: ${count}`).join("\n");
  }

  if (includesAny(q, ["fixed this week", "resolved this week", "what issues were fixed"])) {
    if (ctx.resolvedWeek.length === 0) return "No issues were marked FIXED in the last 7 days.";
    return `Issues fixed in last 7 days (${ctx.resolvedWeek.length} shown):\n` + ctx.resolvedWeek.map((i) => `- [${i.severity}] ${i.title} — ${i.website.name}${i.fixedAt ? `, fixed ${i.fixedAt.toISOString()}` : ""}`).join("\n");
  }

  if (includesAny(q, ["slower than last month", "slower than month", "performance degradation"])) {
    if (ctx.slowSites.length === 0) return "No response-time data available.";
    return "Slowest websites by latest recorded response time:\n" + ctx.slowSites.map((w) => `- ${w.name}: ${w.responseTimeMs}ms${w.lastScanAt ? ` (last scan ${w.lastScanAt.toISOString()})` : ""}`).join("\n") + "\n\nFor month-over-month comparison, open the website detail trend chart; this answer is based on current recorded response times.";
  }

  if (includesAny(q, ["what should our team fix first", "fix first", "prioritize", "top priorities"])) {
    const top = await prisma.issue.findMany({
      where: { status: { in: ["OPEN", "IN_PROGRESS"] }, reviewStatus: "CONFIRMED" },
      include: { website: { select: { name: true, clientName: true, status: true } } },
      orderBy: [{ severity: "asc" }, { occurrenceCount: "desc" }, { lastSeenAt: "desc" }],
      take: 10,
    });
    if (top.length === 0) return "No confirmed open issues to prioritize.";
    return "Top issues to fix first (confirmed, by severity/recurrence):\n" + top.map((i, idx) => `- ${idx + 1}. [${i.severity}] ${i.title} — ${i.website.name} (${i.website.clientName}), status ${i.website.status}, occurrences ${i.occurrenceCount}, confidence ${i.confidenceScore}%`).join("\n");
  }

  if (includesAny(q, ["recurring problems", "recurring issues", "recur"])) {
    if (ctx.recurring.length === 0) return "No recurring issues detected (occurrenceCount >= 3).";
    return "Recurring issues (occurrenceCount >= 3):\n" + ctx.recurring.map((i) => `- [${i.severity}] ${i.title} — ${i.website.name} (${i.website.clientName}), seen ${i.occurrenceCount} times`).join("\n");
  }

  if (includesAny(q, ["security findings for", "security findings", "security issues"])) {
    const match = await prisma.website.findFirst({
      where: { name: { contains: question.replace(/.*for/i, "").trim().slice(0, 60), mode: "insensitive" } },
      select: { id: true, name: true },
    }).catch(() => null);
    if (match) {
      const issues = await prisma.issue.findMany({
        where: { websiteId: match.id, category: "security", status: { in: ["OPEN", "IN_PROGRESS"] } },
        select: { title: true, severity: true, confidenceScore: true, reviewStatus: true, lastSeenAt: true },
        orderBy: [{ severity: "asc" }, { lastSeenAt: "desc" }],
        take: 20,
      });
      if (issues.length === 0) return `No open security issues found for ${match.name}.`;
      return `Security findings for ${match.name}:\n` + issues.map((i) => `- [${i.severity}] ${i.title} (${i.reviewStatus}, confidence ${i.confidenceScore}%, last seen ${i.lastSeenAt.toISOString()})`).join("\n");
    }
    const sec = await prisma.issue.findMany({ where: { category: "security", status: { in: ["OPEN", "IN_PROGRESS"] } }, select: { title: true, severity: true, website: { select: { name: true } }, confidenceScore: true, reviewStatus: true }, take: 20, orderBy: [{ severity: "asc" }, { lastSeenAt: "desc" }] });
    if (sec.length === 0) return "No open security issues found across websites.";
    return "Open security findings:\n" + sec.map((i) => `- [${i.severity}] ${i.title} — ${i.website.name} (${i.reviewStatus}, ${i.confidenceScore}%)`).join("\n");
  }

  return null;
}

async function answerWithLlm(question: string, history: ChatMessage[]): Promise<string> {
  if (env.ai.provider === "none" || !env.ai.apiKey) {
    return "I can answer grounded questions about down sites, critical issues, client issue counts, fixed issues this week, priorities, recurring problems, and security findings. For broader questions, configure an AI provider in Settings.";
  }
  const ctx = await getContext();
  const facts = JSON.stringify({
    generatedAt: ctx.now.toISOString(),
    totalWebsites: ctx.totalSites,
    downSites: ctx.downSites,
    criticalIssues: ctx.criticalIssues,
    openIssueCount: ctx.openIssues,
    fixedThisWeek: ctx.resolvedWeek,
    slowestWebsites: ctx.slowSites,
    recurringIssues: ctx.recurring,
    topClientIssueGroups: ctx.topClients,
  }).slice(0, 24000);

  const prompt = `You are Nexelt Website Manager Agent maintenance assistant. Answer ONLY using the facts below. If data is missing, say so. Never invent counts, statuses, or causes. Be concise and actionable.\n\nFACTS:\n${facts}\n\nConversation:\n${history.map((m) => `${m.role.toUpperCase()}: ${m.content}`).join("\n")}\nUSER: ${question}\nASSISTANT:`;

  // Reuse OpenAI-compatible path when configured; simple fetch to keep isolated.
  const provider = env.ai.provider;
  const model = env.ai.model || (provider === "openrouter" ? "openai/gpt-4o-mini" : provider === "gemini" ? "gemini-2.0-flash" : "gpt-4o-mini");
  if (provider === "gemini") {
    const base = env.ai.baseUrl || "https://generativelanguage.googleapis.com/v1beta";
    const res = await fetch(`${base.replace(/\/$/, "")}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.ai.apiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.1, maxOutputTokens: 900 } }),
    });
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const json = await res.json() as any;
    return json?.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("")?.trim() || "No answer generated.";
  }
  const baseUrl = provider === "openrouter" ? (env.ai.baseUrl || "https://openrouter.ai/api/v1") : (env.ai.baseUrl || "https://api.openai.com/v1");
  const res = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.ai.apiKey}` },
    body: JSON.stringify({ model, temperature: 0.1, max_tokens: 900, messages: [{ role: "user", content: prompt }] }),
  });
  if (!res.ok) throw new Error(`AI HTTP ${res.status}`);
  const json = await res.json() as any;
  return json?.choices?.[0]?.message?.content?.trim() || "No answer generated.";
}

export async function POST(request: Request) {
  try {
    await requireUser();
    const body = await readJson<{ message?: string; history?: ChatMessage[] }>(request);
    const message = (body.message ?? "").trim();
    if (!message) return ok({ answer: "Ask a question about website status, issues, scans, or maintenance priorities." });
    const history = Array.isArray(body.history) ? body.history.slice(-10) : [];

    const deterministic = await answerDeterministic(message);
    if (deterministic) return ok({ answer: deterministic, mode: "deterministic" });

    const answer = await answerWithLlm(message, history);
    return ok({ answer, mode: env.ai.provider === "none" ? "deterministic" : "ai" });
  } catch (error) {
    return handleApiError(error);
  }
}
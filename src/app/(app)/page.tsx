"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Globe2,
  ShieldCheck,
  AlertTriangle,
  WifiOff,
  Bug,
  CheckCircle2,
  RefreshCw,
  Radar,
  ArrowUpRight,
  Sparkles,
  Activity,
  Clock,
  ChevronRight,
  ServerCrash,
  MessageSquare,
  Send,
  Bot,
  Star,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, errorMessage } from "@/lib/client-api";
import { useToast } from "@/components/ui/toast";
import { Button, Card, CardHeader, HealthRing, Skeleton, EmptyState, Badge, Input } from "@/components/ui/primitives";
import { PageHeader } from "@/components/ui/primitives";
import { ConfirmDialog } from "@/components/ui/modal";
import { cn, formatDateTime, relativeTime, severityColor, statusColor, technologyLabel } from "@/lib/utils";
import { RefreshHint } from "@/components/ui/header-widgets";

type Dashboard = {
  generatedAt: string;
  stats: {
    totalWebsites: number;
    healthy: number;
    warnings: number;
    critical: number;
    down: number;
    unknown: number;
    openIssues: number;
    fixedThisMonth: number;
    averageHealth: number | null;
    lastScanAt: string | null;
    websitesNeedingAttention: number;
    unreadNotifications: number;
    needsReview?: number;
    recurringIssues?: number;
    avgMttrDays?: number | null;
    clientRumSamples?: number;
    nps?: number | null;
    feedbackResponses?: number;
    openBugReports?: number;
  };
  healthDistribution: { name: string; value: number }[];
  technologyDistribution: { name: string; value: number }[];
  issuesBySeverity: { severity: string; count: number }[];
  trends: { date: string; performance: number | null; health: number | null; scans: number; fixed: number }[];
  recentIssues: {
    id: string;
    title: string;
    severity: string;
    status: string;
    category: string;
    lastSeenAt: string;
    website: { id: string; name: string; url: string; clientName: string };
  }[];
  recentScans: {
    id: string;
    status: string;
    createdAt: string;
    healthScore: number | null;
    performanceScore: number | null;
    website: { id: string; name: string; clientName: string };
  }[];
  topProblemSites: {
    id: string;
    name: string;
    url: string;
    clientName: string;
    healthScore: number | null;
    status: string;
    technology: string;
    _count: { issues: number };
  }[];
  queue: { waiting: number; active: number; completed: number; failed: number; delayed: number };
  aiBrief: { summary?: string; mode?: string; source?: string; scanDate?: string; websiteId?: string } | null;
  aiConfig: { provider: string; model: string | null; configured: boolean };
  settings: { notificationsEnabled: boolean; notificationChannels: string[] };
};

const STATUS_COLORS: Record<string, string> = {
  HEALTHY: "#10b981",
  WARNING: "#f59e0b",
  CRITICAL: "#ef4444",
  DOWN: "#b91c1c",
  UNKNOWN: "#94a3b8",
};

const SEVERITY_COLORS: Record<string, string> = {
  CRITICAL: "#ef4444",
  HIGH: "#f97316",
  MEDIUM: "#f59e0b",
  LOW: "#0ea5e9",
};

function Metric({
  label,
  value,
  detail,
  icon,
  tone = "default",
  href,
}: {
  label: string;
  value: string | number;
  detail?: string;
  icon: React.ReactNode;
  tone?: "default" | "good" | "warn" | "bad" | "brand";
  href?: string;
}) {
  const tones = {
    default: "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400",
    good: "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-400",
    warn: "bg-amber-50 text-amber-600 dark:bg-amber-950/40 dark:text-amber-400",
    bad: "bg-red-50 text-red-600 dark:bg-red-950/40 dark:text-red-400",
    brand: "bg-brand-50 text-brand-600 dark:bg-brand-950/40 dark:text-brand-400",
  };

  const content = (
    <Card className="group relative overflow-hidden p-5 transition-all hover:-translate-y-0.5 hover:shadow-md">
      <div className="flex items-start justify-between">
        <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</p>
        <span className={cn("flex h-8 w-8 items-center justify-center rounded-lg", tones[tone])}>{icon}</span>
      </div>
      <p className="mt-3 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{value}</p>
      {detail ? <p className="mt-1 text-[11px] text-slate-400">{detail}</p> : null}
      {href ? (
        <ArrowUpRight className="absolute bottom-5 right-5 h-3.5 w-3.5 text-slate-300 opacity-0 transition-opacity group-hover:opacity-100 dark:text-slate-600" />
      ) : null}
    </Card>
  );

  return href ? <Link href={href}>{content}</Link> : content;
}

export default function DashboardPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [confirmScan, setConfirmScan] = useState(false);
  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [chatMessages, setChatMessages] = useState<{ role: "user" | "assistant"; content: string }[]>([
    { role: "assistant", content: "Ask me about down sites, critical issues, client risk, fixed issues this week, recurring problems, or what to fix first. I answer from live database data." },
  ]);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => { chatEndRef.current?.scrollIntoView({ behavior: "smooth" }); }, [chatMessages, chatLoading]);

  async function sendChat() {
    const message = chatInput.trim();
    if (!message || chatLoading) return;
    const nextHistory = [...chatMessages, { role: "user" as const, content: message }];
    setChatMessages(nextHistory);
    setChatInput("");
    setChatLoading(true);
    try {
      const res = await api<{ answer: string }>("/api/chat", { method: "POST", body: JSON.stringify({ message, history: nextHistory.slice(-8) }) });
      setChatMessages((prev) => [...prev, { role: "assistant", content: res.answer }]);
    } catch (err) {
      setChatMessages((prev) => [...prev, { role: "assistant", content: errorMessage(err) }]);
    } finally {
      setChatLoading(false);
    }
  }

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => api<Dashboard>("/api/dashboard"),
    refetchInterval: 30_000,
  });

  const scanAll = useMutation({
    mutationFn: () => api<{ queued: number; skipped: unknown[] }>("/api/websites/bulk-scan", {
      method: "POST",
      body: JSON.stringify({ all: true }),
    }),
    onSuccess: (result) => {
      setConfirmScan(false);
      toast("success", `${result.queued} scan(s) queued`, result.skipped.length ? `${result.skipped.length} skipped (already running).` : "The worker will process them with controlled concurrency.");
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (err) => toast("error", "Could not queue scans", errorMessage(err)),
  });

  const trendData = useMemo(
    () =>
      (data?.trends ?? []).map((point) => ({
        ...point,
        label: new Date(point.date).toLocaleDateString("en-US", { month: "short", day: "numeric" }),
      })),
    [data?.trends]
  );

  if (isLoading) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-9 w-72" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
          {Array.from({ length: 6 }).map((_, index) => <Skeleton key={index} className="h-28" />)}
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <Skeleton className="h-72" /> <Skeleton className="h-72" /> <Skeleton className="h-72" />
        </div>
        <Skeleton className="h-80" />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <Card>
        <EmptyState
          icon={<ServerCrash className="h-5 w-5" />}
          title="Dashboard unavailable"
          description={errorMessage(error)}
          action={<Button onClick={() => queryClient.invalidateQueries({ queryKey: ["dashboard"] })}>Retry</Button>}
        />
      </Card>
    );
  }

  const { stats } = data;
  const hasWebsites = stats.totalWebsites > 0;

  return (
    <div>
      <PageHeader
        eyebrow="Portfolio health"
        title="Maintenance overview"
        description={
          stats.lastScanAt
            ? `Last scan ${relativeTime(stats.lastScanAt)} · ${formatDateTime(stats.lastScanAt)}`
            : "No scans yet. Add and authorize websites to begin monitoring."
        }
        actions={
          <>
            <RefreshHint date={data.generatedAt} />
            <Button variant="outline" onClick={() => queryClient.invalidateQueries({ queryKey: ["dashboard"] })}>
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </Button>
            <Button onClick={() => setConfirmScan(true)} disabled={stats.totalWebsites === 0}>
              <Radar className="h-3.5 w-3.5" /> Scan portfolio
            </Button>
          </>
        }
      />

      {!hasWebsites ? (
        <Card className="mb-6 overflow-hidden">
          <div className="relative p-8 sm:p-12">
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(28,111,245,0.08),transparent_60%)]" />
            <div className="relative max-w-xl">
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-950 dark:text-brand-400">
                <Globe2 className="h-6 w-6" />
              </div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">Build your website inventory</h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-500 dark:text-slate-400">
                Add websites one at a time or import your full CSV/Excel inventory. New websites must be
                authorized by an administrator before the scanner can touch them.
              </p>
              <div className="mt-5 flex flex-wrap gap-2">
                <Link href="/websites"><Button>Add websites</Button></Link>
                <Link href="/websites?import=1"><Button variant="outline">Import 221 websites</Button></Link>
              </div>
            </div>
          </div>
        </Card>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
        <Metric label="Total websites" value={stats.totalWebsites} detail={`${data.technologyDistribution.length} technologies`} icon={<Globe2 className="h-4 w-4" />} href="/websites" />
        <Metric label="Healthy" value={stats.healthy} detail="Score 85 or above" tone="good" icon={<ShieldCheck className="h-4 w-4" />} href="/websites?status=HEALTHY" />
        <Metric label="Needs attention" value={stats.warnings + stats.critical} detail={`${stats.warnings} warning · ${stats.critical} critical`} tone="warn" icon={<AlertTriangle className="h-4 w-4" />} href="/websites?status=WARNING" />
        <Metric label="Websites down" value={stats.down} detail="Homepage unavailable" tone="bad" icon={<WifiOff className="h-4 w-4" />} href="/websites?status=DOWN" />
        <Metric label="Open issues" value={stats.openIssues} detail="Across the portfolio" tone="brand" icon={<Bug className="h-4 w-4" />} href="/issues?status=ACTIVE" />
        <Metric label="Fixed this month" value={stats.fixedThisMonth} detail="Manually closed issues" tone="good" icon={<CheckCircle2 className="h-4 w-4" />} href="/issues?status=FIXED" />
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <Card className="p-4"><p className="text-[11px] text-slate-500">Needs review</p><p className="mt-1 text-xl font-semibold text-slate-900 dark:text-white">{stats.needsReview ?? 0}</p><p className="text-[11px] text-slate-400">Low-confidence findings awaiting manual verification</p></Card>
        <Card className="p-4"><p className="text-[11px] text-slate-500">Recurring issues</p><p className="mt-1 text-xl font-semibold text-slate-900 dark:text-white">{stats.recurringIssues ?? 0}</p><p className="text-[11px] text-slate-400">Open issues seen 3+ times</p></Card>
        <Card className="p-4"><p className="text-[11px] text-slate-500">Avg. MTTR</p><p className="mt-1 text-xl font-semibold text-slate-900 dark:text-white">{stats.avgMttrDays !== null && stats.avgMttrDays !== undefined ? `${stats.avgMttrDays}d` : "—"}</p><p className="text-[11px] text-slate-400">Mean time to resolve fixed issues</p></Card>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="p-4"><p className="flex items-center gap-1.5 text-[11px] text-slate-500"><Star className="h-3.5 w-3.5 text-amber-500" /> Client NPS</p><p className="mt-1 text-xl font-semibold text-slate-900 dark:text-white">{stats.nps !== null && stats.nps !== undefined ? stats.nps : "—"}</p><p className="text-[11px] text-slate-400">Promoters minus detractors, last 30 days</p></Card>
        <Card className="p-4"><p className="flex items-center gap-1.5 text-[11px] text-slate-500"><MessageSquare className="h-3.5 w-3.5 text-brand-500" /> Feedback responses</p><p className="mt-1 text-xl font-semibold text-slate-900 dark:text-white">{stats.feedbackResponses ?? 0}</p><p className="text-[11px] text-slate-400">Submitted through client websites</p></Card>
        <Card className="p-4"><p className="flex items-center gap-1.5 text-[11px] text-slate-500"><Bug className="h-3.5 w-3.5 text-amber-500" /> Open bug reports</p><p className="mt-1 text-xl font-semibold text-slate-900 dark:text-white">{stats.openBugReports ?? 0}</p><p className="text-[11px] text-slate-400">Reported by clients through the widget</p></Card>
        <Card className="p-4"><p className="flex items-center gap-1.5 text-[11px] text-slate-500"><Activity className="h-3.5 w-3.5 text-emerald-500" /> Real-user samples</p><p className="mt-1 text-xl font-semibold text-slate-900 dark:text-white">{stats.clientRumSamples ?? 0}</p><p className="text-[11px] text-slate-400">Core Web Vitals measurements, last 30 days</p></Card>
      </div>

      <div className="mt-5 grid gap-4 xl:grid-cols-12">
        <Card className="xl:col-span-8">
          <CardHeader
            title="Portfolio performance trend"
            description="Average Lighthouse mobile performance and health score · last 30 days"
            action={
              <div className="flex items-center gap-3 text-[10px] font-medium text-slate-400">
                <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-brand-500" /> Performance</span>
                <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-500" /> Health</span>
              </div>
            }
          />
          <div className="h-[280px] px-2 pb-3 pt-4">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={trendData} margin={{ top: 5, right: 16, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="currentColor" className="text-slate-200 dark:text-slate-800" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} interval={4} />
                <YAxis domain={[0, 100]} tickLine={false} axisLine={false} />
                <Tooltip />
                <Line type="monotone" dataKey="performance" name="Performance" stroke="#338fff" strokeWidth={2} dot={false} connectNulls />
                <Line type="monotone" dataKey="health" name="Health" stroke="#10b981" strokeWidth={2} dot={false} connectNulls />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="xl:col-span-4">
          <CardHeader title="Website health" description="Current portfolio distribution" />
          <div className="flex items-center gap-2 px-4 pb-5 pt-2">
            <div className="h-[180px] w-[55%]">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={data.healthDistribution.filter((item) => item.value > 0)}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={52}
                    outerRadius={76}
                    paddingAngle={3}
                    strokeWidth={0}
                  >
                    {data.healthDistribution.filter((item) => item.value > 0).map((entry) => (
                      <Cell key={entry.name} fill={STATUS_COLORS[entry.name] ?? "#94a3b8"} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="flex-1 space-y-2">
              <div className="mb-3">
                <p className="text-[10px] uppercase tracking-wide text-slate-400">Average score</p>
                <div className="flex items-center gap-2">
                  <span className="text-2xl font-bold text-slate-900 dark:text-white">{stats.averageHealth ?? "—"}</span>
                  <span className="text-[11px] text-slate-400">/ 100</span>
                </div>
              </div>
              {data.healthDistribution.map((item) => (
                <div key={item.name} className="flex items-center justify-between text-[11px]">
                  <span className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                    <span className="h-2 w-2 rounded-full" style={{ background: STATUS_COLORS[item.name] ?? "#94a3b8" }} />
                    {item.name.charAt(0) + item.name.slice(1).toLowerCase()}
                  </span>
                  <span className="font-semibold text-slate-700 dark:text-slate-200">{item.value}</span>
                </div>
              ))}
            </div>
          </div>
        </Card>
      </div>

      <div className="mt-5 grid gap-4 xl:grid-cols-12">
        <Card className="xl:col-span-4">
          <CardHeader title="Issues by severity" description="Open and in-progress issues" />
          <div className="h-[220px] px-2 pb-3 pt-4">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.issuesBySeverity} margin={{ top: 0, right: 12, left: -24, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="currentColor" className="text-slate-200 dark:text-slate-800" />
                <XAxis dataKey="severity" tickLine={false} axisLine={false} tickFormatter={(value: string) => value.charAt(0) + value.slice(1).toLowerCase()} />
                <YAxis tickLine={false} axisLine={false} allowDecimals={false} />
                <Tooltip />
                <Bar dataKey="count" name="Issues" radius={[4, 4, 0, 0]}>
                  {data.issuesBySeverity.map((entry) => (
                    <Cell key={entry.severity} fill={SEVERITY_COLORS[entry.severity]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="relative overflow-hidden xl:col-span-4">
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(28,111,245,0.10),transparent_60%)]" />
          <CardHeader
            title={
              <span className="flex items-center gap-1.5"><Sparkles className="h-3.5 w-3.5 text-brand-500" /> AI maintenance brief</span>
            }
            description={data.aiBrief?.scanDate ? `Based on scan ${relativeTime(data.aiBrief.scanDate)}` : "Latest verified scan analysis"}
          />
          <div className="relative px-5 pb-5 pt-3">
            {data.aiBrief?.summary ? (
              <>
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">{data.aiBrief.summary}</p>
                <div className="mt-3 flex items-center gap-2">
                  <Badge className="border-brand-200 bg-brand-50 text-brand-700 dark:border-brand-800 dark:bg-brand-950 dark:text-brand-300">
                    {data.aiBrief.mode === "ai" ? "LLM assisted" : "Rule-based"}
                  </Badge>
                  <span className="text-[10px] text-slate-400">Evidence-bound · no fixes applied</span>
                </div>
                {data.aiBrief.websiteId ? (
                  <Link href={`/websites/${data.aiBrief.websiteId}`} className="mt-3 inline-flex items-center gap-1 text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-400">
                    Open website audit <ChevronRight className="h-3 w-3" />
                  </Link>
                ) : null}
              </>
            ) : (
              <div className="py-6 text-center">
                <Sparkles className="mx-auto h-6 w-6 text-slate-300 dark:text-slate-600" />
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">AI briefs appear after the first completed scan.</p>
                <p className="mt-1 text-[10px] text-slate-400">
                  {data.aiConfig.configured ? `${data.aiConfig.provider} is configured.` : "Using deterministic analysis (no AI key configured)."}
                </p>
              </div>
            )}
          </div>
        </Card>

        <Card className="xl:col-span-4">
          <CardHeader
            title="Websites needing attention"
            description="Lowest health scores"
            action={<Link href="/websites?sort=health" className="text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-400">View all</Link>}
          />
          <div className="px-5 pb-4 pt-2">
            {data.topProblemSites.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-400">No websites with health data yet.</p>
            ) : (
              <div className="space-y-1">
                {data.topProblemSites.map((site) => (
                  <Link
                    key={site.id}
                    href={`/websites/${site.id}`}
                    className="flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60"
                  >
                    <HealthRing score={site.healthScore} size={36} strokeWidth={4} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">{site.name}</p>
                      <p className="truncate text-[10px] text-slate-400">{technologyLabel(site.technology)} · {site.clientName}</p>
                    </div>
                    <Badge className={statusColor(site.status)}>{site.status}</Badge>
                    <span className="text-[10px] font-medium text-slate-400">{site._count.issues} issues</span>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </Card>
      </div>

      <div className="mt-5 grid gap-4 xl:grid-cols-12">
        <Card className="xl:col-span-7">
          <CardHeader
            title="Recent issues"
            description="Latest verified findings across all websites"
            action={<Link href="/issues" className="text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-400">Open issue board</Link>}
          />
          <div className="px-5 pb-4 pt-2">
            {data.recentIssues.length === 0 ? (
              <p className="py-10 text-center text-xs text-slate-400">No open issues. Run a scan to populate the board.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.recentIssues.map((issue) => (
                  <Link
                    key={issue.id}
                    href={`/issues?issue=${issue.id}`}
                    className="flex items-center gap-3 py-2.5 transition-colors hover:bg-slate-50/60 dark:hover:bg-slate-800/30"
                  >
                    <Badge className={severityColor(issue.severity)}>{issue.severity}</Badge>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-slate-800 dark:text-slate-100">{issue.title}</p>
                      <p className="truncate text-[10px] text-slate-400">
                        {issue.website.name} · {issue.website.clientName} · {relativeTime(issue.lastSeenAt)}
                      </p>
                    </div>
                    <span className="hidden rounded bg-slate-100 px-1.5 py-0.5 text-[9px] uppercase tracking-wide text-slate-500 sm:block dark:bg-slate-800 dark:text-slate-400">
                      {issue.category}
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 text-slate-300 dark:text-slate-600" />
                  </Link>
                ))}
              </div>
            )}
          </div>
        </Card>

        <Card className="xl:col-span-5">
          <CardHeader
            title="Scan activity"
            description="Queue and recent completions"
            action={
              <div className="flex items-center gap-2 text-[10px] text-slate-400">
                <span className={cn("h-1.5 w-1.5 rounded-full", data.queue.active > 0 ? "animate-pulse bg-emerald-500" : "bg-slate-300 dark:bg-slate-600")} />
                {data.queue.active} active · {data.queue.waiting + data.queue.delayed} queued
              </div>
            }
          />
          <div className="px-5 pb-4 pt-2">
            <div className="mb-3 grid grid-cols-4 gap-2">
              {[
                ["Waiting", data.queue.waiting, "text-amber-500"],
                ["Active", data.queue.active, "text-brand-500"],
                ["Failed", data.queue.failed, "text-red-500"],
                ["Done", data.queue.completed, "text-emerald-500"],
              ].map(([label, value, color]) => (
                <div key={String(label)} className="rounded-lg bg-slate-50 px-2 py-1.5 text-center dark:bg-slate-800/50">
                  <p className={cn("text-sm font-bold", String(color))}>{String(value)}</p>
                  <p className="text-[9px] uppercase tracking-wide text-slate-400">{String(label)}</p>
                </div>
              ))}
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.recentScans.map((scan) => (
                <Link key={scan.id} href={`/scans?scan=${scan.id}`} className="flex items-center gap-2 py-2 hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                  <span className={cn("h-1.5 w-1.5 rounded-full", scan.status === "COMPLETED" ? "bg-emerald-500" : scan.status === "PARTIAL" ? "bg-amber-500" : scan.status === "FAILED" ? "bg-red-500" : "bg-brand-500")} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] font-medium text-slate-700 dark:text-slate-200">{scan.website.name}</p>
                    <p className="text-[9px] text-slate-400">{relativeTime(scan.createdAt)} · {scan.status}</p>
                  </div>
                  <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                    {scan.performanceScore !== null ? `P ${scan.performanceScore}` : "—"}
                  </span>
                </Link>
              ))}
            </div>
          </div>
        </Card>
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Technology mix" description="Inventory grouped by platform" />
          <div className="h-[220px] px-2 pb-4 pt-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.technologyDistribution} layout="vertical" margin={{ top: 0, right: 20, left: 24, bottom: 0 }}>
                <XAxis type="number" hide />
                <YAxis type="category" dataKey="name" width={90} tickLine={false} axisLine={false} tickFormatter={technologyLabel} />
                <Tooltip />
                <Bar dataKey="value" name="Websites" fill="#338fff" radius={[0, 4, 4, 0]} barSize={14} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <CardHeader title="Maintenance activity" description="Scans run and issues fixed · last 30 days" />
          <div className="h-[220px] px-2 pb-4 pt-2">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trendData} margin={{ top: 5, right: 16, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="scanGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#338fff" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#338fff" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="fixGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="currentColor" className="text-slate-200 dark:text-slate-800" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} interval={5} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} />
                <Tooltip />
                <Legend verticalAlign="top" height={24} iconType="circle" iconSize={7} wrapperStyle={{ fontSize: 10 }} />
                <Area type="monotone" dataKey="scans" name="Scans" stroke="#338fff" strokeWidth={1.8} fill="url(#scanGradient)" />
                <Area type="monotone" dataKey="fixed" name="Issues fixed" stroke="#10b981" strokeWidth={1.8} fill="url(#fixGradient)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      <ConfirmDialog
        open={confirmScan}
        onClose={() => setConfirmScan(false)}
        onConfirm={() => scanAll.mutate()}
        title="Scan the entire portfolio?"
        description={`This will queue read-only scans for all authorized websites. The worker processes them with controlled concurrency (2 at a time by default) and staggered delays to avoid overloading client hosting. ${stats.totalWebsites} websites are in the inventory.`}
        confirmLabel={`Queue scans`}
        destructive={false}
        loading={scanAll.isPending}
      />

      <Card className="mt-5">
        <CardHeader
          title="AI maintenance chat"
          description="Ask grounded questions about live website status, issues, and priorities"
          action={<span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-1 text-[10px] font-medium text-brand-700 dark:bg-brand-950/30 dark:text-brand-300"><Bot className="h-3 w-3" /> Database-grounded</span>}
        />
        <div className="px-5 pb-5 pt-2">
          <div className="max-h-72 space-y-3 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/60 p-3 dark:border-slate-800 dark:bg-slate-900/40">
            {chatMessages.map((m, i) => (
              <div key={i} className={cn("flex", m.role === "user" ? "justify-end" : "justify-start")}>
                <div className={cn("max-w-[85%] whitespace-pre-wrap rounded-xl px-3 py-2 text-[12px] leading-relaxed", m.role === "user" ? "bg-brand-600 text-white" : "bg-white text-slate-700 shadow-sm ring-1 ring-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700")}>{m.content}</div>
              </div>
            ))}
            {chatLoading ? <div className="text-[11px] text-slate-400">Analyzing live data...</div> : null}
            <div ref={chatEndRef} />
          </div>
          <div className="mt-3 flex gap-2">
            <Input value={chatInput} onChange={(e) => setChatInput(e.target.value)} placeholder="Which websites are down today? What should we fix first?" onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void sendChat(); } }} />
            <Button onClick={() => void sendChat()} disabled={chatLoading || !chatInput.trim()}><Send className="h-4 w-4" /> Ask</Button>
          </div>
        </div>
      </Card>

      <div className="mt-6 flex items-center justify-between text-[10px] text-slate-400">
        <span className="flex items-center gap-1.5"><Clock className="h-3 w-3" /> Auto-refreshes every 30 seconds</span>
        <span className="flex items-center gap-1.5"><Activity className="h-3 w-3" /> Read-only monitoring · {data.settings.notificationChannels.join(", ")} alerts</span>
      </div>
    </div>
  );
}

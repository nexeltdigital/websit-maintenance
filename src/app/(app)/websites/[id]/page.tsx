"use client";

import Link from "next/link";
import { use, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  BadgeCheck,
  Bug,
  CalendarClock,
  Camera,
  CheckCircle2,
  ChevronRight,
  Code2,
  Copy,
  Gauge,
  History,
  Info,
  KeyRound,
  ListChecks,
  Lock,
  MessageSquareText,
  MinusCircle,
  Pencil,
  RefreshCw,
  SearchCheck,
  ShieldCheck,
  ShieldOff,
  Star,
  Timer,
  TriangleAlert,
  Wrench,
  XCircle,
} from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, errorMessage } from "@/lib/client-api";
import { useToast } from "@/components/ui/toast";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Checkbox,
  EmptyState,
  Field,
  HealthRing,
  Input,
  PageHeader,
  Progress,
  Select,
  Skeleton,
  Tabs,
  Textarea,
} from "@/components/ui/primitives";
import { Modal } from "@/components/ui/modal";
import { cn, formatDateTime, formatDuration, healthColor, relativeTime, severityColor, statusColor, technologyLabel, toStringArray } from "@/lib/utils";

type Developer = { id: string; name: string; email: string; role?: string };

type CheckResult = {
  id: string;
  key: string;
  category: string;
  label: string;
  status: string;
  severity: string | null;
  message: string;
  details: unknown;
  createdAt: string;
};

type Scan = {
  id: string;
  status: string;
  trigger: string;
  progress: number;
  currentStep: string | null;
  createdAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  healthScore: number | null;
  performanceScore: number | null;
  accessibilityScore: number | null;
  seoScore: number | null;
  bestPracticesScore: number | null;
  lcpMs: number | null;
  cls: number | null;
  inpMs?: number | null;
  ttfbMs?: number | null;
  pageLoadMs?: number | null;
  responseTimeMs?: number | null;
  error: string | null;
  screenshotPath: string | null;
  summary?: { counts?: Record<string, number>; ai?: { summary?: string; mode?: string; provider?: string; recurringPatterns?: string[]; topPriorities?: { title: string; reason: string }[]; error?: string | null } } | null;
  metrics?: unknown;
  checks?: CheckResult[];
};

type Issue = {
  id: string;
  title: string;
  description: string;
  severity: string;
  status: string;
  category: string;
  affectedUrl: string | null;
  aiRecommendation: string | null;
  aiRootCause: string | null;
  detectedAt: string;
  lastSeenAt: string;
  assignedDeveloper: { id: string; name: string } | null;
};

type Website = {
  id: string;
  name: string;
  url: string;
  clientName: string;
  technology: string;
  hostingProvider: string | null;
  serverType: string | null;
  frequency: string;
  assignedDeveloperId: string | null;
  status: string;
  authorized: boolean;
  monitoringEnabled: boolean;
  healthScore: number | null;
  notes: string | null;
  tags: unknown;
  lastScanAt: string | null;
  nextScanAt: string | null;
  lastScanStatus: string | null;
  sslExpiresAt: string | null;
  responseTimeMs: number | null;
  wpIntegrationEnabled: boolean;
  hasIntegrationSecret: boolean;
  publicKey: string | null;
  paymentGatewayName: string | null;
  paymentGatewayUrl: string | null;
  createdAt: string;
  assignedDeveloper: Developer | null;
};

type ClientSignals = {
  publicKey: string;
  monitorUrl: string;
  embedSnippet: string;
  windowDays: number;
  rum: {
    summary: { name: string; p75: number | null; rating: string | null; samples: number; unit: "ms" | "score" }[];
    samples: number;
  };
  feedback: {
    total: number;
    nps: number | null;
    promoters: number;
    passives: number;
    detractors: number;
    recent: { id: string; score: number; comment: string | null; pageUrl: string | null; email: string | null; createdAt: string }[];
  };
  bugs: {
    open: number;
    recent: { id: string; description: string; pageUrl: string | null; name: string | null; email: string | null; status: string; createdAt: string }[];
  };
};

type DetailResponse = {
  website: Website;
  latestScan: Scan | null;
  scans: Scan[];
  issues: Issue[];
  issueHistory: { id: string; title: string; severity: string; fixedAt: string | null; category: string; resolutionNotes: string | null }[];
  trend: { createdAt: string; performanceScore: number | null; accessibilityScore: number | null; seoScore: number | null; bestPracticesScore: number | null; healthScore: number | null; lcpMs: number | null; cls: number | null }[];
  issueCounts: Record<string, number>;
  clientSignals: ClientSignals;
};

const TECHNOLOGIES = ["WORDPRESS", "ELEMENTOR", "WOOCOMMERCE", "LARAVEL", "CORE_PHP", "STATIC", "OTHER"];
const FREQUENCIES = ["DAILY", "WEEKLY", "MONTHLY", "MANUAL"];

function statusIcon(status: string) {
  if (status === "PASS") return <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />;
  if (status === "FAIL") return <XCircle className="h-3.5 w-3.5 text-red-500" />;
  if (status === "WARN") return <TriangleAlert className="h-3.5 w-3.5 text-amber-500" />;
  if (status === "ERROR") return <TriangleAlert className="h-3.5 w-3.5 text-red-500" />;
  if (status === "SKIP") return <MinusCircle className="h-3.5 w-3.5 text-slate-400" />;
  return <Info className="h-3.5 w-3.5 text-brand-500" />;
}

function scoreTone(score: number | null | undefined) {
  if (score === null || score === undefined) return "text-slate-400";
  if (score >= 90) return "text-emerald-500";
  if (score >= 70) return "text-amber-500";
  return "text-red-500";
}

export default function WebsiteDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [tab, setTab] = useState<"overview" | "checks" | "issues" | "signals" | "history">("overview");
  const [category, setCategory] = useState("ALL");
  const [editOpen, setEditOpen] = useState(false);
  const [integration, setIntegration] = useState<{ secret: string; endpoint: string; instructions: string } | null>(null);
  const [form, setForm] = useState({
    name: "",
    clientName: "",
    technology: "OTHER",
    frequency: "WEEKLY",
    assignedDeveloperId: "",
    hostingProvider: "",
    serverType: "",
    notes: "",
    authorized: false,
    monitoringEnabled: true,
    paymentGatewayName: "",
    paymentGatewayUrl: "",
  });

  const { data, isLoading, isError, error, isFetching } = useQuery({
    queryKey: ["website", id],
    queryFn: () => api<DetailResponse>(`/api/websites/${id}/detail`),
    refetchInterval: (query) => {
      const response = query.state.data;
      return response?.latestScan?.status === "RUNNING" || response?.latestScan?.status === "QUEUED" ? 5000 : false;
    },
  });

  const developers = useQuery({
    queryKey: ["website-developers"],
    queryFn: () => api<{ facets: { developers: Developer[] } }>("/api/websites?limit=5"),
    select: (response) => response.facets.developers,
  });

  useEffect(() => {
    if (!data) return;
    const website = data.website;
    setForm({
      name: website.name,
      clientName: website.clientName,
      technology: website.technology,
      frequency: website.frequency,
      assignedDeveloperId: website.assignedDeveloperId ?? "",
      hostingProvider: website.hostingProvider ?? "",
      serverType: website.serverType ?? "",
      notes: website.notes ?? "",
      authorized: website.authorized,
      monitoringEnabled: website.monitoringEnabled,
      paymentGatewayName: website.paymentGatewayName ?? "",
      paymentGatewayUrl: website.paymentGatewayUrl ?? "",
    });
  }, [data]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["website", id] });
    queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  };

  const scanNow = useMutation({
    mutationFn: () => api<{ queued: boolean; reason?: string }>(`/api/websites/${id}/scan`, { method: "POST" }),
    onSuccess: (result) => {
      toast(result.queued ? "success" : "info", result.queued ? "Scan queued" : "Scan not queued", result.reason ?? "The worker will process it shortly.");
      setTimeout(refresh, 1200);
    },
    onError: (err) => toast("error", "Could not queue scan", errorMessage(err)),
  });

  const save = useMutation({
    mutationFn: (payload: Record<string, unknown>) => api(`/api/websites/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
    onSuccess: () => {
      toast("success", "Website updated");
      setEditOpen(false);
      refresh();
    },
    onError: (err) => toast("error", "Could not save website", errorMessage(err)),
  });

  const authorize = useMutation({
    mutationFn: (value: boolean) => api(`/api/websites/${id}`, { method: "PATCH", body: JSON.stringify({ authorized: value }) }),
    onSuccess: () => {
      toast("success", "Authorization updated");
      refresh();
    },
    onError: (err) => toast("error", "Could not update authorization", errorMessage(err)),
  });

  const createIntegration = useMutation({
    mutationFn: () => api<{ secret: string; endpoint: string; instructions: string }>(`/api/websites/${id}/integration`, { method: "POST" }),
    onSuccess: (result) => {
      setIntegration(result);
      refresh();
    },
    onError: (err) => toast("error", "Could not create integration secret", errorMessage(err)),
  });

  const updateBug = useMutation({
    mutationFn: ({ reportId, status }: { reportId: string; status: string }) =>
      api(`/api/bug-reports/${reportId}`, { method: "PATCH", body: JSON.stringify({ status }) }),
    onSuccess: () => {
      toast("success", "Bug report updated");
      refresh();
    },
    onError: (err) => toast("error", "Could not update bug report", errorMessage(err)),
  });

  const trend = useMemo(
    () =>
      (data?.trend ?? []).map((point) => ({
        ...point,
        label: new Date(point.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" }),
      })),
    [data?.trend]
  );

  const categories = useMemo(() => {
    const map = new Map<string, number>();
    for (const check of data?.latestScan?.checks ?? []) {
      map.set(check.category, (map.get(check.category) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [data?.latestScan]);

  const filteredChecks = useMemo(
    () => (data?.latestScan?.checks ?? []).filter((check) => category === "ALL" || check.category === category),
    [data?.latestScan, category]
  );

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-9 w-64" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => <Skeleton key={index} className="h-24" />)}
        </div>
        <Skeleton className="h-80" />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <Card>
        <EmptyState
          icon={<TriangleAlert className="h-5 w-5" />}
          title="Website unavailable"
          description={errorMessage(error)}
          action={<Button onClick={refresh}>Retry</Button>}
        />
      </Card>
    );
  }

  const website = data.website;
  const latest = data.latestScan;
  const ai = latest?.summary?.ai;
  const scanning = latest?.status === "QUEUED" || latest?.status === "RUNNING";
  const counts = latest?.summary?.counts ?? {};
  const issueTotal = data.issues.length;

  function submitEdit(event: React.FormEvent) {
    event.preventDefault();
    save.mutate({
      name: form.name.trim(),
      clientName: form.clientName.trim(),
      technology: form.technology,
      frequency: form.frequency,
      assignedDeveloperId: form.assignedDeveloperId || null,
      hostingProvider: form.hostingProvider.trim() || null,
      serverType: form.serverType.trim() || null,
      notes: form.notes.trim() || null,
      monitoringEnabled: form.monitoringEnabled,
      paymentGatewayName: form.paymentGatewayName.trim() || null,
      paymentGatewayUrl: form.paymentGatewayUrl.trim() || null,
      ...(form.authorized !== website.authorized ? { authorized: form.authorized } : {}),
    });
  }

  return (
    <div>
      <Link href="/websites" className="mb-4 inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-brand-600 dark:text-slate-400 dark:hover:text-brand-400">
        <ArrowLeft className="h-3.5 w-3.5" /> Back to portfolio
      </Link>

      <PageHeader
        eyebrow={`${website.clientName} · ${technologyLabel(website.technology)}`}
        title={website.name}
        description={`${website.url.replace(/^https?:\/\//, "")} · ${website.hostingProvider ?? "Hosting not recorded"} · ${website.serverType ?? "Server not recorded"}`}
        actions={
          <>
            <Button variant="outline" onClick={() => setEditOpen(true)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
            <Button variant="outline" onClick={() => authorize.mutate(!website.authorized)} disabled={authorize.isPending} title="Administrators only">
              {website.authorized ? <ShieldOff className="h-3.5 w-3.5" /> : <ShieldCheck className="h-3.5 w-3.5" />}
              {website.authorized ? "Revoke access" : "Authorize"}
            </Button>
            <Button onClick={() => scanNow.mutate()} loading={scanNow.isPending} disabled={!website.authorized || scanning}>
              <RefreshCw className={cn("h-3.5 w-3.5", scanning && "animate-spin")} /> {scanning ? "Scan running" : "Scan now"}
            </Button>
          </>
        }
      />

      {!website.authorized ? (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-700 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          This website is not authorized for scanning. An administrator must confirm client permission before any automated checks can run. Existing history is shown below.
        </div>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-12">
        <Card className="xl:col-span-4">
          <div className="flex items-start gap-4 p-5">
            <HealthRing score={website.healthScore} size={92} strokeWidth={8} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge className={statusColor(website.status)} dot>{website.status}</Badge>
                <Badge className={website.authorized ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" : "border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"}>
                  {website.authorized ? "Authorized" : "Not authorized"}
                </Badge>
                {website.monitoringEnabled ? <Badge className="border-brand-200 bg-brand-50 text-brand-700 dark:border-brand-800 dark:bg-brand-950 dark:text-brand-300">Monitoring</Badge> : null}
              </div>
              <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">Last scan {website.lastScanAt ? relativeTime(website.lastScanAt) : "never"}</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Next scan {website.nextScanAt ? formatDateTime(website.nextScanAt) : "manual only"}</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">SSL {website.sslExpiresAt ? `expires ${formatDateTime(website.sslExpiresAt)}` : "not recorded"}</p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{issueTotal} open issue(s)</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
            {toStringArray(website.tags).length > 0 ? toStringArray(website.tags).map((tag) => (
              <Badge key={tag} className="border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">{tag}</Badge>
            )) : <span className="text-[10px] text-slate-400">No tags</span>}
          </div>
          {latest?.screenshotPath ? (
            <a href={`/api/scans/${latest.id}/screenshot`} target="_blank" rel="noreferrer" className="group relative block border-t border-slate-200 dark:border-slate-800">
              <img src={`/api/scans/${latest.id}/screenshot`} alt={`Screenshot of ${website.name}`} className="h-36 w-full object-cover object-top" />
              <span className="absolute bottom-2 right-2 flex items-center gap-1 rounded bg-slate-950/70 px-1.5 py-0.5 text-[9px] font-medium text-white">
                <Camera className="h-2.5 w-2.5" /> Latest screenshot
              </span>
            </a>
          ) : null}
        </Card>

        <div className="grid gap-4 sm:grid-cols-2 xl:col-span-8 xl:grid-cols-3">
          {[
            { label: "Performance", value: latest?.performanceScore, icon: <Gauge className="h-4 w-4" />, detail: latest?.lcpMs ? `LCP ${Math.round(latest.lcpMs)} ms` : "Lighthouse mobile" },
            { label: "Accessibility", value: latest?.accessibilityScore, icon: <BadgeCheck className="h-4 w-4" />, detail: "WCAG-oriented audit" },
            { label: "SEO", value: latest?.seoScore, icon: <SearchCheck className="h-4 w-4" />, detail: "Crawlability & metadata" },
            { label: "Best practices", value: latest?.bestPracticesScore, icon: <ShieldCheck className="h-4 w-4" />, detail: "Security & trust" },
            { label: "Server response", value: website.responseTimeMs, suffix: "ms", icon: <Timer className="h-4 w-4" />, detail: "Homepage TTFB" },
            { label: "Open issues", value: issueTotal, icon: <Wrench className="h-4 w-4" />, detail: `${data.issueCounts.CRITICAL ?? 0} critical · ${data.issueCounts.HIGH ?? 0} high` },
          ].map((metric) => (
            <Card key={metric.label} className="p-4">
              <div className="flex items-start justify-between">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{metric.label}</p>
                <span className="text-slate-300 dark:text-slate-600">{metric.icon}</span>
              </div>
              <p className={cn("mt-2 text-2xl font-bold tracking-tight", metric.label === "Server response" ? "text-slate-800 dark:text-slate-100" : metric.label === "Open issues" ? (metric.value ? "text-amber-500" : "text-emerald-500") : scoreTone(metric.value))}>
                {metric.value ?? "—"}{metric.suffix && metric.value ? <span className="ml-0.5 text-xs font-medium text-slate-400">{metric.suffix}</span> : null}
              </p>
              <p className="mt-0.5 text-[10px] text-slate-400">{metric.detail}</p>
            </Card>
          ))}
        </div>
      </div>

      <div className="mt-5">
        <Tabs
          tabs={[
            { value: "overview", label: "Overview" },
            { value: "checks", label: "Checks", count: latest?.checks?.length },
            { value: "issues", label: "Issues", count: issueTotal },
            { value: "signals", label: "Client signals", count: data.clientSignals.feedback.total + data.clientSignals.bugs.open },
            { value: "history", label: "Scan history", count: data.scans.length },
          ]}
          value={tab}
          onChange={(value) => setTab(value as typeof tab)}
        />
      </div>

      {tab === "overview" ? (
        <div className="mt-4 grid gap-4 xl:grid-cols-12">
          <Card className="xl:col-span-7">
            <CardHeader
              title="Performance trend"
              description="Lighthouse scores and health score across recent scans"
              action={<span className="flex items-center gap-2 text-[10px] text-slate-400"><span className="h-2 w-2 rounded-full bg-brand-500" /> Performance <span className="h-2 w-2 rounded-full bg-emerald-500" /> Health</span>}
            />
            <div className="h-[260px] px-2 pb-3 pt-4">
              {trend.length === 0 ? (
                <div className="flex h-full items-center justify-center text-xs text-slate-400">No completed scans yet.</div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={trend} margin={{ top: 4, right: 16, left: -18, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="currentColor" className="text-slate-200 dark:text-slate-800" />
                    <XAxis dataKey="label" tickLine={false} axisLine={false} />
                    <YAxis domain={[0, 100]} tickLine={false} axisLine={false} />
                    <Tooltip />
                    <Line type="monotone" dataKey="performanceScore" name="Performance" stroke="#338fff" strokeWidth={2} dot={false} connectNulls />
                    <Line type="monotone" dataKey="healthScore" name="Health" stroke="#10b981" strokeWidth={2} dot={false} connectNulls />
                    <Line type="monotone" dataKey="accessibilityScore" name="Accessibility" stroke="#a855f7" strokeWidth={1.5} dot={false} connectNulls />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
          </Card>

          <Card className="relative overflow-hidden xl:col-span-5">
            <CardHeader
              title={<span className="flex items-center gap-1.5"><Wrench className="h-3.5 w-3.5 text-brand-500" /> AI maintenance brief</span>}
              description={latest ? `Latest scan ${relativeTime(latest.createdAt)}${ai?.mode === "ai" ? " · LLM assisted" : " · rule-based"}` : "No scan available"}
            />
            <div className="px-5 pb-5 pt-3">
              {scanning ? (
                <div className="py-6">
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-300">{latest?.currentStep ?? "Scanning"}…</p>
                  <Progress value={latest?.progress ?? 0} className="mt-2" />
                  <p className="mt-1 text-[10px] text-slate-400">{latest?.progress ?? 0}% complete</p>
                </div>
              ) : ai?.summary ? (
                <>
                  <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">{ai.summary}</p>
                  {ai.recurringPatterns && ai.recurringPatterns.length > 0 ? (
                    <ul className="mt-3 space-y-1">
                      {ai.recurringPatterns.slice(0, 3).map((pattern, index) => (
                        <li key={index} className="flex items-start gap-1.5 text-[11px] text-slate-500 dark:text-slate-400"><ChevronRight className="mt-0.5 h-3 w-3 shrink-0 text-brand-500" />{pattern}</li>
                      ))}
                    </ul>
                  ) : null}
                  {ai.error ? <p className="mt-2 rounded bg-amber-50 px-2 py-1 text-[10px] text-amber-600 dark:bg-amber-950/30 dark:text-amber-400">AI note: {ai.error}</p> : null}
                  <p className="mt-3 text-[10px] text-slate-400">Evidence-bound analysis. No fixes were applied to the website.</p>
                </>
              ) : (
                <div className="py-8 text-center">
                  <Wrench className="mx-auto h-6 w-6 text-slate-300 dark:text-slate-600" />
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">No analysis yet. Run a scan to generate a verified brief.</p>
                </div>
              )}
            </div>
          </Card>

          <Card className="xl:col-span-4">
            <CardHeader title="Core Web Vitals" description="Lighthouse lab measurements" />
            <div className="space-y-3 px-5 pb-5 pt-3">
              {[
                { label: "LCP", value: latest?.lcpMs, format: (v: number) => `${Math.round(v)} ms`, target: "≤ 2500 ms" },
                { label: "CLS", value: latest?.cls, format: (v: number) => v.toFixed(3), target: "≤ 0.1" },
                { label: "INP", value: latest?.inpMs, format: (v: number) => `${Math.round(v)} ms`, target: "≤ 200 ms" },
                { label: "TTFB", value: latest?.ttfbMs, format: (v: number) => `${Math.round(v)} ms`, target: "≤ 800 ms" },
                { label: "Page load", value: latest?.pageLoadMs, format: (v: number) => `${(v / 1000).toFixed(2)} s`, target: "informational" },
              ].map((item) => (
                <div key={item.label} className="flex items-center justify-between border-b border-slate-100 pb-2 last:border-0 last:pb-0 dark:border-slate-800">
                  <div>
                    <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">{item.label}</p>
                    <p className="text-[10px] text-slate-400">Target {item.target}</p>
                  </div>
                  <span className={cn("text-xs font-semibold", item.value === null || item.value === undefined ? "text-slate-400" : "text-slate-700 dark:text-slate-200")}>
                    {item.value === null || item.value === undefined ? "—" : item.format(item.value)}
                  </span>
                </div>
              ))}
            </div>
          </Card>

          <Card className="xl:col-span-4">
            <CardHeader title="Issue severity" description="Currently open findings" action={<Link href={`/issues?websiteId=${website.id}`} className="text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-400">View issues</Link>} />
            <div className="space-y-2 px-5 pb-5 pt-3">
              {["CRITICAL", "HIGH", "MEDIUM", "LOW"].map((severity) => {
                const count = data.issueCounts[severity] ?? 0;
                return (
                  <div key={severity} className="flex items-center gap-2">
                    <Badge className={cn("w-20 justify-center", severityColor(severity))}>{severity}</Badge>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div className={cn("h-full rounded-full", severity === "CRITICAL" ? "bg-red-500" : severity === "HIGH" ? "bg-orange-500" : severity === "MEDIUM" ? "bg-amber-500" : "bg-sky-500")} style={{ width: `${issueTotal ? (count / issueTotal) * 100 : 0}%` }} />
                    </div>
                    <span className="w-6 text-right text-xs font-semibold text-slate-600 dark:text-slate-300">{count}</span>
                  </div>
                );
              })}
            </div>
          </Card>

          <Card className="xl:col-span-4">
            <CardHeader title="Maintenance details" description="Inventory and access facts" />
            <div className="space-y-2 px-5 pb-5 pt-3 text-xs">
              {[
                ["Client", website.clientName],
                ["Technology", technologyLabel(website.technology)],
                ["Hosting", website.hostingProvider ?? "—"],
                ["Server", website.serverType ?? "—"],
                ["Frequency", website.frequency],
                ["Assignee", website.assignedDeveloper?.name ?? "Unassigned"],
                ["WordPress plugin", website.wpIntegrationEnabled ? (website.hasIntegrationSecret ? "Enabled" : "Enabled, secret missing") : "Not configured"],
                ["Payment gateway", website.paymentGatewayName ? `${website.paymentGatewayName}${website.paymentGatewayUrl ? " · monitored" : " · URL missing"}` : "Not configured"],
                ["Inventory added", formatDateTime(website.createdAt)],
              ].map(([label, value]) => (
                <div key={label} className="flex items-start justify-between gap-3 border-b border-slate-100 pb-2 last:border-0 last:pb-0 dark:border-slate-800">
                  <span className="text-slate-400">{label}</span>
                  <span className="text-right font-medium text-slate-700 dark:text-slate-200">{value}</span>
                </div>
              ))}
              {website.notes ? (
                <div className="rounded-lg bg-slate-50 p-2.5 text-[11px] leading-relaxed text-slate-500 dark:bg-slate-800/50 dark:text-slate-400">{website.notes}</div>
              ) : null}
            </div>
          </Card>

          <Card className="xl:col-span-12">
            <CardHeader
              title="WordPress monitoring plugin"
              description="Optional signed integration that adds version, plugin and database facts the public scanner cannot see."
              action={website.hasIntegrationSecret ? <Badge className="border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">Secret configured</Badge> : null}
            />
            <div className="flex flex-col gap-3 px-5 pb-5 pt-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="max-w-2xl text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                The plugin exposes a signed read-only endpoint. Nexelt Website Manager Agent signs the request with HMAC-SHA256. The shared secret is shown only once and stored encrypted. Rotating it instantly invalidates the old secret.
              </p>
              <Button variant="outline" onClick={() => createIntegration.mutate()} loading={createIntegration.isPending}>
                <KeyRound className="h-3.5 w-3.5" /> {website.hasIntegrationSecret ? "Rotate secret" : "Generate secret"}
              </Button>
            </div>
          </Card>
        </div>
      ) : null}

      {tab === "checks" ? (
        <div className="mt-4">
          {!latest ? (
            <Card><EmptyState icon={<ListChecks className="h-5 w-5" />} title="No checks yet" description="Run the first scan to populate the audit results." action={website.authorized ? <Button onClick={() => scanNow.mutate()}>Run scan</Button> : null} /></Card>
          ) : (
            <>
              <div className="mb-3 flex flex-wrap gap-1.5">
                <button
                  onClick={() => setCategory("ALL")}
                  className={cn("rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors", category === "ALL" ? "border-brand-200 bg-brand-50 text-brand-700 dark:border-brand-800 dark:bg-brand-950 dark:text-brand-300" : "border-slate-200 text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800")}
                >
                  All ({latest.checks?.length ?? 0})
                </button>
                {categories.map(([name, count]) => (
                  <button
                    key={name}
                    onClick={() => setCategory(name)}
                    className={cn("rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors", category === name ? "border-brand-200 bg-brand-50 text-brand-700 dark:border-brand-800 dark:bg-brand-950 dark:text-brand-300" : "border-slate-200 text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800")}
                  >
                    {name.charAt(0).toUpperCase() + name.slice(1)} ({count})
                  </button>
                ))}
              </div>
              <Card className="overflow-hidden">
                <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-400">
                    {["PASS", "WARN", "FAIL", "ERROR", "SKIP", "INFO"].map((status) => (
                      <span key={status} className="flex items-center gap-1">{statusIcon(status)} {status} {counts[status.toLowerCase()] ?? 0}</span>
                    ))}
                  </div>
                  <span className="text-[10px] text-slate-400">{formatDateTime(latest.createdAt)}</span>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredChecks.map((check) => (
                    <details key={check.id} className="group px-4 py-3 open:bg-slate-50/50 dark:open:bg-slate-800/20">
                      <summary className="flex cursor-pointer list-none items-start gap-2.5">
                        <span className="mt-0.5">{statusIcon(check.status)}</span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">{check.label}</p>
                            <Badge className={statusColor(check.status)}>{check.status}</Badge>
                            {check.severity ? <Badge className={severityColor(check.severity)}>{check.severity}</Badge> : null}
                            <span className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[9px] text-slate-400 dark:bg-slate-800">{check.key}</span>
                          </div>
                          <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">{check.message}</p>
                        </div>
                        <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-300 transition-transform group-open:rotate-90" />
                      </summary>
                      {check.details && Object.keys(check.details as object).length > 0 ? (
                        <pre className="mt-2 max-h-48 overflow-auto rounded-lg bg-slate-950 p-2.5 text-[10px] leading-relaxed text-slate-300">{JSON.stringify(check.details, null, 2)}</pre>
                      ) : (
                        <p className="mt-2 text-[10px] text-slate-400">No additional evidence recorded.</p>
                      )}
                    </details>
                  ))}
                </div>
              </Card>
            </>
          )}
        </div>
      ) : null}

      {tab === "issues" ? (
        <div className="mt-4">
          <Card className="overflow-hidden">
            {data.issues.length === 0 ? (
              <EmptyState icon={<CheckCircle2 className="h-5 w-5" />} title="No open issues" description="This website has no active findings. Fixed issues remain in the history." action={<Link href={`/issues?websiteId=${website.id}`}><Button variant="outline">Open issue board</Button></Link>} />
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.issues.map((issue) => (
                  <Link key={issue.id} href={`/issues?issue=${issue.id}`} className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <Badge className={severityColor(issue.severity)}>{issue.severity}</Badge>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">{issue.title}</p>
                        <Badge className={statusColor(issue.status)}>{issue.status.replace("_", " ")}</Badge>
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-500 dark:text-slate-400">{issue.description}</p>
                      <p className="mt-1 text-[10px] text-slate-400">
                        {issue.category} · last seen {relativeTime(issue.lastSeenAt)} · {issue.assignedDeveloper?.name ?? "unassigned"}
                      </p>
                    </div>
                    <ChevronRight className="mt-1 h-3.5 w-3.5 shrink-0 text-slate-300" />
                  </Link>
                ))}
              </div>
            )}
          </Card>

          {data.issueHistory.length > 0 ? (
            <Card className="mt-4">
              <CardHeader title="Recently fixed" description="Issues closed by the team" />
              <div className="divide-y divide-slate-100 px-5 pb-4 pt-2 dark:divide-slate-800">
                {data.issueHistory.map((issue) => (
                  <div key={issue.id} className="flex items-center gap-3 py-2">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-slate-700 dark:text-slate-200">{issue.title}</p>
                      <p className="text-[10px] text-slate-400">{issue.category} · fixed {relativeTime(issue.fixedAt)}</p>
                    </div>
                    <Badge className={severityColor(issue.severity)}>{issue.severity}</Badge>
                  </div>
                ))}
              </div>
            </Card>
          ) : null}
        </div>
      ) : null}

      {tab === "signals" ? (
        <div className="mt-4 grid gap-4 xl:grid-cols-12">
          <Card className="xl:col-span-12">
            <CardHeader
              title={<span className="flex items-center gap-1.5"><Code2 className="h-3.5 w-3.5 text-brand-500" /> Embeddable client monitor</span>}
              description="Paste this snippet before the closing body tag on the client website. It collects anonymous Core Web Vitals and adds optional feedback and bug-report buttons."
              action={<Badge className="border-brand-200 bg-brand-50 text-brand-700 dark:border-brand-800 dark:bg-brand-950 dark:text-brand-300">Optional widget included</Badge>}
            />
            <div className="px-5 pb-5 pt-3">
              <div className="flex items-start gap-2 rounded-lg bg-slate-950 px-3 py-2.5 font-mono text-[11px] text-emerald-300">
                <code className="min-w-0 flex-1 break-all">{data.clientSignals.embedSnippet}</code>
                <button
                  onClick={() => navigator.clipboard.writeText(data.clientSignals.embedSnippet).then(() => toast("success", "Embed snippet copied"))}
                  className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                  title="Copy embed snippet"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="mt-3 grid gap-2 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400 sm:grid-cols-3">
                <p><span className="font-semibold text-slate-700 dark:text-slate-200">Privacy-safe.</span> No cookies, form values or customer data are collected.</p>
                <p><span className="font-semibold text-slate-700 dark:text-slate-200">Real-user metrics.</span> LCP, FCP, CLS, INP and TTFB are aggregated as p75 over 30 days.</p>
                <p><span className="font-semibold text-slate-700 dark:text-slate-200">Client feedback.</span> NPS responses and bug reports appear here and trigger notifications.</p>
              </div>
            </div>
          </Card>

          {[
            { label: "Net promoter score", value: data.clientSignals.feedback.nps === null ? "—" : String(data.clientSignals.feedback.nps), detail: `${data.clientSignals.feedback.total} response(s) in 30 days`, icon: <Star className="h-4 w-4" /> },
            { label: "Feedback responses", value: data.clientSignals.feedback.total, detail: `${data.clientSignals.feedback.promoters} promoters · ${data.clientSignals.feedback.detractors} detractors`, icon: <MessageSquareText className="h-4 w-4" /> },
            { label: "Open bug reports", value: data.clientSignals.bugs.open, detail: "Submitted by clients through the widget", icon: <Bug className="h-4 w-4" /> },
            { label: "RUM samples", value: data.clientSignals.rum.samples, detail: "Real-user measurements in 30 days", icon: <Gauge className="h-4 w-4" /> },
          ].map((metric) => (
            <Card key={metric.label} className="p-4 xl:col-span-3">
              <div className="flex items-start justify-between">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{metric.label}</p>
                <span className="text-slate-300 dark:text-slate-600">{metric.icon}</span>
              </div>
              <p className="mt-2 text-2xl font-bold tracking-tight text-slate-800 dark:text-slate-100">{metric.value}</p>
              <p className="mt-0.5 text-[10px] text-slate-400">{metric.detail}</p>
            </Card>
          ))}

          <Card className="xl:col-span-7">
            <CardHeader title="Real-user Core Web Vitals" description="Field measurements reported by visitors (p75, last 30 days)" />
            <div className="space-y-2 px-5 pb-5 pt-3">
              {data.clientSignals.rum.samples === 0 ? (
                <div className="py-8 text-center">
                  <Gauge className="mx-auto h-6 w-6 text-slate-300 dark:text-slate-600" />
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">No field data yet. Install the snippet to start collecting measurements.</p>
                </div>
              ) : (
                data.clientSignals.rum.summary.map((vital) => (
                  <div key={vital.name} className="flex items-center justify-between border-b border-slate-100 pb-2 last:border-0 last:pb-0 dark:border-slate-800">
                    <div>
                      <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">{vital.name}</p>
                      <p className="text-[10px] text-slate-400">{vital.samples} sample(s)</p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        {vital.p75 === null ? "—" : vital.unit === "score" ? vital.p75.toFixed(3) : `${Math.round(vital.p75)} ms`}
                      </p>
                      <Badge className={vital.rating === "good" ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" : vital.rating === "poor" ? "border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300" : "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300"}>
                        {vital.rating ?? "no data"}
                      </Badge>
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>

          <Card className="xl:col-span-5">
            <CardHeader title="Feedback mix" description="NPS categories for the last 30 days" />
            <div className="space-y-2 px-5 pb-5 pt-3">
              {[
                ["Promoters (9-10)", data.clientSignals.feedback.promoters, "bg-emerald-500"],
                ["Passives (7-8)", data.clientSignals.feedback.passives, "bg-amber-500"],
                ["Detractors (0-6)", data.clientSignals.feedback.detractors, "bg-red-500"],
              ].map(([label, count, color]) => (
                <div key={String(label)} className="flex items-center gap-2">
                  <span className="w-28 text-[11px] text-slate-500 dark:text-slate-400">{label}</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div className={cn("h-full rounded-full", String(color))} style={{ width: `${data.clientSignals.feedback.total ? (Number(count) / data.clientSignals.feedback.total) * 100 : 0}%` }} />
                  </div>
                  <span className="w-6 text-right text-xs font-semibold text-slate-600 dark:text-slate-300">{Number(count)}</span>
                </div>
              ))}
              <div className="mt-3 rounded-lg bg-slate-50 p-2.5 text-[10px] leading-relaxed text-slate-500 dark:bg-slate-800/50 dark:text-slate-400">
                The widget and its feedback/bug forms can be disabled by removing <code className="rounded bg-slate-200 px-1 dark:bg-slate-700">&amp;widget=1</code> from the embed URL.
              </div>
            </div>
          </Card>

          <Card className="xl:col-span-6">
            <CardHeader title="Recent feedback" description="Latest NPS comments from visitors" />
            <div className="divide-y divide-slate-100 px-5 pb-4 pt-2 dark:divide-slate-800">
              {data.clientSignals.feedback.recent.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-400">No feedback responses yet.</p>
              ) : (
                data.clientSignals.feedback.recent.map((response) => (
                  <div key={response.id} className="flex items-start gap-2 py-2.5">
                    <Badge className={response.score >= 9 ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" : response.score <= 6 ? "border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300" : "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300"}>{response.score}/10</Badge>
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] text-slate-600 dark:text-slate-300">{response.comment || "No comment provided."}</p>
                      <p className="mt-0.5 text-[10px] text-slate-400">{response.pageUrl ?? "unknown page"} · {relativeTime(response.createdAt)}</p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>

          <Card className="xl:col-span-6">
            <CardHeader title="Bug reports" description="Issues submitted by clients through the widget" action={<Badge className={data.clientSignals.bugs.open > 0 ? "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300" : "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"}>{data.clientSignals.bugs.open} open</Badge>} />
            <div className="divide-y divide-slate-100 px-5 pb-4 pt-2 dark:divide-slate-800">
              {data.clientSignals.bugs.recent.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-400">No bug reports yet.</p>
              ) : (
                data.clientSignals.bugs.recent.map((report) => (
                  <div key={report.id} className="py-2.5">
                    <div className="flex items-center gap-1.5">
                      <Badge className={report.status === "OPEN" ? "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300" : "border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"}>{report.status}</Badge>
                      <p className="text-[10px] text-slate-400">{report.name || "Anonymous"} · {relativeTime(report.createdAt)}</p>
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">{report.description}</p>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[10px] text-slate-400">{report.pageUrl ?? "unknown page"}{report.email ? ` · ${report.email}` : ""}</p>
                      <button
                        onClick={() => updateBug.mutate({ reportId: report.id, status: report.status === "OPEN" ? "RESOLVED" : "OPEN" })}
                        className="text-[10px] font-medium text-brand-600 hover:underline disabled:opacity-50 dark:text-brand-400"
                        disabled={updateBug.isPending}
                      >
                        {report.status === "OPEN" ? "Mark resolved" : "Reopen"}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>

          <Card className="xl:col-span-12">
            <CardHeader
              title="Payment gateway watchdog"
              description="Every scan checks the configured gateway URL without sending credentials or creating a transaction."
              action={<Button variant="outline" onClick={() => setEditOpen(true)}><Pencil className="h-3.5 w-3.5" /> Configure</Button>}
            />
            <div className="flex flex-col gap-2 px-5 pb-5 pt-3 text-xs sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-semibold text-slate-700 dark:text-slate-200">{website.paymentGatewayName || "Not configured"}</p>
                <p className="mt-0.5 break-all text-[11px] text-slate-400">{website.paymentGatewayUrl || "Add a gateway name and HTTPS monitoring URL to enable checkout availability checks."}</p>
              </div>
              <Badge className={website.paymentGatewayUrl ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" : "border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"}>
                {website.paymentGatewayUrl ? "Monitored on every scan" : "Not configured"}
              </Badge>
            </div>
          </Card>
        </div>
      ) : null}

      {tab === "history" ? (
        <div className="mt-4">
          <Card className="overflow-hidden">
            <CardHeader title="Scan history" description="Most recent 15 runs for this website" action={<Link href={`/scans?websiteId=${website.id}`} className="text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-400">Open scan log</Link>} />
            {data.scans.length === 0 ? (
              <EmptyState icon={<History className="h-5 w-5" />} title="No scans recorded" description="Manual and scheduled scans will appear here." />
            ) : (
              <div className="mt-2 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="table-header">
                    <tr>
                      <th className="px-4 py-2.5 text-left font-semibold">Started</th>
                      <th className="px-4 py-2.5 text-left font-semibold">Trigger</th>
                      <th className="px-4 py-2.5 text-left font-semibold">Status</th>
                      <th className="px-4 py-2.5 text-left font-semibold">Health</th>
                      <th className="px-4 py-2.5 text-left font-semibold">Performance</th>
                      <th className="px-4 py-2.5 text-left font-semibold">LCP</th>
                      <th className="px-4 py-2.5 text-left font-semibold">Duration</th>
                      <th className="px-4 py-2.5" />
                    </tr>
                  </thead>
                  <tbody>
                    {data.scans.map((scan) => (
                      <tr key={scan.id} className="border-b border-slate-100 last:border-0 dark:border-slate-800/70">
                        <td className="whitespace-nowrap px-4 py-2.5 text-xs text-slate-600 dark:text-slate-300">{formatDateTime(scan.createdAt)}</td>
                        <td className="px-4 py-2.5 text-[11px] text-slate-500">{scan.trigger}</td>
                        <td className="px-4 py-2.5"><Badge className={statusColor(scan.status)} dot>{scan.status}</Badge></td>
                        <td className={cn("px-4 py-2.5 text-xs font-semibold", healthColor(scan.healthScore))}>{scan.healthScore ?? "—"}</td>
                        <td className={cn("px-4 py-2.5 text-xs font-semibold", scoreTone(scan.performanceScore))}>{scan.performanceScore ?? "—"}</td>
                        <td className="px-4 py-2.5 text-[11px] text-slate-500">{scan.lcpMs ? `${Math.round(scan.lcpMs)} ms` : "—"}</td>
                        <td className="px-4 py-2.5 text-[11px] text-slate-500">{formatDuration(scan.durationMs)}</td>
                        <td className="px-4 py-2.5 text-right">
                          <Link href={`/scans?scan=${scan.id}`} className="text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-400">Details</Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-4 text-[10px] text-slate-400">
        <span className="flex items-center gap-1.5"><Info className="h-3 w-3" /> Data refreshes while a scan is running</span>
        <span className="flex items-center gap-1.5"><CalendarClock className="h-3 w-3" /> Scheduled scans respect the configured frequency</span>
        {isFetching ? <span className="flex items-center gap-1.5"><RefreshCw className="h-3 w-3 animate-spin" /> Updating</span> : null}
      </div>

      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title={`Edit ${website.name}`}
        description="Inventory, scheduling and assignment. URL changes reset authorization for non-admins."
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setEditOpen(false)}>Cancel</Button>
            <Button type="submit" form="edit-website-form" loading={save.isPending}>Save changes</Button>
          </>
        }
      >
        <form id="edit-website-form" onSubmit={submitEdit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Website name" htmlFor="edit-name"><Input id="edit-name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required /></Field>
            <Field label="Client" htmlFor="edit-client"><Input id="edit-client" value={form.clientName} onChange={(event) => setForm({ ...form, clientName: event.target.value })} required /></Field>
            <Field label="Technology" htmlFor="edit-tech">
              <Select id="edit-tech" value={form.technology} onChange={(event) => setForm({ ...form, technology: event.target.value })}>
                {TECHNOLOGIES.map((value) => <option key={value} value={value}>{technologyLabel(value)}</option>)}
              </Select>
            </Field>
            <Field label="Frequency" htmlFor="edit-frequency">
              <Select id="edit-frequency" value={form.frequency} onChange={(event) => setForm({ ...form, frequency: event.target.value })}>
                {FREQUENCIES.map((value) => <option key={value} value={value}>{value.charAt(0) + value.slice(1).toLowerCase()}</option>)}
              </Select>
            </Field>
            <Field label="Hosting" htmlFor="edit-hosting"><Input id="edit-hosting" value={form.hostingProvider} onChange={(event) => setForm({ ...form, hostingProvider: event.target.value })} /></Field>
            <Field label="Server type" htmlFor="edit-server"><Input id="edit-server" value={form.serverType} onChange={(event) => setForm({ ...form, serverType: event.target.value })} /></Field>
            <Field label="Payment gateway" htmlFor="edit-gateway" hint="Optional. Example: Razorpay, PayU, Stripe."><Input id="edit-gateway" value={form.paymentGatewayName} onChange={(event) => setForm({ ...form, paymentGatewayName: event.target.value })} placeholder="Razorpay" /></Field>
            <Field label="Gateway monitoring URL" htmlFor="edit-gateway-url" hint="HTTPS status or API URL. No credentials are sent."><Input id="edit-gateway-url" value={form.paymentGatewayUrl} onChange={(event) => setForm({ ...form, paymentGatewayUrl: event.target.value })} placeholder="https://api.razorpay.com/v1/" /></Field>
            <Field label="Assigned developer" htmlFor="edit-assignee">
              <Select id="edit-assignee" value={form.assignedDeveloperId} onChange={(event) => setForm({ ...form, assignedDeveloperId: event.target.value })}>
                <option value="">Unassigned</option>
                {(developers.data ?? []).map((developer) => <option key={developer.id} value={developer.id}>{developer.name}</option>)}
              </Select>
            </Field>
          </div>
          <Field label="Notes" htmlFor="edit-notes"><Textarea id="edit-notes" value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></Field>
          <div className="space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <Checkbox checked={form.monitoringEnabled} onChange={(checked) => setForm({ ...form, monitoringEnabled: checked })} label="Monitoring enabled" />
            <Checkbox checked={form.authorized} onChange={(checked) => setForm({ ...form, authorized: checked })} label="Authorized for scanning" description="Changing this requires the administrator role." />
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(integration)}
        onClose={() => setIntegration(null)}
        title="WordPress integration secret"
        description="Copy this secret now. It is shown only once and cannot be retrieved later."
        size="md"
        footer={<Button onClick={() => setIntegration(null)}>Done</Button>}
      >
        {integration ? (
          <div className="space-y-3">
            <div>
              <p className="field-label">Shared secret</p>
              <div className="flex items-center gap-2 rounded-lg bg-slate-950 px-3 py-2 font-mono text-[11px] text-emerald-300">
                <span className="min-w-0 flex-1 break-all">{integration.secret}</span>
                <button
                  onClick={() => navigator.clipboard.writeText(integration.secret).then(() => toast("success", "Secret copied"))}
                  className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                  title="Copy secret"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div>
              <p className="field-label">Endpoint</p>
              <p className="break-all rounded-lg bg-slate-100 px-3 py-2 font-mono text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">{integration.endpoint}</p>
            </div>
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[11px] leading-relaxed text-amber-700 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">
              {integration.instructions}
            </div>
            <p className="flex items-start gap-1.5 text-[10px] text-slate-400">
              <Lock className="mt-0.5 h-3 w-3 shrink-0" />
              Store the secret in <code className="mx-0.5 rounded bg-slate-100 px-1 dark:bg-slate-800">wp-config.php</code> as NEXELT-WEBSITE-MANAGER-AGENT_SHARED_SECRET. Never commit it to source control.
            </p>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

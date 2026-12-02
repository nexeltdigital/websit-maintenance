"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronRight,
  Clock,
  FileText,
  History,
  Info,
  MinusCircle,
  RefreshCw,
  Search,
  TriangleAlert,
  X,
  XCircle,
} from "lucide-react";
import { api, errorMessage } from "@/lib/client-api";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  HealthRing,
  Input,
  PageHeader,
  Pagination,
  Progress,
  Select,
  Skeleton,
  Tabs,
} from "@/components/ui/primitives";
import { Modal } from "@/components/ui/modal";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { useQueryParam } from "@/components/ui/use-query-param";
import { cn, formatDateTime, formatDuration, healthColor, relativeTime, severityColor, statusColor } from "@/lib/utils";

type ScanSummary = {
  counts?: Record<string, number>;
  ai?: {
    summary?: string;
    mode?: string;
    provider?: string;
    error?: string | null;
    topPriorities?: { title: string; reason: string }[];
    recurringPatterns?: string[];
  };
};

type Check = {
  id: string;
  key: string;
  category: string;
  label: string;
  status: string;
  severity: string | null;
  message: string;
  details: unknown;
};

type ScanItem = {
  id: string;
  websiteId: string;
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
  error: string | null;
  summary: ScanSummary | null;
  website: { id: string; name: string; url: string; clientName: string };
  triggeredBy: { id: string; name: string } | null;
  _count: { checks: number; issues: number };
};

type ScanDetail = ScanItem & {
  metrics: unknown;
  screenshotPath: string | null;
  checks: Check[];
  issues: {
    id: string;
    title: string;
    severity: string;
    status: string;
    category: string;
    description: string;
    affectedUrl: string | null;
    aiRecommendation: string | null;
    assignedDeveloper: { id: string; name: string } | null;
  }[];
};

type ScanListResponse = { scans: ScanItem[]; total: number; page: number; limit: number; pages: number };

function checkIcon(status: string) {
  if (status === "PASS") return <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />;
  if (status === "FAIL") return <XCircle className="h-3.5 w-3.5 text-red-500" />;
  if (status === "WARN" || status === "ERROR") return <TriangleAlert className="h-3.5 w-3.5 text-amber-500" />;
  if (status === "SKIP") return <MinusCircle className="h-3.5 w-3.5 text-slate-400" />;
  return <Info className="h-3.5 w-3.5 text-brand-500" />;
}

export default function ScansPage() {
  const queryClient = useQueryClient();
  const [scanParam, setScanParam] = useQueryParam("scan");
  const [websiteParam, setWebsiteParam] = useQueryParam("websiteId");
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("ALL");
  const [tab, setTab] = useState<"checks" | "issues" | "ai">("checks");

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const listKey = useMemo(
    () => ["scans", { page, search, status, websiteId: websiteParam }] as const,
    [page, search, status, websiteParam]
  );

  const { data, isLoading, isError, error } = useQuery({
    queryKey: listKey,
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), limit: "25" });
      if (search) params.set("search", search);
      if (status !== "ALL") params.set("status", status);
      if (websiteParam) params.set("websiteId", websiteParam);
      return api<ScanListResponse>(`/api/scans?${params.toString()}`);
    },
    refetchInterval: 10_000,
  });

  const detail = useQuery({
    queryKey: ["scan", scanParam],
    queryFn: () => api<{ scan: ScanDetail }>(`/api/scans/${scanParam}`),
    enabled: Boolean(scanParam),
    refetchInterval: (query) => {
      const value = query.state.data?.scan;
      return value?.status === "RUNNING" || value?.status === "QUEUED" ? 4000 : false;
    },
  });

  const scan = detail.data?.scan;
  const running = data?.scans.some((item) => item.status === "RUNNING" || item.status === "QUEUED");
  const filterActive = Boolean(search || status !== "ALL" || websiteParam);

  function clearFilters() {
    setSearchInput("");
    setSearch("");
    setStatus("ALL");
    setWebsiteParam(null);
  }

  return (
    <div>
      <PageHeader
        eyebrow="Audit trail"
        title="Scan history"
        description="Every manual and scheduled scan, with its checks, measurements and AI brief. Results reflect what was observed at scan time."
        actions={
          <>
            <Badge className={running ? "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300" : "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"} dot>
              {running ? "Worker active" : "Worker idle"}
            </Badge>
            <Button variant="outline" onClick={() => queryClient.invalidateQueries({ queryKey: ["scans"] })}>
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </Button>
          </>
        }
      />

      <Card className="mb-4 p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <Input value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Search by website, client or scan ID…" className="pl-9" />
            {searchInput ? (
              <button onClick={() => setSearchInput("")} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-600" aria-label="Clear search">
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }} className="w-40">
              <option value="ALL">All statuses</option>
              {["COMPLETED", "PARTIAL", "RUNNING", "QUEUED", "FAILED"].map((value) => (
                <option key={value} value={value}>{value.charAt(0) + value.slice(1).toLowerCase()}</option>
              ))}
            </Select>
            {websiteParam ? (
              <Button variant="outline" size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            ) : null}
          </div>
        </div>
      </Card>

      <Card className="overflow-hidden">
        {isLoading ? (
          <div className="space-y-2 p-4">{Array.from({ length: 8 }).map((_, index) => <Skeleton key={index} className="h-14" />)}</div>
        ) : isError ? (
          <EmptyState icon={<AlertTriangle className="h-5 w-5" />} title="Could not load scans" description={errorMessage(error)} action={<Button onClick={() => queryClient.invalidateQueries({ queryKey: ["scans"] })}>Retry</Button>} />
        ) : (data?.scans.length ?? 0) === 0 ? (
          <EmptyState
            icon={<History className="h-5 w-5" />}
            title={filterActive ? "No scans match these filters" : "No scans recorded yet"}
            description={filterActive ? "Clear the filters to see the full history." : "Run a scan from an authorized website to create the first audit record."}
            action={filterActive ? <Button variant="outline" onClick={clearFilters}>Clear filters</Button> : <Link href="/websites"><Button variant="outline">Open inventory</Button></Link>}
          />
        ) : (
          <>
            <Table>
              <THead>
                <TR>
                  <TH>Started</TH>
                  <TH>Website</TH>
                  <TH>Status</TH>
                  <TH>Progress</TH>
                  <TH>Health</TH>
                  <TH>Performance</TH>
                  <TH>Findings</TH>
                  <TH>Duration</TH>
                  <TH>Trigger</TH>
                  <TH className="text-right">Details</TH>
                </TR>
              </THead>
              <TBody>
                {data!.scans.map((item) => (
                  <TR key={item.id} className="cursor-pointer" onClick={() => setScanParam(item.id)}>
                    <TD className="whitespace-nowrap text-[11px] text-slate-500 dark:text-slate-400">
                      {relativeTime(item.createdAt)}
                      <p className="text-[9px] text-slate-400">{formatDateTime(item.createdAt)}</p>
                    </TD>
                    <TD>
                      <Link href={`/websites/${item.website.id}`} onClick={(event) => event.stopPropagation()} className="block max-w-[190px] truncate text-xs font-semibold text-slate-800 hover:text-brand-600 dark:text-slate-100 dark:hover:text-brand-400">
                        {item.website.name}
                      </Link>
                      <p className="max-w-[190px] truncate text-[10px] text-slate-400">{item.website.clientName}</p>
                    </TD>
                    <TD><Badge className={statusColor(item.status)} dot>{item.status}</Badge></TD>
                    <TD className="w-28">
                      {item.status === "RUNNING" || item.status === "QUEUED" ? (
                        <div className="w-24">
                          <Progress value={item.progress} />
                          <p className="mt-1 truncate text-[9px] text-slate-400">{item.currentStep ?? `${item.progress}%`}</p>
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400">—</span>
                      )}
                    </TD>
                    <TD><span className={cn("text-xs font-semibold", healthColor(item.healthScore))}>{item.healthScore ?? "—"}</span></TD>
                    <TD><span className="text-xs font-semibold text-slate-600 dark:text-slate-300">{item.performanceScore ?? "—"}</span></TD>
                    <TD>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {item._count.issues} issue(s) · {item._count.checks} checks
                      </span>
                    </TD>
                    <TD className="whitespace-nowrap text-[11px] text-slate-500 dark:text-slate-400">{formatDuration(item.durationMs)}</TD>
                    <TD className="text-[11px] capitalize text-slate-500 dark:text-slate-400">{item.trigger}</TD>
                    <TD>
                      <div className="flex justify-end">
                        <Button size="icon" variant="ghost" title="View scan" onClick={(event) => { event.stopPropagation(); setScanParam(item.id); }}>
                          <ChevronRight className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <Pagination page={data!.page} pages={data!.pages} total={data!.total} onPage={setPage} label="scans" />
          </>
        )}
      </Card>

      <div className="mt-4 flex flex-wrap items-center gap-4 text-[10px] text-slate-400">
        <span className="flex items-center gap-1.5"><Clock className="h-3 w-3" /> The list auto-refreshes while scans run</span>
        <span className="flex items-center gap-1.5"><FileText className="h-3 w-3" /> SKIP and ERROR are preserved as non-passing results</span>
      </div>

      <Modal
        open={Boolean(scanParam)}
        onClose={() => setScanParam(null)}
        title={scan ? `Scan of ${scan.website.name}` : "Scan detail"}
        description={scan ? `${formatDateTime(scan.createdAt)} · ${scan.trigger} · ${scan.status}` : "Loading scan…"}
        size="xl"
        footer={
          scan ? (
            <>
              {scan.screenshotPath ? (
                <a href={`/api/scans/${scan.id}/screenshot`} target="_blank" rel="noreferrer">
                  <Button variant="outline"><Camera className="h-3.5 w-3.5" /> Screenshot</Button>
                </a>
              ) : null}
              <Link href={`/websites/${scan.website.id}`}><Button variant="outline">Open website</Button></Link>
              <Button onClick={() => setScanParam(null)}>Close</Button>
            </>
          ) : null
        }
      >
        {detail.isLoading ? (
          <div className="space-y-2">{Array.from({ length: 6 }).map((_, index) => <Skeleton key={index} className="h-16" />)}</div>
        ) : detail.isError || !scan ? (
          <EmptyState icon={<AlertTriangle className="h-5 w-5" />} title="Could not load scan" description={errorMessage(detail.error)} />
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-4">
              <HealthRing score={scan.healthScore} size={72} />
              <div className="grid flex-1 grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  ["Performance", scan.performanceScore],
                  ["Accessibility", scan.accessibilityScore],
                  ["SEO", scan.seoScore],
                  ["Best practices", scan.bestPracticesScore],
                ].map(([label, value]) => (
                  <div key={String(label)} className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/40">
                    <p className="text-[10px] text-slate-400">{label}</p>
                    <p className="text-lg font-bold text-slate-800 dark:text-slate-100">{value ?? "—"}</p>
                  </div>
                ))}
              </div>
            </div>

            {(scan.status === "RUNNING" || scan.status === "QUEUED") && (
              <div className="rounded-xl border border-brand-200 bg-brand-50/60 p-3 dark:border-brand-900 dark:bg-brand-950/20">
                <div className="flex items-center justify-between text-xs font-medium text-brand-700 dark:text-brand-300">
                  <span>{scan.currentStep ?? "Waiting for worker"}</span>
                  <span>{scan.progress}%</span>
                </div>
                <Progress value={scan.progress} className="mt-2" />
              </div>
            )}

            {scan.error ? (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-[11px] text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
                Scan error: {scan.error}
              </div>
            ) : null}

            <Tabs
              tabs={[
                { value: "checks", label: "Checks", count: scan.checks.length },
                { value: "issues", label: "Issues", count: scan.issues.length },
                { value: "ai", label: "AI brief" },
              ]}
              value={tab}
              onChange={setTab}
            />

            {tab === "checks" ? (
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {scan.checks.length === 0 ? (
                  <p className="px-4 py-6 text-center text-xs text-slate-400">No checks recorded for this scan.</p>
                ) : (
                  scan.checks.map((check) => (
                    <details key={check.id} className="group px-3 py-2.5">
                      <summary className="flex cursor-pointer list-none items-start gap-2">
                        <span className="mt-0.5">{checkIcon(check.status)}</span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">{check.label}</span>
                            <Badge className={statusColor(check.status)}>{check.status}</Badge>
                            {check.severity ? <Badge className={severityColor(check.severity)}>{check.severity}</Badge> : null}
                            <span className="rounded bg-slate-100 px-1 font-mono text-[9px] text-slate-400 dark:bg-slate-800">{check.key}</span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{check.message}</p>
                        </div>
                        <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-300 transition-transform group-open:rotate-90" />
                      </summary>
                      {check.details && typeof check.details === "object" && Object.keys(check.details as object).length > 0 ? (
                        <pre className="mt-2 max-h-44 overflow-auto rounded-lg bg-slate-950 p-2.5 text-[10px] leading-relaxed text-slate-300">{JSON.stringify(check.details, null, 2)}</pre>
                      ) : null}
                    </details>
                  ))
                )}
              </div>
            ) : null}

            {tab === "issues" ? (
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {scan.issues.length === 0 ? (
                  <p className="px-4 py-6 text-center text-xs text-slate-400">This scan produced no issues.</p>
                ) : (
                  scan.issues.map((issue) => (
                    <Link key={issue.id} href={`/issues?issue=${issue.id}`} className="flex items-start gap-2 px-3 py-3 hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                      <Badge className={severityColor(issue.severity)}>{issue.severity}</Badge>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">{issue.title}</p>
                        <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-500 dark:text-slate-400">{issue.description}</p>
                        <p className="mt-1 text-[10px] text-slate-400">{issue.category} · {issue.assignedDeveloper?.name ?? "unassigned"}</p>
                      </div>
                      <Badge className={statusColor(issue.status)}>{issue.status.replace("_", " ")}</Badge>
                    </Link>
                  ))
                )}
              </div>
            ) : null}

            {tab === "ai" ? (
              <div className="rounded-xl border border-brand-200 bg-brand-50/40 p-4 dark:border-brand-900 dark:bg-brand-950/20">
                {scan.summary?.ai?.summary ? (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge className="border-brand-200 bg-white text-brand-700 dark:border-brand-800 dark:bg-brand-950 dark:text-brand-300">
                        {scan.summary.ai.mode === "ai" ? `${scan.summary.ai.provider ?? "LLM"}` : "Rule-based"}
                      </Badge>
                      <span className="text-[10px] text-slate-400">Evidence-bound analysis</span>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">{scan.summary.ai.summary}</p>
                    {scan.summary.ai.topPriorities && scan.summary.ai.topPriorities.length > 0 ? (
                      <ol className="mt-3 space-y-1.5">
                        {scan.summary.ai.topPriorities.map((priority, index) => (
                          <li key={index} className="text-[11px] text-slate-600 dark:text-slate-300">
                            <span className="mr-1 font-semibold text-brand-600 dark:text-brand-400">{index + 1}.</span>
                            <span className="font-medium">{priority.title}</span> — {priority.reason}
                          </li>
                        ))}
                      </ol>
                    ) : null}
                    {scan.summary.ai.error ? (
                      <p className="mt-2 rounded bg-amber-50 px-2 py-1 text-[10px] text-amber-600 dark:bg-amber-950/40 dark:text-amber-400">AI provider note: {scan.summary.ai.error}</p>
                    ) : null}
                  </>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400">No AI analysis was produced for this scan.</p>
                )}
              </div>
            ) : null}
          </div>
        )}
      </Modal>
    </div>
  );
}

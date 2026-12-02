"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Clock,
  ExternalLink,
  History,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  User,
  X,
} from "lucide-react";
import { api, errorMessage } from "@/lib/client-api";
import { useToast } from "@/components/ui/toast";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Pagination,
  Select,
  Skeleton,
  Textarea,
} from "@/components/ui/primitives";
import { Modal } from "@/components/ui/modal";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { useQueryParam } from "@/components/ui/use-query-param";
import { cn, formatDateTime, relativeTime, severityColor, statusColor } from "@/lib/utils";

type Developer = { id: string; name: string; email: string };

type Issue = {
  id: string;
  title: string;
  description: string;
  severity: string;
  status: string;
  reviewStatus?: string;
  confidenceScore?: number;
  occurrenceCount?: number;
  category: string;
  affectedUrl: string | null;
  aiRecommendation: string | null;
  aiRootCause: string | null;
  detectedAt: string;
  lastSeenAt: string;
  fixedAt: string | null;
  resolutionNotes: string | null;
  evidence: unknown;
  website: { id: string; name: string; url: string; clientName: string; technology: string };
  assignedDeveloper: Developer | null;
  _count?: { comments: number };
  scan?: { id: string; createdAt: string; healthScore: number | null; performanceScore: number | null; status: string } | null;
  comments?: { id: string; body: string; createdAt: string; user: { id: string; name: string; role: string } }[];
  events?: { id: string; type: string; message: string; createdAt: string; user: { id: string; name: string } | null }[];
};

type IssueListResponse = {
  issues: Issue[];
  total: number;
  page: number;
  limit: number;
  pages: number;
  facets: {
    severity: { severity: string; count: number }[];
    status: { status: string; count: number }[];
    reviewStatus?: { reviewStatus: string; count: number }[];
    categories: { category: string; count: number }[];
    developers: Developer[];
  };
};

type WebsiteOptions = {
  websites: { id: string; name: string; clientName: string }[];
  total: number;
  page: number;
  pages: number;
};

const STATUSES = ["ALL", "ACTIVE", "OPEN", "IN_PROGRESS", "FIXED", "IGNORED"];
const SEVERITIES = ["ALL", "CRITICAL", "HIGH", "MEDIUM", "LOW"];
const ISSUE_STATUSES = ["OPEN", "IN_PROGRESS", "FIXED", "IGNORED"];
const ISSUE_SEVERITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW"];

async function fetchWebsiteOptions(): Promise<WebsiteOptions["websites"]> {
  const first = await api<WebsiteOptions>("/api/websites?limit=200&page=1&sort=name");
  let all = first.websites;
  for (let page = 2; page <= first.pages; page += 1) {
    const next = await api<WebsiteOptions>(`/api/websites?limit=200&page=${page}&sort=name`);
    all = all.concat(next.websites);
  }
  return all;
}

export default function IssuesPage() {
  const queryClient = useQueryClient();
  const [issueParam, setIssueParam] = useQueryParam("issue");
  const [statusParam, setStatusParam] = useQueryParam("status");
  const [websiteParam, setWebsiteParam] = useQueryParam("websiteId");

  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [severity, setSeverity] = useState("ALL");
  const [category, setCategory] = useState("ALL");
  const [assigned, setAssigned] = useState("ALL");
  const [reviewStatus, setReviewStatus] = useState("ALL");

  const status = statusParam ?? "ACTIVE";

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ["issues", { page, search, status, severity, category, assigned, reviewStatus, websiteId: websiteParam }],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), limit: "20", status });
      if (search) params.set("search", search);
      if (severity !== "ALL") params.set("severity", severity);
      if (category !== "ALL") params.set("category", category);
      if (assigned !== "ALL") params.set("assignedDeveloperId", assigned);
      if (reviewStatus !== "ALL") params.set("reviewStatus", reviewStatus);
      if (websiteParam) params.set("websiteId", websiteParam);
      return api<IssueListResponse>(`/api/issues?${params.toString()}`);
    },
  });

  const websiteOptions = useQuery({ queryKey: ["website-options"], queryFn: fetchWebsiteOptions });

  const issues = data?.issues ?? [];
  const selectedWebsite = websiteOptions.data?.find((website) => website.id === websiteParam);

  const activeCount = useMemo(
    () => data?.facets.status.filter((item) => item.status === "OPEN" || item.status === "IN_PROGRESS").reduce((sum, item) => sum + item.count, 0) ?? 0,
    [data?.facets.status]
  );

  function clearFilters() {
    setSearchInput("");
    setSearch("");
    setStatusParam(null);
    setSeverity("ALL");
    setCategory("ALL");
    setAssigned("ALL");
    setReviewStatus("ALL");
    setWebsiteParam(null);
  }

  const hasFilters = Boolean(search || severity !== "ALL" || category !== "ALL" || assigned !== "ALL" || reviewStatus !== "ALL" || websiteParam || status !== "ACTIVE");

  return (
    <div>
      <PageHeader
        eyebrow="Maintenance queue"
        title="Issue management"
        description="Verified findings across the portfolio. Assign work, discuss fixes and rescan to confirm resolution. Nexelt Website Manager Agent never edits client websites."
        actions={
          <>
            <Badge className="border-brand-200 bg-brand-50 text-brand-700 dark:border-brand-800 dark:bg-brand-950 dark:text-brand-300">
              {activeCount} active
            </Badge>
            <Button variant="outline" onClick={() => queryClient.invalidateQueries({ queryKey: ["issues"] })}>
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </Button>
          </>
        }
      />

      <Card className="mb-4">
        <div className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <Input value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Search issues, affected URLs, clients…" className="pl-9" />
            {searchInput ? (
              <button onClick={() => setSearchInput("")} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-600" aria-label="Clear search">
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:flex">
            <Select value={status} onChange={(event) => { setStatusParam(event.target.value === "ACTIVE" ? null : event.target.value); setPage(1); }} className="lg:w-32">
              {STATUSES.map((value) => <option key={value} value={value}>{value === "ALL" ? "All statuses" : value.replace("_", " ")}</option>)}
            </Select>
            <Select value={severity} onChange={(event) => { setSeverity(event.target.value); setPage(1); }} className="lg:w-32">
              {SEVERITIES.map((value) => <option key={value} value={value}>{value === "ALL" ? "All severities" : value}</option>)}
            </Select>
            <Select value={category} onChange={(event) => { setCategory(event.target.value); setPage(1); }} className="lg:w-36">
              <option value="ALL">All categories</option>
              {data?.facets.categories.map((item) => <option key={item.category} value={item.category}>{item.category} ({item.count})</option>)}
            </Select>
            <Select value={assigned} onChange={(event) => { setAssigned(event.target.value); setPage(1); }} className="lg:w-36">
              <option value="ALL">Anyone</option>
              <option value="unassigned">Unassigned</option>
              {data?.facets.developers.map((developer) => <option key={developer.id} value={developer.id}>{developer.name}</option>)}
            </Select>
            <Select value={reviewStatus} onChange={(event) => { setReviewStatus(event.target.value); setPage(1); }} className="lg:w-36">
              <option value="ALL">All reviews</option>
              <option value="CONFIRMED">Confirmed</option>
              <option value="NEEDS_REVIEW">Needs review</option>
              <option value="DISMISSED">Dismissed</option>
            </Select>
            <Select value={websiteParam ?? ""} onChange={(event) => { setWebsiteParam(event.target.value || null); setPage(1); }} className="lg:w-44">
              <option value="">All websites</option>
              {(websiteOptions.data ?? []).map((website) => <option key={website.id} value={website.id}>{website.name}</option>)}
            </Select>
          </div>
        </div>
        {websiteParam ? (
          <div className="flex items-center gap-2 border-t border-slate-200 px-4 py-2 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
            <span>Filtered to</span>
            <Link href={`/websites/${websiteParam}`} className="font-medium text-brand-600 hover:underline dark:text-brand-400">{selectedWebsite?.name ?? "selected website"}</Link>
            <button onClick={() => setWebsiteParam(null)} className="ml-1 rounded p-0.5 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Clear website filter"><X className="h-3 w-3" /></button>
          </div>
        ) : null}
      </Card>

      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
        {[
          ...SEVERITIES.slice(1).map((value) => ({
            label: value,
            count: data?.facets.severity.find((item) => item.severity === value)?.count ?? 0,
            active: severity === value,
            onClick: () => { setSeverity(severity === value ? "ALL" : value); setPage(1); },
            className: severityColor(value),
          })),
          ...["OPEN", "IN_PROGRESS", "FIXED", "IGNORED"].map((value) => ({
            label: value.replace("_", " "),
            count: data?.facets.status.find((item) => item.status === value)?.count ?? 0,
            active: status === value,
            onClick: () => { setStatusParam(value === "ACTIVE" ? null : value); setPage(1); },
            className: statusColor(value),
          })),
        ].map((chip) => (
          <button
            key={chip.label}
            onClick={chip.onClick}
            className={cn(
              "rounded-xl border px-3 py-2 text-left transition-all hover:-translate-y-0.5 hover:shadow-sm",
              chip.active ? "border-brand-300 bg-brand-50/70 dark:border-brand-700 dark:bg-brand-950/30" : "border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/60"
            )}
          >
            <p className="text-[10px] font-medium uppercase tracking-wide text-slate-400">{chip.label}</p>
            <div className="mt-1 flex items-center justify-between">
              <span className="text-lg font-bold text-slate-800 dark:text-slate-100">{chip.count}</span>
              <span className={cn("rounded-full border px-1.5 py-0.5 text-[8px] font-semibold", chip.className)}>{chip.label.slice(0, 4)}</span>
            </div>
          </button>
        ))}
      </div>

      <Card className="overflow-hidden">
        {isLoading ? (
          <div className="space-y-2 p-4">{Array.from({ length: 8 }).map((_, index) => <Skeleton key={index} className="h-14" />)}</div>
        ) : isError ? (
          <EmptyState icon={<AlertTriangle className="h-5 w-5" />} title="Could not load issues" description={errorMessage(error)} action={<Button onClick={() => queryClient.invalidateQueries({ queryKey: ["issues"] })}>Retry</Button>} />
        ) : issues.length === 0 ? (
          <EmptyState
            icon={<CheckCircle2 className="h-5 w-5" />}
            title={hasFilters ? "No issues match these filters" : "No issues found"}
            description={hasFilters ? "Try clearing filters or broadening the status." : "Completed scans with actionable findings will create issues here."}
            action={hasFilters ? <Button variant="outline" onClick={clearFilters}>Clear filters</Button> : <Link href="/websites"><Button variant="outline">Open inventory</Button></Link>}
          />
        ) : (
          <>
            <Table>
              <THead>
                <TR>
                  <TH>Issue</TH>
                  <TH>Website</TH>
                  <TH>Category</TH>
                  <TH>Severity</TH>
                  <TH>Status</TH>
                  <TH>Review</TH>
                  <TH>Assignee</TH>
                  <TH>Last seen</TH>
                  <TH className="text-right">Actions</TH>
                </TR>
              </THead>
              <TBody>
                {issues.map((issue) => (
                  <TR key={issue.id} onClick={() => setIssueParam(issue.id)}>
                    <TD>
                      <div className="min-w-[280px] max-w-md">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate text-[13px] font-semibold text-slate-800 dark:text-slate-100">{issue.title}</p>
                          {issue._count && issue._count.comments > 0 ? (
                            <span className="flex items-center gap-0.5 text-[10px] text-slate-400"><MessageSquare className="h-2.5 w-2.5" />{issue._count.comments}</span>
                          ) : null}
                        </div>
                        <p className="mt-0.5 line-clamp-1 text-[11px] text-slate-500 dark:text-slate-400">{issue.description}</p>
                      </div>
                    </TD>
                    <TD>
                      <Link href={`/websites/${issue.website.id}`} onClick={(event) => event.stopPropagation()} className="block max-w-[180px] truncate text-xs font-medium text-slate-700 hover:text-brand-600 dark:text-slate-200 dark:hover:text-brand-400">
                        {issue.website.name}
                      </Link>
                      <p className="max-w-[180px] truncate text-[10px] text-slate-400">{issue.website.clientName}</p>
                    </TD>
                    <TD className="whitespace-nowrap text-[11px] text-slate-500 dark:text-slate-400">{issue.category}</TD>
                    <TD><Badge className={severityColor(issue.severity)}>{issue.severity}</Badge></TD>
                    <TD><Badge className={statusColor(issue.status)} dot>{issue.status.replace("_", " ")}</Badge></TD>
                    <TD className="whitespace-nowrap text-[11px]">
                      {issue.reviewStatus && issue.reviewStatus !== "CONFIRMED" ? (
                        <Badge className="border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300">{issue.reviewStatus.replace("_", " ")}{issue.confidenceScore !== undefined ? ` ${issue.confidenceScore}%` : ""}</Badge>
                      ) : (
                        <span className="text-slate-400">{issue.confidenceScore !== undefined ? `${issue.confidenceScore}%` : "—"}</span>
                      )}
                    </TD>
                    <TD className="whitespace-nowrap text-[11px] text-slate-500 dark:text-slate-400">{issue.assignedDeveloper?.name ?? <span className="text-slate-400">Unassigned</span>}</TD>
                    <TD className="whitespace-nowrap text-[11px] text-slate-500 dark:text-slate-400">{relativeTime(issue.lastSeenAt)}</TD>
                    <TD>
                      <div className="flex justify-end gap-1">
                        <Button size="icon" variant="ghost" title="Open issue" onClick={(event) => { event.stopPropagation(); setIssueParam(issue.id); }}><ChevronRight className="h-3.5 w-3.5" /></Button>
                      </div>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <Pagination page={data!.page} pages={data!.pages} total={data!.total} onPage={setPage} label="issues" />
          </>
        )}
      </Card>

      <div className="mt-4 flex flex-wrap items-center gap-4 text-[10px] text-slate-400">
        <span className="flex items-center gap-1.5"><Clock className="h-3 w-3" /> Last seen is updated by scans</span>
        <span className="flex items-center gap-1.5"><User className="h-3 w-3" /> Assign work to a developer</span>
        <span className="flex items-center gap-1.5"><RefreshCw className="h-3 w-3" /> Rescan to verify the fix</span>
      </div>

      <IssueDetail
        issueId={issueParam}
        onClose={() => setIssueParam(null)}
        onChanged={() => {
          queryClient.invalidateQueries({ queryKey: ["issues"] });
          queryClient.invalidateQueries({ queryKey: ["dashboard"] });
        }}
      />
    </div>
  );
}

function IssueDetail({ issueId, onClose, onChanged }: { issueId: string | null; onClose: () => void; onChanged: () => void }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [draft, setDraft] = useState({ status: "OPEN", severity: "MEDIUM", reviewStatus: "CONFIRMED", assignedDeveloperId: "", resolutionNotes: "" });
  const [comment, setComment] = useState("");

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ["issue", issueId],
    queryFn: () => api<{ issue: Issue }>(`/api/issues/${issueId}`),
    enabled: Boolean(issueId),
  });

  const issue = data?.issue;

  useEffect(() => {
    if (!issue) return;
    setDraft({
      status: issue.status,
      severity: issue.severity,
      reviewStatus: issue.reviewStatus ?? "CONFIRMED",
      assignedDeveloperId: issue.assignedDeveloper?.id ?? "",
      resolutionNotes: issue.resolutionNotes ?? "",
    });
  }, [issue]);

  const save = useMutation({
    mutationFn: () =>
      api(`/api/issues/${issueId}`, {
        method: "PATCH",
        body: JSON.stringify({
          status: draft.status,
          severity: draft.severity,
          reviewStatus: draft.reviewStatus,
          assignedDeveloperId: draft.assignedDeveloperId || null,
          resolutionNotes: draft.resolutionNotes.trim() || null,
        }),
      }),
    onSuccess: () => {
      toast("success", "Issue updated", "Status, severity and assignment were saved.");
      queryClient.invalidateQueries({ queryKey: ["issue", issueId] });
      onChanged();
    },
    onError: (err) => toast("error", "Could not update issue", errorMessage(err)),
  });

  const addComment = useMutation({
    mutationFn: () => api(`/api/issues/${issueId}/comments`, { method: "POST", body: JSON.stringify({ body: comment.trim() }) }),
    onSuccess: () => {
      setComment("");
      queryClient.invalidateQueries({ queryKey: ["issue", issueId] });
      onChanged();
    },
    onError: (err) => toast("error", "Could not add comment", errorMessage(err)),
  });

  const rescan = useMutation({
    mutationFn: () => api<{ queued: boolean; reason?: string }>(`/api/issues/${issueId}/rescan`, { method: "POST" }),
    onSuccess: (result) => {
      toast(result.queued ? "success" : "info", result.queued ? "Rescan queued" : "Rescan not queued", result.reason ?? "The worker will verify the finding.");
      queryClient.invalidateQueries({ queryKey: ["issue", issueId] });
      onChanged();
    },
    onError: (err) => toast("error", "Could not queue rescan", errorMessage(err)),
  });

  const developers = useQuery({
    queryKey: ["issue-developers"],
    queryFn: () => api<{ facets: { developers: Developer[] } }>("/api/issues?limit=1"),
    select: (response) => response.facets.developers,
    enabled: Boolean(issueId),
  });

  return (
    <Modal
      open={Boolean(issueId)}
      onClose={onClose}
      title={issue ? issue.title : "Issue detail"}
      description={issue ? `${issue.website.name} · ${issue.website.clientName} · ${issue.category}` : "Loading issue…"}
      size="xl"
      footer={
        issue ? (
          <>
            <Button variant="outline" onClick={() => rescan.mutate()} loading={rescan.isPending}>
              <RefreshCw className="h-3.5 w-3.5" /> Rescan website
            </Button>
            <Button onClick={() => save.mutate()} loading={save.isPending}>Save changes</Button>
          </>
        ) : null
      }
    >
      {isLoading ? (
        <div className="space-y-2">{Array.from({ length: 5 }).map((_, index) => <Skeleton key={index} className="h-16" />)}</div>
      ) : isError || !issue ? (
        <EmptyState icon={<AlertTriangle className="h-5 w-5" />} title="Could not load issue" description={errorMessage(error)} />
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge className={severityColor(issue.severity)}>{issue.severity}</Badge>
            <Badge className={statusColor(issue.status)} dot>{issue.status.replace("_", " ")}</Badge>
            {issue.reviewStatus && issue.reviewStatus !== "CONFIRMED" ? <Badge className="border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300">{issue.reviewStatus.replace("_", " ")}{issue.confidenceScore !== undefined ? ` ${issue.confidenceScore}%` : ""}</Badge> : issue.confidenceScore !== undefined ? <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">Confidence {issue.confidenceScore}%</span> : null}
            {issue.occurrenceCount && issue.occurrenceCount > 1 ? <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">Seen {issue.occurrenceCount}x</span> : null}
            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">{issue.category}</span>
            <span className="text-[10px] text-slate-400">Detected {formatDateTime(issue.detectedAt)}</span>
            <span className="text-[10px] text-slate-400">· Last seen {relativeTime(issue.lastSeenAt)}</span>
            {issue.fixedAt ? <span className="text-[10px] text-emerald-500">· Fixed {formatDateTime(issue.fixedAt)}</span> : null}
            <Link href={`/websites/${issue.website.id}`} className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-400">
              Open website <ChevronRight className="h-3 w-3" />
            </Link>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <div className="space-y-3 lg:col-span-2">
              <div>
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">What was detected</p>
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">{issue.description}</p>
              </div>
              {issue.affectedUrl ? (
                <div>
                  <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Affected URL</p>
                  <a href={issue.affectedUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 break-all text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-400">
                    {issue.affectedUrl} <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                  </a>
                </div>
              ) : null}
              {issue.aiRecommendation || issue.aiRootCause ? (
                <div className="rounded-xl border border-brand-200 bg-brand-50/50 p-3 dark:border-brand-900 dark:bg-brand-950/20">
                  <p className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-brand-700 dark:text-brand-300">
                    <Sparkles className="h-3 w-3" /> Recommendation
                  </p>
                  {issue.aiRootCause ? <p className="text-[11px] text-slate-600 dark:text-slate-300"><span className="font-medium">Likely cause:</span> {issue.aiRootCause}</p> : null}
                  {issue.aiRecommendation ? <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">{issue.aiRecommendation}</p> : null}
                  <p className="mt-2 text-[9px] text-slate-400">Evidence-bound guidance. No fix has been applied automatically.</p>
                </div>
              ) : null}
              {issue.evidence && typeof issue.evidence === "object" && Object.keys(issue.evidence as object).length > 0 ? (
                <details className="rounded-lg border border-slate-200 dark:border-slate-800">
                  <summary className="cursor-pointer px-3 py-2 text-[11px] font-medium text-slate-600 dark:text-slate-300">Scan evidence</summary>
                  <pre className="max-h-56 overflow-auto border-t border-slate-200 bg-slate-950 p-3 text-[10px] leading-relaxed text-slate-300 dark:border-slate-800">{JSON.stringify(issue.evidence, null, 2)}</pre>
                </details>
              ) : null}
              {issue.scan ? (
                <Link href={`/scans?scan=${issue.scan.id}`} className="inline-flex items-center gap-1 text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-400">
                  View source scan ({formatDateTime(issue.scan.createdAt)}) <ChevronRight className="h-3 w-3" />
                </Link>
              ) : null}
            </div>

            <div className="space-y-3 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Workflow</p>
              <Field label="Status">
                <Select value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value })}>
                  {ISSUE_STATUSES.map((value) => <option key={value} value={value}>{value.replace("_", " ")}</option>)}
                </Select>
              </Field>
              <Field label="Severity">
                <Select value={draft.severity} onChange={(event) => setDraft({ ...draft, severity: event.target.value })}>
                  {ISSUE_SEVERITIES.map((value) => <option key={value} value={value}>{value}</option>)}
                </Select>
              </Field>
              <Field label="Review">
                <Select value={draft.reviewStatus} onChange={(event) => setDraft({ ...draft, reviewStatus: event.target.value })}>
                  <option value="CONFIRMED">Confirmed</option>
                  <option value="NEEDS_REVIEW">Needs review</option>
                  <option value="DISMISSED">Dismissed</option>
                </Select>
              </Field>
              <Field label="Assigned developer">
                <Select value={draft.assignedDeveloperId} onChange={(event) => setDraft({ ...draft, assignedDeveloperId: event.target.value })}>
                  <option value="">Unassigned</option>
                  {(developers.data ?? []).map((developer) => <option key={developer.id} value={developer.id}>{developer.name}</option>)}
                </Select>
              </Field>
              <Field label="Resolution notes" hint="Document the fix for the audit trail and reports.">
                <Textarea value={draft.resolutionNotes} onChange={(event) => setDraft({ ...draft, resolutionNotes: event.target.value })} placeholder="What changed, where and how it was verified…" />
              </Field>
            </div>
          </div>

          <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
            <p className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
              <MessageSquare className="h-3 w-3" /> Discussion ({issue.comments?.length ?? 0})
            </p>
            <div className="space-y-2">
              {(issue.comments ?? []).length === 0 ? (
                <p className="text-[11px] text-slate-400">No comments yet. Document decisions and client communication here.</p>
              ) : (
                issue.comments?.map((item) => (
                  <div key={item.id} className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/40">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">{item.user.name}</p>
                      <span className="text-[9px] text-slate-400">{formatDateTime(item.createdAt)}</span>
                    </div>
                    <p className="mt-0.5 whitespace-pre-wrap text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">{item.body}</p>
                  </div>
                ))
              )}
            </div>
            <div className="mt-2 flex items-end gap-2">
              <Textarea value={comment} onChange={(event) => setComment(event.target.value)} placeholder="Add a comment…" className="min-h-[60px]" />
              <Button onClick={() => addComment.mutate()} loading={addComment.isPending} disabled={!comment.trim()}>
                <Send className="h-3.5 w-3.5" /> Send
              </Button>
            </div>
          </div>

          {(issue.events ?? []).length > 0 ? (
            <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
              <p className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                <History className="h-3 w-3" /> Activity history
              </p>
              <div className="space-y-1.5">
                {issue.events?.map((event) => (
                  <div key={event.id} className="flex items-start gap-2 text-[10px] text-slate-500 dark:text-slate-400">
                    <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-400" />
                    <span className="min-w-0 flex-1">{event.message} <span className="text-slate-400">· {event.user?.name ?? "Scanner"} · {formatDateTime(event.createdAt)}</span></span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  );
}

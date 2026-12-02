"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CalendarDays,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  Plus,
  Search,
  Sparkles,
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
  Select,
  Skeleton,
} from "@/components/ui/primitives";
import { Modal } from "@/components/ui/modal";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn, formatDate, formatDateTime, relativeTime } from "@/lib/utils";

type Report = {
  id: string;
  type: string;
  format: string;
  title: string;
  websiteId: string | null;
  clientName: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  fileSize: number | null;
  createdAt: string;
  website: { id: string; name: string } | null;
  createdBy: { id: string; name: string } | null;
};

type WebsiteOption = { id: string; name: string; clientName: string };

type WebsiteOptions = { websites: WebsiteOption[]; total: number; page: number; pages: number };

const REPORT_TYPES = [
  { value: "PORTFOLIO", label: "Portfolio report", description: "Every monitored website with health, issues and performance." },
  { value: "CLIENT", label: "Client report", description: "One client's websites, SLA-relevant issues and recommended work." },
  { value: "WEBSITE", label: "Website report", description: "Deep-dive on a single site with checks and issue detail." },
  { value: "DAILY", label: "Daily summary", description: "Last 24 hours of scans, fixes and critical findings." },
  { value: "WEEKLY", label: "Weekly summary", description: "Seven-day rollup for stakeholder updates." },
];

function formatBytes(bytes: number | null): string {
  if (!bytes) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function fetchWebsiteOptions(): Promise<WebsiteOption[]> {
  const first = await api<WebsiteOptions>("/api/websites?limit=200&page=1&sort=name");
  let all = first.websites;
  for (let page = 2; page <= first.pages; page += 1) {
    const next = await api<WebsiteOptions>(`/api/websites?limit=200&page=${page}&sort=name`);
    all = all.concat(next.websites);
  }
  return all;
}

export default function ReportsPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [type, setType] = useState("PORTFOLIO");
  const [format, setFormat] = useState("PDF");
  const [websiteId, setWebsiteId] = useState("");
  const [clientName, setClientName] = useState("");
  const [periodStart, setPeriodStart] = useState("");
  const [periodEnd, setPeriodEnd] = useState("");

  const reports = useQuery({
    queryKey: ["reports"],
    queryFn: () => api<{ reports: Report[] }>("/api/reports"),
  });

  const websites = useQuery({ queryKey: ["website-options"], queryFn: fetchWebsiteOptions });

  const clients = useMemo(() => {
    const set = new Set((websites.data ?? []).map((website) => website.clientName));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [websites.data]);

  const generate = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = { type, format };
      if (type === "WEBSITE") body.websiteId = websiteId;
      if (type === "CLIENT") body.clientName = clientName;
      if (periodStart) body.periodStart = new Date(`${periodStart}T00:00:00`).toISOString();
      if (periodEnd) body.periodEnd = new Date(`${periodEnd}T23:59:59`).toISOString();
      return api<{ report: Report }>("/api/reports", { method: "POST", body: JSON.stringify(body) });
    },
    onSuccess: (result) => {
      toast("success", "Report generated", `${result.report.title} is ready to download.`);
      queryClient.invalidateQueries({ queryKey: ["reports"] });
      setOpen(false);
    },
    onError: (err) => toast("error", "Could not generate report", errorMessage(err)),
  });

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (reports.data?.reports ?? []).filter((report) => {
      if (typeFilter !== "ALL" && report.type !== typeFilter) return false;
      if (!term) return true;
      return [report.title, report.clientName ?? "", report.website?.name ?? ""].join(" ").toLowerCase().includes(term);
    });
  }, [reports.data, search, typeFilter]);

  function openWizard() {
    setType("PORTFOLIO");
    setFormat("PDF");
    setWebsiteId("");
    setClientName(clients[0] ?? "");
    setPeriodStart("");
    setPeriodEnd("");
    setOpen(true);
  }

  const typeDescription = REPORT_TYPES.find((item) => item.value === type)?.description ?? "";

  return (
    <div>
      <PageHeader
        eyebrow="Deliverables"
        title="Reports"
        description="Generate branded PDF or CSV reports for clients, single websites, the full portfolio or a period summary."
        actions={
          <Button onClick={openWizard}>
            <Plus className="h-3.5 w-3.5" /> New report
          </Button>
        }
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        {[
          { label: "Reports generated", value: reports.data?.reports.length ?? 0, icon: <FileText className="h-4 w-4" /> },
          { label: "PDF documents", value: reports.data?.reports.filter((r) => r.format === "PDF").length ?? 0, icon: <FileText className="h-4 w-4" /> },
          { label: "CSV exports", value: reports.data?.reports.filter((r) => r.format === "CSV").length ?? 0, icon: <FileSpreadsheet className="h-4 w-4" /> },
        ].map((metric) => (
          <Card key={metric.label} className="flex items-center gap-3 p-4">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-950/40 dark:text-brand-400">{metric.icon}</span>
            <div>
              <p className="text-lg font-bold text-slate-800 dark:text-slate-100">{metric.value}</p>
              <p className="text-[10px] uppercase tracking-wide text-slate-400">{metric.label}</p>
            </div>
          </Card>
        ))}
      </div>

      <Card className="mb-4 p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search reports by title, client or website…" className="pl-9" />
          </div>
          <Select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)} className="sm:w-44">
            <option value="ALL">All report types</option>
            {REPORT_TYPES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </Select>
        </div>
      </Card>

      <Card className="overflow-hidden">
        {reports.isLoading ? (
          <div className="space-y-2 p-4">{Array.from({ length: 6 }).map((_, index) => <Skeleton key={index} className="h-14" />)}</div>
        ) : reports.isError ? (
          <EmptyState icon={<AlertTriangle className="h-5 w-5" />} title="Could not load reports" description={errorMessage(reports.error)} action={<Button onClick={() => reports.refetch()}>Retry</Button>} />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<FileText className="h-5 w-5" />}
            title={reports.data?.reports.length ? "No reports match this filter" : "No reports yet"}
            description="Reports are stored with the data snapshot used to build them, so past deliverables stay reproducible."
            action={<Button onClick={openWizard}>Generate the first report</Button>}
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Report</TH>
                <TH>Type</TH>
                <TH>Scope</TH>
                <TH>Period</TH>
                <TH>Format</TH>
                <TH>Size</TH>
                <TH>Generated</TH>
                <TH className="text-right">Download</TH>
              </TR>
            </THead>
            <TBody>
              {filtered.map((report) => (
                <TR key={report.id}>
                  <TD>
                    <div className="min-w-[220px] max-w-sm">
                      <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">{report.title}</p>
                      <p className="text-[10px] text-slate-400">by {report.createdBy?.name ?? "System"}</p>
                    </div>
                  </TD>
                  <TD><Badge className="border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">{report.type}</Badge></TD>
                  <TD className="text-[11px] text-slate-500 dark:text-slate-400">
                    {report.website?.name ?? report.clientName ?? "All websites"}
                  </TD>
                  <TD className="whitespace-nowrap text-[11px] text-slate-500 dark:text-slate-400">
                    {report.periodStart ? `${formatDate(report.periodStart)} – ${formatDate(report.periodEnd)}` : "Current snapshot"}
                  </TD>
                  <TD>
                    <Badge className={report.format === "PDF" ? "border-red-200 bg-red-50 text-red-600 dark:border-red-900 dark:bg-red-950/30 dark:text-red-400" : "border-emerald-200 bg-emerald-50 text-emerald-600 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-400"}>
                      {report.format}
                    </Badge>
                  </TD>
                  <TD className="text-[11px] text-slate-500 dark:text-slate-400">{formatBytes(report.fileSize)}</TD>
                  <TD className="whitespace-nowrap text-[11px] text-slate-500 dark:text-slate-400">
                    {relativeTime(report.createdAt)}
                    <p className="text-[9px] text-slate-400">{formatDateTime(report.createdAt)}</p>
                  </TD>
                  <TD>
                    <div className="flex justify-end">
                      <a href={`/api/reports/${report.id}/download`}>
                        <Button size="sm" variant="outline"><Download className="h-3 w-3" /> Download</Button>
                      </a>
                    </div>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>

      <div className="mt-4 flex flex-wrap items-center gap-4 text-[10px] text-slate-400">
        <span className="flex items-center gap-1.5"><Sparkles className="h-3 w-3" /> Reports include verified scan data only</span>
        <span className="flex items-center gap-1.5"><CalendarDays className="h-3 w-3" /> Period reports use scan timestamps</span>
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Generate a report"
        description="Choose the scope and format. The report is built from stored scan and issue data."
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              onClick={() => generate.mutate()}
              loading={generate.isPending}
              disabled={(type === "WEBSITE" && !websiteId) || (type === "CLIENT" && !clientName)}
            >
              {generate.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />} Generate {format}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <p className="field-label">Report type</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {REPORT_TYPES.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setType(item.value)}
                  className={cn(
                    "rounded-xl border p-3 text-left transition-colors",
                    type === item.value
                      ? "border-brand-300 bg-brand-50/70 dark:border-brand-700 dark:bg-brand-950/30"
                      : "border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/40"
                  )}
                >
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">{item.label}</p>
                  <p className="mt-0.5 text-[10px] leading-relaxed text-slate-500 dark:text-slate-400">{item.description}</p>
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-[10px] text-slate-400">{typeDescription}</p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Format" htmlFor="report-format">
              <Select id="report-format" value={format} onChange={(event) => setFormat(event.target.value)}>
                <option value="PDF">PDF (branded document)</option>
                <option value="CSV">CSV (spreadsheet)</option>
              </Select>
            </Field>

            {type === "WEBSITE" ? (
              <Field label="Website" htmlFor="report-website">
                <Select id="report-website" value={websiteId} onChange={(event) => setWebsiteId(event.target.value)}>
                  <option value="">Select a website…</option>
                  {(websites.data ?? []).map((website) => <option key={website.id} value={website.id}>{website.name} · {website.clientName}</option>)}
                </Select>
              </Field>
            ) : type === "CLIENT" ? (
              <Field label="Client" htmlFor="report-client">
                <Select id="report-client" value={clientName} onChange={(event) => setClientName(event.target.value)}>
                  <option value="">Select a client…</option>
                  {clients.map((client) => <option key={client} value={client}>{client}</option>)}
                </Select>
              </Field>
            ) : (
              <Field label="Period" hint="Leave empty for the default period for this report type.">
                <div className="text-[11px] text-slate-400">{type === "DAILY" ? "Last 24 hours" : type === "WEEKLY" ? "Last 7 days" : "Month to date"}</div>
              </Field>
            )}

            <Field label="Period start" htmlFor="report-start" hint="Optional">
              <Input id="report-start" type="date" value={periodStart} onChange={(event) => setPeriodStart(event.target.value)} />
            </Field>
            <Field label="Period end" htmlFor="report-end" hint="Optional">
              <Input id="report-end" type="date" value={periodEnd} onChange={(event) => setPeriodEnd(event.target.value)} />
            </Field>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-[11px] leading-relaxed text-slate-500 dark:border-slate-800 dark:bg-slate-800/30 dark:text-slate-400">
            The generated file is stored under the server&apos;s report storage with a snapshot of the underlying data. Download links require an authenticated session.
          </div>
        </div>
      </Modal>
    </div>
  );
}

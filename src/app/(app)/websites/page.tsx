"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Globe2,
  Lock,
  Pencil,
  Plus,
  Radar,
  RefreshCw,
  Search,
  ShieldCheck,
  ShieldOff,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { api, errorMessage } from "@/lib/client-api";
import { useToast } from "@/components/ui/toast";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  Field,
  HealthRing,
  Input,
  PageHeader,
  Pagination,
  Select,
  Skeleton,
  Textarea,
} from "@/components/ui/primitives";
import { ConfirmDialog, Modal } from "@/components/ui/modal";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { useQueryParam } from "@/components/ui/use-query-param";
import { cn, relativeTime, statusColor, technologyLabel } from "@/lib/utils";

type Developer = { id: string; name: string; email: string; role?: string };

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
  hasIntegrationSecret?: boolean;
  createdAt: string;
  updatedAt: string;
  assignedDeveloper: Developer | null;
  _count: { issues: number; scans: number };
};

type WebsiteListResponse = {
  websites: Website[];
  total: number;
  page: number;
  limit: number;
  pages: number;
  facets: {
    clients: { name: string; count: number }[];
    technologies: { name: string; count: number }[];
    developers: Developer[];
    canManage: boolean;
    isAdmin: boolean;
  };
};

type ImportResult = {
  created: number;
  updated: number;
  skipped: number;
  errors: { row: number; message: string }[];
  totalRows: number;
  authorized: boolean;
};

const TECHNOLOGIES = ["WORDPRESS", "ELEMENTOR", "WOOCOMMERCE", "LARAVEL", "CORE_PHP", "STATIC", "OTHER"];
const FREQUENCIES = ["DAILY", "WEEKLY", "MONTHLY", "MANUAL"];
const STATUSES = ["HEALTHY", "WARNING", "CRITICAL", "DOWN", "UNKNOWN"];

type FormState = {
  name: string;
  url: string;
  clientName: string;
  technology: string;
  hostingProvider: string;
  serverType: string;
  frequency: string;
  assignedDeveloperId: string;
  notes: string;
  tags: string;
  authorized: boolean;
  monitoringEnabled: boolean;
};

function emptyForm(): FormState {
  return {
    name: "",
    url: "",
    clientName: "",
    technology: "OTHER",
    hostingProvider: "",
    serverType: "",
    frequency: "WEEKLY",
    assignedDeveloperId: "",
    notes: "",
    tags: "",
    authorized: false,
    monitoringEnabled: true,
  };
}

function formFromWebsite(website: Website): FormState {
  return {
    name: website.name,
    url: website.url,
    clientName: website.clientName,
    technology: website.technology,
    hostingProvider: website.hostingProvider ?? "",
    serverType: website.serverType ?? "",
    frequency: website.frequency,
    assignedDeveloperId: website.assignedDeveloperId ?? "",
    notes: website.notes ?? "",
    tags: Array.isArray(website.tags) ? (website.tags as string[]).join(", ") : "",
    authorized: website.authorized,
    monitoringEnabled: website.monitoringEnabled,
  };
}

export default function WebsitesPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [statusParam, setStatusParam] = useQueryParam("status");
  const [importParam, setImportParam] = useQueryParam("import");

  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [technology, setTechnology] = useState("ALL");
  const [client, setClient] = useState("ALL");
  const [sort, setSort] = useState("name");
  const [authorized, setAuthorized] = useState("ALL");
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Website | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm());
  const [deleteTarget, setDeleteTarget] = useState<Website | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importAuthorize, setImportAuthorize] = useState(false);
  const [importUpdate, setImportUpdate] = useState(false);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const status = statusParam && statusParam !== "ALL" ? statusParam : "ALL";

  const queryKey = useMemo(
    () => ["websites", { page, search, status, technology, client, sort, authorized }],
    [page, search, status, technology, client, sort, authorized]
  );

  const { data, isLoading, isError, error, isFetching } = useQuery({
    queryKey,
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), limit: "25", sort });
      if (search) params.set("search", search);
      if (status !== "ALL") params.set("status", status);
      if (technology !== "ALL") params.set("technology", technology);
      if (client !== "ALL") params.set("client", client);
      if (authorized !== "ALL") params.set("authorized", authorized === "true" ? "true" : "false");
      return api<WebsiteListResponse>(`/api/websites?${params.toString()}`);
    },
  });

  const canManage = data?.facets.canManage ?? false;
  const isAdmin = data?.facets.isAdmin ?? false;
  const websites = data?.websites ?? [];

  function invalidate() {
    queryClient.invalidateQueries({ queryKey: ["websites"] });
    queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  }

  const saveWebsite = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      editing
        ? api(`/api/websites/${editing.id}`, { method: "PATCH", body: JSON.stringify(payload) })
        : api("/api/websites", { method: "POST", body: JSON.stringify(payload) }),
    onSuccess: () => {
      toast("success", editing ? "Website updated" : "Website added", editing ? "The inventory record was saved." : "An administrator must authorize it before scanning.");
      setFormOpen(false);
      setEditing(null);
      invalidate();
    },
    onError: (err) => toast("error", "Could not save website", errorMessage(err)),
  });

  const scanOne = useMutation({
    mutationFn: (id: string) => api<{ queued: boolean; reason?: string }>(`/api/websites/${id}/scan`, { method: "POST" }),
    onSuccess: (result) => {
      toast(
        result.queued ? "success" : "info",
        result.queued ? "Scan queued" : "Scan not queued",
        result.reason ?? "The worker will process it shortly."
      );
      invalidate();
    },
    onError: (err) => toast("error", "Could not queue scan", errorMessage(err)),
  });

  const bulkScan = useMutation({
    mutationFn: (websiteIds: string[]) =>
      api<{ queued: number; skipped: { name: string; reason: string }[] }>("/api/websites/bulk-scan", {
        method: "POST",
        body: JSON.stringify({ websiteIds }),
      }),
    onSuccess: (result) => {
      setBulkOpen(false);
      setSelected(new Set());
      toast(
        "success",
        `${result.queued} scan(s) queued`,
        result.skipped.length ? `${result.skipped.length} skipped because a scan is already running.` : "Scans run read-only with controlled concurrency."
      );
      invalidate();
    },
    onError: (err) => toast("error", "Could not queue scans", errorMessage(err)),
  });

  const authorizeSite = useMutation({
    mutationFn: (website: Website) =>
      api(`/api/websites/${website.id}`, {
        method: "PATCH",
        body: JSON.stringify({ authorized: !website.authorized }),
      }),
    onSuccess: () => {
      toast("success", "Authorization updated");
      invalidate();
    },
    onError: (err) => toast("error", "Could not update authorization", errorMessage(err)),
  });

  const removeWebsite = useMutation({
    mutationFn: (id: string) => api(`/api/websites/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast("success", "Website deleted", "The record and its scan history were removed.");
      setDeleteTarget(null);
      invalidate();
    },
    onError: (err) => toast("error", "Could not delete website", errorMessage(err)),
  });

  const importWebsites = useMutation({
    mutationFn: async () => {
      if (!importFile) throw new Error("Choose a CSV or Excel file first.");
      const body = new FormData();
      body.append("file", importFile);
      body.append("authorize", importAuthorize ? "true" : "false");
      body.append("updateExisting", importUpdate ? "true" : "false");
      return api<ImportResult>("/api/websites/import", { method: "POST", body });
    },
    onSuccess: (result) => {
      setImportResult(result);
      toast(
        "success",
        `Import finished: ${result.created} created, ${result.updated} updated`,
        result.skipped ? `${result.skipped} skipped. ${result.errors.length} row note(s).` : `${result.totalRows} rows processed.`
      );
      invalidate();
    },
    onError: (err) => toast("error", "Import failed", errorMessage(err)),
  });

  function openCreate() {
    setEditing(null);
    setForm(emptyForm());
    setFormOpen(true);
  }

  function openEdit(website: Website) {
    setEditing(website);
    setForm(formFromWebsite(website));
    setFormOpen(true);
  }

  function submitForm(event: React.FormEvent) {
    event.preventDefault();
    const payload: Record<string, unknown> = {
      name: form.name.trim(),
      url: form.url.trim(),
      clientName: form.clientName.trim(),
      technology: form.technology,
      hostingProvider: form.hostingProvider.trim() || null,
      serverType: form.serverType.trim() || null,
      frequency: form.frequency,
      assignedDeveloperId: form.assignedDeveloperId || null,
      notes: form.notes.trim() || null,
      tags: form.tags
        .split(/[,;|]/)
        .map((tag) => tag.trim())
        .filter(Boolean)
        .slice(0, 20),
      monitoringEnabled: form.monitoringEnabled,
    };
    if (isAdmin) payload.authorized = form.authorized;
    saveWebsite.mutate(payload);
  }

  function toggleSelected(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected((current) => {
      if (current.size === websites.length) return new Set();
      return new Set(websites.map((website) => website.id));
    });
  }

  function openImport() {
    setImportResult(null);
    setImportFile(null);
    setImportAuthorize(false);
    setImportUpdate(false);
    setImportParam("1");
  }

  function closeImport() {
    setImportParam(null);
  }

  const hasFilters = Boolean(search || status !== "ALL" || technology !== "ALL" || client !== "ALL" || authorized !== "ALL");

  return (
    <div>
      <PageHeader
        eyebrow="Inventory"
        title="Website portfolio"
        description={`${data?.total ?? 0} website(s) under management. Scans only run on administrator-authorized sites and are always read-only.`}
        actions={
          <>
            <Button variant="outline" onClick={openImport} disabled={!isAdmin}>
              <Upload className="h-3.5 w-3.5" /> Import CSV / Excel
            </Button>
            {canManage ? (
              <Button onClick={openCreate}>
                <Plus className="h-3.5 w-3.5" /> Add website
              </Button>
            ) : null}
          </>
        }
      />

      <Card className="mb-4">
        <div className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <Input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Search by website, URL, client or host…"
              className="pl-9"
            />
            {searchInput ? (
              <button
                onClick={() => setSearchInput("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-600"
                aria-label="Clear search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:flex">
            <Select value={status} onChange={(event) => { setStatusParam(event.target.value === "ALL" ? null : event.target.value); setPage(1); }} className="lg:w-32">
              <option value="ALL">All statuses</option>
              {STATUSES.map((value) => <option key={value} value={value}>{value.charAt(0) + value.slice(1).toLowerCase()}</option>)}
            </Select>
            <Select value={technology} onChange={(event) => { setTechnology(event.target.value); setPage(1); }} className="lg:w-36">
              <option value="ALL">All technologies</option>
              {TECHNOLOGIES.map((value) => <option key={value} value={value}>{technologyLabel(value)}</option>)}
            </Select>
            <Select value={client} onChange={(event) => { setClient(event.target.value); setPage(1); }} className="lg:w-40">
              <option value="ALL">All clients</option>
              {data?.facets.clients.map((item) => (
                <option key={item.name} value={item.name}>{item.name} ({item.count})</option>
              ))}
            </Select>
            <Select value={authorized} onChange={(event) => { setAuthorized(event.target.value); setPage(1); }} className="lg:w-36">
              <option value="ALL">Any authorization</option>
              <option value="true">Authorized</option>
              <option value="false">Not authorized</option>
            </Select>
            <Select value={sort} onChange={(event) => { setSort(event.target.value); setPage(1); }} className="lg:w-36">
              <option value="name">Name A–Z</option>
              <option value="health">Lowest health</option>
              <option value="lastScan">Last scanned</option>
              <option value="issues">Most issues</option>
            </Select>
          </div>
        </div>
        {selected.size > 0 ? (
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 bg-brand-50/60 px-4 py-2.5 dark:border-slate-800 dark:bg-brand-950/20">
            <span className="text-xs font-medium text-brand-700 dark:text-brand-300">{selected.size} selected</span>
            <Button size="sm" onClick={() => setBulkOpen(true)} disabled={!canManage}>
              <Radar className="h-3 w-3" /> Scan selected
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear selection</Button>
          </div>
        ) : null}
      </Card>

      <Card className="overflow-hidden">
        {isLoading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 8 }).map((_, index) => <Skeleton key={index} className="h-12" />)}
          </div>
        ) : isError ? (
          <EmptyState
            icon={<AlertTriangle className="h-5 w-5" />}
            title="Could not load websites"
            description={errorMessage(error)}
            action={<Button onClick={() => queryClient.invalidateQueries({ queryKey: ["websites"] })}>Retry</Button>}
          />
        ) : websites.length === 0 ? (
          <EmptyState
            icon={<Globe2 className="h-5 w-5" />}
            title={hasFilters ? "No websites match these filters" : "Your inventory is empty"}
            description={
              hasFilters
                ? "Adjust or clear the filters to see more of the portfolio."
                : "Add websites manually or import your full CSV/Excel inventory. New sites stay unauthorized until an administrator approves them."
            }
            action={
              hasFilters ? (
                <Button variant="outline" onClick={() => { setSearchInput(""); setStatusParam(null); setTechnology("ALL"); setClient("ALL"); setAuthorized("ALL"); }}>
                  Clear filters
                </Button>
              ) : canManage ? (
                <Button onClick={openCreate}>Add the first website</Button>
              ) : null
            }
          />
        ) : (
          <>
            <Table>
              <THead>
                <TR>
                  <TH className="w-10">
                    <input
                      type="checkbox"
                      checked={selected.size === websites.length && websites.length > 0}
                      onChange={toggleAll}
                      className="h-4 w-4 rounded border-slate-300 text-brand-600"
                      aria-label="Select all"
                    />
                  </TH>
                  <TH>Website</TH>
                  <TH>Client</TH>
                  <TH>Technology</TH>
                  <TH>Health</TH>
                  <TH>Status</TH>
                  <TH>Issues</TH>
                  <TH>Last scan</TH>
                  <TH>Assigned to</TH>
                  <TH className="text-right">Actions</TH>
                </TR>
              </THead>
              <TBody>
                {websites.map((website) => (
                  <TR key={website.id}>
                    <TD>
                      <input
                        type="checkbox"
                        checked={selected.has(website.id)}
                        onChange={() => toggleSelected(website.id)}
                        className="h-4 w-4 rounded border-slate-300 text-brand-600"
                        aria-label={`Select ${website.name}`}
                      />
                    </TD>
                    <TD>
                      <div className="flex min-w-[220px] items-center gap-2.5">
                        <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg", website.authorized ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-400" : "bg-slate-100 text-slate-400 dark:bg-slate-800")}>
                          {website.authorized ? <ShieldCheck className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
                        </span>
                        <div className="min-w-0">
                          <Link href={`/websites/${website.id}`} className="block truncate text-[13px] font-semibold text-slate-800 hover:text-brand-600 dark:text-slate-100 dark:hover:text-brand-400">
                            {website.name}
                          </Link>
                          <a href={website.url} target="_blank" rel="noreferrer noopener" className="flex items-center gap-1 truncate text-[10px] text-slate-400 hover:text-slate-600">
                            {website.url.replace(/^https?:\/\//, "")}
                            <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        </div>
                      </div>
                    </TD>
                    <TD className="whitespace-nowrap text-xs text-slate-600 dark:text-slate-300">{website.clientName}</TD>
                    <TD className="whitespace-nowrap text-xs text-slate-600 dark:text-slate-300">{technologyLabel(website.technology)}</TD>
                    <TD><HealthRing score={website.healthScore} size={34} strokeWidth={4} /></TD>
                    <TD><Badge className={statusColor(website.status)} dot>{website.status}</Badge></TD>
                    <TD>
                      <span className={cn("text-xs font-semibold", website._count.issues > 0 ? "text-amber-600 dark:text-amber-400" : "text-slate-400")}>
                        {website._count.issues}
                      </span>
                    </TD>
                    <TD className="whitespace-nowrap text-[11px] text-slate-500 dark:text-slate-400">
                      {website.lastScanAt ? relativeTime(website.lastScanAt) : "Never"}
                      {website.lastScanStatus ? <span className="ml-1 text-[9px] uppercase text-slate-400">· {website.lastScanStatus}</span> : null}
                    </TD>
                    <TD className="whitespace-nowrap text-[11px] text-slate-500 dark:text-slate-400">
                      {website.assignedDeveloper?.name ?? <span className="text-slate-400">Unassigned</span>}
                    </TD>
                    <TD>
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          size="icon"
                          variant="ghost"
                          title={website.authorized ? "Scan now" : "Not authorized for scanning"}
                          disabled={!website.authorized || !canManage || scanOne.isPending}
                          onClick={() => scanOne.mutate(website.id)}
                        >
                          <RefreshCw className={cn("h-3.5 w-3.5", scanOne.isPending && scanOne.variables === website.id && "animate-spin")} />
                        </Button>
                        {isAdmin ? (
                          <Button
                            size="icon"
                            variant="ghost"
                            title={website.authorized ? "Revoke authorization" : "Authorize scanning"}
                            onClick={() => authorizeSite.mutate(website)}
                          >
                            {website.authorized ? <ShieldOff className="h-3.5 w-3.5 text-emerald-500" /> : <ShieldCheck className="h-3.5 w-3.5 text-slate-400" />}
                          </Button>
                        ) : null}
                        {canManage ? (
                          <Button size="icon" variant="ghost" title="Edit website" onClick={() => openEdit(website)}>
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                        ) : null}
                        {isAdmin ? (
                          <Button size="icon" variant="ghost" title="Delete website" onClick={() => setDeleteTarget(website)}>
                            <Trash2 className="h-3.5 w-3.5 text-red-500" />
                          </Button>
                        ) : null}
                        <Link href={`/websites/${website.id}`}>
                          <Button size="icon" variant="ghost" title="Open audit"><ExternalLink className="h-3.5 w-3.5" /></Button>
                        </Link>
                      </div>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <Pagination page={data!.page} pages={data!.pages} total={data!.total} onPage={setPage} label="websites" />
            {isFetching ? (
              <div className="flex items-center justify-end gap-1 px-4 py-2 text-[10px] text-slate-400">
                <RefreshCw className="h-3 w-3 animate-spin" /> Refreshing
              </div>
            ) : null}
          </>
        )}
      </Card>

      <div className="mt-4 flex flex-wrap items-center gap-4 text-[10px] text-slate-400">
        <span className="flex items-center gap-1.5"><Lock className="h-3 w-3" /> Scanning is read-only</span>
        <span className="flex items-center gap-1.5"><ShieldCheck className="h-3 w-3" /> Authorization required per site</span>
        <span className="flex items-center gap-1.5"><Activity className="h-3 w-3" /> {data?.facets.technologies.length ?? 0} technologies represented</span>
      </div>

      <Modal
        open={formOpen}
        onClose={() => { setFormOpen(false); setEditing(null); }}
        title={editing ? `Edit ${editing.name}` : "Add a website"}
        description={editing ? "Update inventory details, scheduling and assignment." : "New websites are not scanned until an administrator authorizes them."}
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => { setFormOpen(false); setEditing(null); }}>Cancel</Button>
            <Button type="submit" form="website-form" loading={saveWebsite.isPending}>{editing ? "Save changes" : "Add website"}</Button>
          </>
        }
      >
        <form id="website-form" onSubmit={submitForm} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Website name" htmlFor="name">
              <Input id="name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Acme Corporate Site" required minLength={2} />
            </Field>
            <Field label="Website URL" htmlFor="url" hint="HTTPS is required unless HTTP scanning is explicitly enabled.">
              <Input id="url" value={form.url} onChange={(event) => setForm({ ...form, url: event.target.value })} placeholder="https://example.com" required type="url" />
            </Field>
            <Field label="Client name" htmlFor="clientName">
              <Input id="clientName" value={form.clientName} onChange={(event) => setForm({ ...form, clientName: event.target.value })} placeholder="Acme Inc." required />
            </Field>
            <Field label="Technology" htmlFor="technology">
              <Select id="technology" value={form.technology} onChange={(event) => setForm({ ...form, technology: event.target.value })}>
                {TECHNOLOGIES.map((value) => <option key={value} value={value}>{technologyLabel(value)}</option>)}
              </Select>
            </Field>
            <Field label="Hosting provider" htmlFor="hostingProvider">
              <Input id="hostingProvider" value={form.hostingProvider} onChange={(event) => setForm({ ...form, hostingProvider: event.target.value })} placeholder="Cloudways, Kinsta, cPanel…" />
            </Field>
            <Field label="Server type" htmlFor="serverType">
              <Input id="serverType" value={form.serverType} onChange={(event) => setForm({ ...form, serverType: event.target.value })} placeholder="Apache / PHP 8.2" />
            </Field>
            <Field label="Scan frequency" htmlFor="frequency">
              <Select id="frequency" value={form.frequency} onChange={(event) => setForm({ ...form, frequency: event.target.value })}>
                {FREQUENCIES.map((value) => <option key={value} value={value}>{value.charAt(0) + value.slice(1).toLowerCase()}</option>)}
              </Select>
            </Field>
            <Field label="Assigned developer" htmlFor="assignedDeveloperId">
              <Select id="assignedDeveloperId" value={form.assignedDeveloperId} onChange={(event) => setForm({ ...form, assignedDeveloperId: event.target.value })}>
                <option value="">Unassigned</option>
                {data?.facets.developers.map((developer) => (
                  <option key={developer.id} value={developer.id}>{developer.name} ({developer.role ?? "DEVELOPER"})</option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Tags" htmlFor="tags" hint="Comma-separated, for grouping and reporting (e.g. woocommerce, priority).">
            <Input id="tags" value={form.tags} onChange={(event) => setForm({ ...form, tags: event.target.value })} placeholder="woocommerce, priority" />
          </Field>
          <Field label="Notes" htmlFor="notes">
            <Textarea id="notes" value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} placeholder="Access notes, maintenance constraints or client contacts. Secrets are not stored here." />
          </Field>
          <div className="space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <Checkbox
              checked={form.monitoringEnabled}
              onChange={(checked) => setForm({ ...form, monitoringEnabled: checked })}
              label="Monitoring enabled"
              description="Scheduled scans run only while monitoring is enabled."
            />
            {isAdmin ? (
              <Checkbox
                checked={form.authorized}
                onChange={(checked) => setForm({ ...form, authorized: checked })}
                label="Authorized for scanning"
                description="Confirms the client has given permission for read-only automated checks."
              />
            ) : (
              <p className="text-[11px] text-slate-400">Only administrators can authorize or revoke scanning.</p>
            )}
          </div>
        </form>
      </Modal>

      <Modal
        open={importParam === "1"}
        onClose={closeImport}
        title="Import website inventory"
        description="Upload a CSV or Excel file with one row per website. Up to 2,000 rows per file."
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={closeImport}>Close</Button>
            <Button onClick={() => importWebsites.mutate()} loading={importWebsites.isPending} disabled={!importFile}>
              <Upload className="h-3.5 w-3.5" /> Start import
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-300">
            <p className="font-medium text-slate-700 dark:text-slate-200">Required columns</p>
            <p className="mt-1">name, url, clientName. Optional: technology, hostingProvider, serverType, frequency, assignedDeveloperEmail, notes, tags.</p>
            <a href="/api/websites/import" className="mt-2 inline-flex items-center gap-1 font-medium text-brand-600 hover:underline dark:text-brand-400">
              <Download className="h-3 w-3" /> Download CSV template
            </a>
          </div>

          <Field label="CSV or Excel file" htmlFor="import-file">
            <div className="flex items-center gap-3 rounded-lg border border-dashed border-slate-300 px-3 py-4 dark:border-slate-700">
              <FileSpreadsheet className="h-6 w-6 text-slate-400" />
              <div className="min-w-0 flex-1">
                <input
                  id="import-file"
                  type="file"
                  accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                  onChange={(event) => setImportFile(event.target.files?.[0] ?? null)}
                  className="block w-full text-xs text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-brand-600 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-white hover:file:bg-brand-700 dark:text-slate-300"
                />
                <p className="mt-1 text-[10px] text-slate-400">Duplicates inside the file are skipped. Existing URLs are only updated when selected below.</p>
              </div>
            </div>
          </Field>

          <Checkbox
            checked={importAuthorize}
            onChange={setImportAuthorize}
            label="Authorize all imported websites for scanning"
            description="Only enable this when every client in the file has explicitly approved read-only monitoring."
          />
          <Checkbox
            checked={importUpdate}
            onChange={setImportUpdate}
            label="Update existing websites with matching URLs"
            description="When off, existing URLs are skipped to protect inventory data."
          />

          {importResult ? (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                {[
                  ["Created", importResult.created, "text-emerald-600"],
                  ["Updated", importResult.updated, "text-brand-600"],
                  ["Skipped", importResult.skipped, "text-amber-600"],
                ].map(([label, value, color]) => (
                  <div key={String(label)} className="rounded-lg bg-slate-50 px-3 py-2 text-center dark:bg-slate-800/50">
                    <p className={cn("text-lg font-bold", String(color))}>{String(value)}</p>
                    <p className="text-[10px] uppercase tracking-wide text-slate-400">{label}</p>
                  </div>
                ))}
              </div>
              {importResult.errors.length > 0 ? (
                <div className="max-h-48 overflow-y-auto rounded-lg border border-amber-200 dark:border-amber-900">
                  <table className="w-full text-[11px]">
                    <thead className="bg-amber-50 text-left text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
                      <tr><th className="px-3 py-1.5">Row</th><th className="px-3 py-1.5">Note</th></tr>
                    </thead>
                    <tbody>
                      {importResult.errors.map((item, index) => (
                        <tr key={`${item.row}-${index}`} className="border-t border-amber-100 dark:border-amber-900/60">
                          <td className="px-3 py-1.5 font-medium">{item.row}</td>
                          <td className="px-3 py-1.5 text-slate-600 dark:text-slate-300">{item.message}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget && removeWebsite.mutate(deleteTarget.id)}
        title={`Delete ${deleteTarget?.name ?? "website"}?`}
        description="This permanently removes the website, its scans, issues and reports. This cannot be undone."
        confirmLabel="Delete website"
        loading={removeWebsite.isPending}
      />

      <ConfirmDialog
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        onConfirm={() => bulkScan.mutate(Array.from(selected))}
        title={`Scan ${selected.size} selected website(s)?`}
        description="Scans run read-only with controlled concurrency and pacing. Unauthorized sites are never scanned, and sites with an active scan are skipped."
        confirmLabel="Queue scans"
        destructive={false}
        loading={bulkScan.isPending}
      />
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ChevronRight, FileClock, Lock, Search, ShieldCheck, X } from "lucide-react";
import { api, errorMessage } from "@/lib/client-api";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  PageHeader,
  Pagination,
  Select,
  Skeleton,
} from "@/components/ui/primitives";
import { Modal } from "@/components/ui/modal";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime, relativeTime } from "@/lib/utils";

type AuditLog = {
  id: string;
  action: string;
  entity: string;
  entityId: string | null;
  meta: unknown;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  user: { id: string; name: string; email: string } | null;
};

type AuditResponse = { logs: AuditLog[]; total: number; page: number; limit: number; pages: number };

const COMMON_ACTIONS = [
  "settings.updated",
  "user.created",
  "user.updated",
  "report.generated",
  "website.created",
  "website.updated",
  "website.deleted",
  "website.imported",
  "scan.queued",
  "issue.updated",
];

function actionTone(action: string): string {
  if (action.includes("deleted")) return "border-red-200 bg-red-50 text-red-600 dark:border-red-900 dark:bg-red-950/30 dark:text-red-400";
  if (action.includes("created")) return "border-emerald-200 bg-emerald-50 text-emerald-600 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-400";
  if (action.includes("updated") || action.includes("settings")) return "border-brand-200 bg-brand-50 text-brand-600 dark:border-brand-900 dark:bg-brand-950/30 dark:text-brand-400";
  return "border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300";
}

export default function AuditLogsPage() {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [action, setAction] = useState("ALL");
  const [selected, setSelected] = useState<AuditLog | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => api<{ user: { id: string; name: string; email: string; role: string } }>("/api/auth/me"),
  });

  const isAdmin = me.data?.user.role === "ADMIN";

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ["audit-logs", { page, search, action }],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), limit: "50" });
      if (search) params.set("search", search);
      if (action !== "ALL") params.set("action", action);
      return api<AuditResponse>(`/api/audit-logs?${params.toString()}`);
    },
    enabled: isAdmin,
  });

  if (!me.isLoading && !isAdmin) {
    return (
      <div>
        <PageHeader eyebrow="Security" title="Audit log" description="Administrative actions recorded by the platform." />
        <Card>
          <EmptyState icon={<Lock className="h-5 w-5" />} title="Administrator access required" description="Audit logs contain security-sensitive information and are only visible to administrators." />
        </Card>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow="Security"
        title="Audit log"
        description="Immutable record of administrative actions, authentication events and report generation. Use it to investigate changes and demonstrate accountability."
        actions={
          <Button variant="outline" onClick={() => queryClient.invalidateQueries({ queryKey: ["audit-logs"] })}>
            Refresh
          </Button>
        }
      />

      <Card className="mb-4 p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <Input value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Search action, entity or user email…" className="pl-9" />
            {searchInput ? (
              <button onClick={() => setSearchInput("")} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-600" aria-label="Clear search">
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
          <Select value={action} onChange={(event) => { setAction(event.target.value); setPage(1); }} className="sm:w-52">
            <option value="ALL">All actions</option>
            {COMMON_ACTIONS.map((value) => <option key={value} value={value}>{value}</option>)}
          </Select>
        </div>
      </Card>

      <Card className="overflow-hidden">
        {isLoading || me.isLoading ? (
          <div className="space-y-2 p-4">{Array.from({ length: 10 }).map((_, index) => <Skeleton key={index} className="h-11" />)}</div>
        ) : isError ? (
          <EmptyState icon={<AlertTriangle className="h-5 w-5" />} title="Could not load audit logs" description={errorMessage(error)} action={<Button onClick={() => queryClient.invalidateQueries({ queryKey: ["audit-logs"] })}>Retry</Button>} />
        ) : (data?.logs.length ?? 0) === 0 ? (
          <EmptyState icon={<FileClock className="h-5 w-5" />} title="No audit entries yet" description="Administrative actions will be recorded here as the team uses the platform." />
        ) : (
          <>
            <Table>
              <THead>
                <TR>
                  <TH>Time</TH>
                  <TH>Action</TH>
                  <TH>Entity</TH>
                  <TH>Actor</TH>
                  <TH>IP address</TH>
                  <TH className="text-right">Detail</TH>
                </TR>
              </THead>
              <TBody>
                {data!.logs.map((log) => (
                  <TR key={log.id} className="cursor-pointer" onClick={() => setSelected(log)}>
                    <TD className="whitespace-nowrap">
                      <p className="text-[11px] font-medium text-slate-700 dark:text-slate-200">{relativeTime(log.createdAt)}</p>
                      <p className="text-[9px] text-slate-400">{formatDateTime(log.createdAt)}</p>
                    </TD>
                    <TD><Badge className={actionTone(log.action)}>{log.action}</Badge></TD>
                    <TD className="text-[11px] text-slate-500 dark:text-slate-400">
                      {log.entity}
                      {log.entityId ? <span className="ml-1 font-mono text-[9px] text-slate-400">{log.entityId.slice(0, 10)}…</span> : null}
                    </TD>
                    <TD>
                      {log.user ? (
                        <>
                          <p className="text-[11px] font-medium text-slate-700 dark:text-slate-200">{log.user.name}</p>
                          <p className="text-[9px] text-slate-400">{log.user.email}</p>
                        </>
                      ) : (
                        <span className="text-[11px] text-slate-400">System</span>
                      )}
                    </TD>
                    <TD className="font-mono text-[10px] text-slate-500 dark:text-slate-400">{log.ip ?? "—"}</TD>
                    <TD>
                      <div className="flex justify-end">
                        <Button size="icon" variant="ghost" title="Open detail" onClick={(event) => { event.stopPropagation(); setSelected(log); }}>
                          <ChevronRight className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <Pagination page={data!.page} pages={data!.pages} total={data!.total} onPage={setPage} label="entries" />
          </>
        )}
      </Card>

      <div className="mt-4 flex flex-wrap items-center gap-4 text-[10px] text-slate-400">
        <span className="flex items-center gap-1.5"><ShieldCheck className="h-3 w-3" /> Entries are append-only</span>
        <span className="flex items-center gap-1.5"><Lock className="h-3 w-3" /> Admin-only visibility</span>
        <span className="flex items-center gap-1.5"><FileClock className="h-3 w-3" /> {data?.total ?? 0} total entries</span>
      </div>

      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected?.action ?? "Audit entry"}
        description={selected ? `${selected.entity}${selected.entityId ? ` · ${selected.entityId}` : ""}` : undefined}
        size="lg"
        footer={<Button onClick={() => setSelected(null)}>Close</Button>}
      >
        {selected ? (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                ["When", formatDateTime(selected.createdAt)],
                ["Actor", selected.user ? `${selected.user.name} (${selected.user.email})` : "System"],
                ["IP address", selected.ip ?? "—"],
                ["Entity", selected.entity],
                ["Entity ID", selected.entityId ?? "—"],
              ].map(([label, value]) => (
                <div key={label}>
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</p>
                  <p className="break-all text-xs text-slate-700 dark:text-slate-200">{value}</p>
                </div>
              ))}
            </div>
            {selected.userAgent ? (
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">User agent</p>
                <p className="break-all text-[11px] text-slate-500 dark:text-slate-400">{selected.userAgent}</p>
              </div>
            ) : null}
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Metadata</p>
              <pre className="max-h-72 overflow-auto rounded-lg bg-slate-950 p-3 text-[10px] leading-relaxed text-slate-300">{JSON.stringify(selected.meta ?? {}, null, 2)}</pre>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

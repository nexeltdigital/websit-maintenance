"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Bell,
  Bot,
  CheckCircle2,
  Database,
  Gauge,
  KeyRound,
  Lock,
  Mail,
  Plus,
  RefreshCw,
  Save,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  UserCog,
  Users,
} from "lucide-react";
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
  Input,
  PageHeader,
  Select,
  Skeleton,
  Tabs,
  Textarea,
} from "@/components/ui/primitives";
import { WhatsAppSettingsCard } from "./whatsapp";
import { Modal } from "@/components/ui/modal";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn, formatDateTime, relativeTime } from "@/lib/utils";

type PlatformSettings = {
  scanConcurrency: number;
  requestsPerMinute: number;
  notificationsEnabled: boolean;
  notificationChannels: string[];
  sslWarningDays: number;
  performanceDropThreshold: number;
  aiProvider: string;
  aiModel: string;
  dailyDigest: boolean;
  dailyDigestTime: string;
  maintenanceWindow: string;
  defaultFrequency: string;
  scheduledScanTime: string;
  scanTimezone: string;
};

type Runtime = {
  scanConcurrency: number;
  requestsPerMinute: number;
  lighthouseEnabled: boolean;
  chromeConfigured: boolean;
  redisConfigured: boolean;
  ai: { configured: boolean; provider: string; model: string; source: string; hasKey: boolean };
  notifications: { channels: string[]; emailConfigured: boolean; slackConfigured: boolean; webhookConfigured: boolean };
  whatsapp: { provider: string; configured: boolean; dailyTemplate: string; reportTime: string; timezone: string };
};

type SettingsResponse = { settings: PlatformSettings; defaults: PlatformSettings; runtime: Runtime };

type User = {
  id: string;
  email: string;
  name: string;
  role: string;
  active: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  _count: { assignedIssues: number; assignedWebsites: number };
};

type TabValue = "scanning" | "ai" | "notifications" | "users" | "environment";

const CHANNELS = [
  { value: "console", label: "Console log", description: "Write alerts to the worker log. Useful in development." },
  { value: "email", label: "Email", description: "Send to the configured email recipients." },
  { value: "slack", label: "Slack", description: "Post to the configured incoming webhook." },
  { value: "webhook", label: "Webhook", description: "POST JSON to the configured endpoint." },
];

export default function SettingsPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [tab, setTab] = useState<TabValue>("scanning");
  const [form, setForm] = useState<PlatformSettings | null>(null);
  const [dirty, setDirty] = useState(false);
  const [userModal, setUserModal] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [userForm, setUserForm] = useState({ name: "", email: "", password: "", role: "DEVELOPER" });

  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => api<{ user: { id: string; name: string; email: string; role: string } }>("/api/auth/me"),
  });

  const settingsQuery = useQuery({
    queryKey: ["settings"],
    queryFn: () => api<SettingsResponse>("/api/settings"),
  });

  const usersQuery = useQuery({
    queryKey: ["users"],
    queryFn: () => api<{ users: User[] }>("/api/users"),
    enabled: me.data?.user.role === "ADMIN",
  });

  useEffect(() => {
    if (settingsQuery.data && !dirty) setForm(settingsQuery.data.settings);
  }, [settingsQuery.data, dirty]);

  const isAdmin = me.data?.user.role === "ADMIN";

  const update = useMutation({
    mutationFn: (patch: Partial<PlatformSettings>) => api<{ settings: PlatformSettings }>("/api/settings", { method: "PATCH", body: JSON.stringify(patch) }),
    onSuccess: (result) => {
      toast("success", "Settings saved", "New scans and worker jobs will use the updated configuration.");
      setForm(result.settings);
      setDirty(false);
      queryClient.invalidateQueries({ queryKey: ["settings"] });
      queryClient.invalidateQueries({ queryKey: ["me"] });
    },
    onError: (err) => toast("error", "Could not save settings", errorMessage(err)),
  });

  const createUser = useMutation({
    mutationFn: () => api("/api/users", { method: "POST", body: JSON.stringify(userForm) }),
    onSuccess: () => {
      toast("success", "User created");
      setUserModal(false);
      queryClient.invalidateQueries({ queryKey: ["users"] });
    },
    onError: (err) => toast("error", "Could not create user", errorMessage(err)),
  });

  const updateUser = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Record<string, unknown> }) => api(`/api/users/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
    onSuccess: () => {
      toast("success", "User updated");
      setEditingUser(null);
      setUserModal(false);
      queryClient.invalidateQueries({ queryKey: ["users"] });
    },
    onError: (err) => toast("error", "Could not update user", errorMessage(err)),
  });

  function patchForm<K extends keyof PlatformSettings>(key: K, value: PlatformSettings[K]) {
    setForm((current) => (current ? { ...current, [key]: value } : current));
    setDirty(true);
  }

  function save() {
    if (!form) return;
    update.mutate({
      scanConcurrency: form.scanConcurrency,
      requestsPerMinute: form.requestsPerMinute,
      notificationsEnabled: form.notificationsEnabled,
      notificationChannels: form.notificationChannels,
      sslWarningDays: form.sslWarningDays,
      performanceDropThreshold: form.performanceDropThreshold,
      aiProvider: form.aiProvider,
      aiModel: form.aiModel,
      dailyDigest: form.dailyDigest,
      dailyDigestTime: form.dailyDigestTime,
      maintenanceWindow: form.maintenanceWindow,
      defaultFrequency: form.defaultFrequency,
      scheduledScanTime: form.scheduledScanTime,
      scanTimezone: form.scanTimezone,
    } as Partial<PlatformSettings>);
  }

  function openNewUser() {
    setEditingUser(null);
    setUserForm({ name: "", email: "", password: "", role: "DEVELOPER" });
    setUserModal(true);
  }

  function openEditUser(user: User) {
    setEditingUser(user);
    setUserForm({ name: user.name, email: user.email, password: "", role: user.role });
    setUserModal(true);
  }

  const runtime = settingsQuery.data?.runtime;

  const channelLabels = useMemo(
    () => (form?.notificationChannels ?? []).map((channel) => CHANNELS.find((item) => item.value === channel)?.label ?? channel),
    [form?.notificationChannels]
  );

  if (settingsQuery.isLoading || me.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (settingsQuery.isError || !form) {
    return (
      <Card>
        <EmptyState
          icon={<AlertTriangle className="h-5 w-5" />}
          title="Could not load settings"
          description={errorMessage(settingsQuery.error)}
          action={<Button onClick={() => settingsQuery.refetch()}>Retry</Button>}
        />
      </Card>
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow="Platform"
        title="Settings"
        description="Configure scan pacing, AI analysis, notifications, users and runtime integrations. Environment-level secrets remain in the server .env file."
        actions={
          <>
            {!isAdmin ? <Badge className="border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">Read-only · admin required</Badge> : null}
            <Button onClick={save} loading={update.isPending} disabled={!isAdmin || !dirty}>
              <Save className="h-3.5 w-3.5" /> Save changes
            </Button>
          </>
        }
      />

      {!isAdmin ? (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Only administrators can change platform settings or manage users.
        </div>
      ) : null}

      <Tabs
        tabs={[
          { value: "scanning", label: "Scanning" },
          { value: "ai", label: "AI analysis" },
          { value: "notifications", label: "Notifications" },
          { value: "users", label: "Users" },
          { value: "environment", label: "Runtime" },
        ]}
        value={tab}
        onChange={(value) => setTab(value as TabValue)}
      />

      {tab === "scanning" ? (
        <div className="mt-4 grid gap-4 xl:grid-cols-12">
          <Card className="xl:col-span-7">
            <CardHeader title="Scan behaviour" description="Queue pacing and safety limits applied by the worker." />
            <div className="grid gap-4 px-5 pb-5 pt-4 sm:grid-cols-2">
              <Field label="Worker concurrency" htmlFor="scanConcurrency" hint="1–16 simultaneous scans. Lower is gentler on client servers.">
                <Input id="scanConcurrency" type="number" min={1} max={16} value={form.scanConcurrency} disabled={!isAdmin} onChange={(event) => patchForm("scanConcurrency", Number(event.target.value))} />
              </Field>
              <Field label="Requests per minute" htmlFor="requestsPerMinute" hint="Outbound request budget per scan worker.">
                <Input id="requestsPerMinute" type="number" min={1} max={300} value={form.requestsPerMinute} disabled={!isAdmin} onChange={(event) => patchForm("requestsPerMinute", Number(event.target.value))} />
              </Field>
              <Field label="SSL warning window (days)" htmlFor="sslWarningDays">
                <Input id="sslWarningDays" type="number" min={1} max={90} value={form.sslWarningDays} disabled={!isAdmin} onChange={(event) => patchForm("sslWarningDays", Number(event.target.value))} />
              </Field>
              <Field label="Performance drop threshold (%)" htmlFor="performanceDropThreshold" hint="Notify when a Lighthouse score falls by this many points.">
                <Input id="performanceDropThreshold" type="number" min={1} max={100} value={form.performanceDropThreshold} disabled={!isAdmin} onChange={(event) => patchForm("performanceDropThreshold", Number(event.target.value))} />
              </Field>
              <Field label="Default scan frequency" htmlFor="defaultFrequency">
                <Select id="defaultFrequency" value={form.defaultFrequency} disabled={!isAdmin} onChange={(event) => patchForm("defaultFrequency", event.target.value)}>
                  {["DAILY", "WEEKLY", "MONTHLY", "MANUAL"].map((value) => <option key={value} value={value}>{value.charAt(0) + value.slice(1).toLowerCase()}</option>)}
                </Select>
              </Field>
              <Field label="Scheduled scan time" htmlFor="scheduledScanTime" hint="Daily/weekly/monthly scans run at this time. Leave empty for rolling 24h scheduling.">
                <Input id="scheduledScanTime" type="time" value={form.scheduledScanTime} disabled={!isAdmin} onChange={(event) => patchForm("scheduledScanTime", event.target.value)} />
              </Field>
              <Field label="Scan timezone" htmlFor="scanTimezone" hint="IANA timezone used for the scheduled scan time.">
                <Select id="scanTimezone" value={form.scanTimezone} disabled={!isAdmin} onChange={(event) => patchForm("scanTimezone", event.target.value)}>
                  {["Asia/Kolkata","UTC","Asia/Dubai","Europe/London","America/New_York","America/Los_Angeles","Asia/Singapore","Australia/Sydney"].map((tz) => <option key={tz} value={tz}>{tz}</option>)}
                </Select>
              </Field>
              <Field label="Daily report time" htmlFor="dailyDigestTime" hint="One summary email is sent at this time (same timezone), after scans start.">
                <Input id="dailyDigestTime" type="time" value={form.dailyDigestTime} disabled={!isAdmin} onChange={(event) => patchForm("dailyDigestTime", event.target.value)} />
              </Field>
              <Field label="Maintenance window" htmlFor="maintenanceWindow" hint="Free text shown to the team, e.g. Sundays 02:00-04:00 UTC.">
                <Input id="maintenanceWindow" value={form.maintenanceWindow} disabled={!isAdmin} onChange={(event) => patchForm("maintenanceWindow", event.target.value)} placeholder="Sundays 02:00-04:00 UTC" />
              </Field>
            </div>
          </Card>

          <div className="space-y-4 xl:col-span-5">
            <Card>
              <CardHeader title="Runtime snapshot" description="Read from the server environment on each request." />
              <div className="space-y-2 px-5 pb-5 pt-3 text-xs">
                {[
                  ["Worker concurrency (env)", String(runtime?.scanConcurrency ?? "—")],
                  ["Requests per minute (env)", String(runtime?.requestsPerMinute ?? "—")],
                  ["Lighthouse enabled", runtime?.lighthouseEnabled ? "Yes" : "No"],
                  ["Chrome configured", runtime?.chromeConfigured ? "Yes" : "No"],
                  ["Redis configured", runtime?.redisConfigured ? "Yes" : "No"],
                ].map(([label, value]) => (
                  <div key={label} className="flex items-center justify-between border-b border-slate-100 pb-2 last:border-0 last:pb-0 dark:border-slate-800">
                    <span className="text-slate-400">{label}</span>
                    <span className="font-medium text-slate-700 dark:text-slate-200">{value}</span>
                  </div>
                ))}
              </div>
            </Card>
            <div className="rounded-xl border border-brand-200 bg-brand-50/60 p-4 text-[11px] leading-relaxed text-brand-700 dark:border-brand-900 dark:bg-brand-950/20 dark:text-brand-300">
              <p className="flex items-center gap-1.5 font-semibold"><ShieldCheck className="h-3.5 w-3.5" /> Read-only by design</p>
              <p className="mt-1">Scans only issue read-only HTTP requests and browser page loads. Nexelt Website Manager Agent never writes to or modifies client websites. Unauthorized sites are rejected before any request is made.</p>
            </div>
          </div>
        </div>
      ) : null}

      {tab === "ai" ? (
        <div className="mt-4 grid gap-4 xl:grid-cols-12">
          <Card className="xl:col-span-7">
            <CardHeader title="AI provider" description="Optional. When disabled, Nexelt Website Manager Agent uses a deterministic rule-based analysis with no external calls." />
            <div className="grid gap-4 px-5 pb-5 pt-4 sm:grid-cols-2">
              <Field label="Provider" htmlFor="aiProvider" hint="API keys are read from the server environment only.">
                <Select id="aiProvider" value={form.aiProvider} disabled={!isAdmin} onChange={(event) => patchForm("aiProvider", event.target.value)}>
                  <option value="none">Disabled (rule-based)</option>
                  <option value="openai">OpenAI</option>
                  <option value="gemini">Google Gemini</option>
                  <option value="openrouter">OpenRouter</option>
                </Select>
              </Field>
              <Field label="Model" htmlFor="aiModel" hint="Example: gpt-4o-mini, gemini-2.0-flash, or openai/gpt-4o-mini.">
                <Input id="aiModel" value={form.aiModel} disabled={!isAdmin || form.aiProvider === "none"} onChange={(event) => patchForm("aiModel", event.target.value)} placeholder="Provider default" />
              </Field>
            </div>
            <div className="mx-5 mb-5 rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-[11px] leading-relaxed text-slate-500 dark:border-slate-800 dark:bg-slate-800/30 dark:text-slate-400">
              The AI is instructed to only reference evidence present in the scan results. It must not invent issues or claim that a fix was applied. If the provider fails, the scan still completes with the rule-based brief and the error is recorded.
            </div>
          </Card>

          <Card className="xl:col-span-5">
            <CardHeader title="Provider status" description="Server-side configuration" />
            <div className="space-y-2 px-5 pb-5 pt-3 text-xs">
              {[
                ["Configured", runtime?.ai.configured ? "Yes" : "No"],
                ["Effective provider", runtime?.ai.provider ?? "none"],
                ["Effective model", runtime?.ai.model || "provider default"],
                ["API key present", runtime?.ai.hasKey ? "Yes" : "No"],
                ["Source", runtime?.ai.source ?? "environment"],
              ].map(([label, value]) => (
                <div key={label} className="flex items-center justify-between border-b border-slate-100 pb-2 last:border-0 last:pb-0 dark:border-slate-800">
                  <span className="text-slate-400">{label}</span>
                  <span className="font-medium text-slate-700 dark:text-slate-200">{value}</span>
                </div>
              ))}
            </div>
            <div className="mx-5 mb-5 flex items-start gap-1.5 text-[10px] text-slate-400">
              <Bot className="mt-0.5 h-3 w-3 shrink-0" /> Selecting a provider without an API key falls back to rule-based analysis.
            </div>
          </Card>
        </div>
      ) : null}

      {tab === "notifications" ? (
        <div className="mt-4 grid gap-4 xl:grid-cols-12">
          <Card className="xl:col-span-7">
            <CardHeader title="Notification delivery" description="In-app notifications are always stored. External channels are optional." />
            <div className="space-y-4 px-5 pb-5 pt-4">
              <Checkbox
                checked={form.notificationsEnabled}
                onChange={(checked) => patchForm("notificationsEnabled", checked)}
                label="Enable outbound notifications"
                description="When off, alerts are stored in the in-app inbox only."
                disabled={!isAdmin}
              />
              <div className="space-y-2">
                {CHANNELS.map((channel) => {
                  const checked = form.notificationChannels.includes(channel.value);
                  return (
                    <label
                      key={channel.value}
                      className={cn("flex cursor-pointer items-start gap-3 rounded-xl border p-3", checked ? "border-brand-200 bg-brand-50/40 dark:border-brand-900 dark:bg-brand-950/20" : "border-slate-200 dark:border-slate-800", !isAdmin && "cursor-not-allowed opacity-70")}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!isAdmin}
                        onChange={(event) => {
                          const next = event.target.checked
                            ? Array.from(new Set([...form.notificationChannels, channel.value]))
                            : form.notificationChannels.filter((value) => value !== channel.value);
                          patchForm("notificationChannels", next);
                        }}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600"
                      />
                      <span className="min-w-0">
                        <span className="block text-xs font-medium text-slate-700 dark:text-slate-200">{channel.label}</span>
                        <span className="mt-0.5 block text-[11px] text-slate-500 dark:text-slate-400">{channel.description}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
              <Checkbox
                checked={form.dailyDigest}
                onChange={(checked) => patchForm("dailyDigest", checked)}
                label="Send a daily report email"
                description="The app sends one summary email at the daily report time, covering scans, downtime, new and fixed issues."
                disabled={!isAdmin}
              />
            </div>
          </Card>

          <div className="space-y-4 xl:col-span-5">
            <Card>
              <CardHeader title="Channel status" description="Defaults from the environment" />
              <div className="space-y-2 px-5 pb-5 pt-3 text-xs">
                {[
                  ["Enabled channels", channelLabels.length ? channelLabels.join(", ") : "None"],
                  ["Email configured", runtime?.notifications.emailConfigured ? "Yes" : "No"],
                  ["Slack configured", runtime?.notifications.slackConfigured ? "Yes" : "No"],
                  ["Webhook configured", runtime?.notifications.webhookConfigured ? "Yes" : "No"],
                  ["WhatsApp provider", runtime?.whatsapp.provider ?? "—"],
                  ["WhatsApp configured", runtime?.whatsapp.configured ? "Yes" : "No"],
                  ...(runtime?.whatsapp.provider === "nexelt" ? [[
                    "WhatsApp daily report", `${runtime.whatsapp.reportTime} ${runtime.whatsapp.timezone} · ${runtime.whatsapp.dailyTemplate}`,
                  ]] : []),
                ].map(([label, value]) => (
                  <div key={label} className="flex items-start justify-between gap-3 border-b border-slate-100 pb-2 last:border-0 last:pb-0 dark:border-slate-800">
                    <span className="text-slate-400">{label}</span>
                    <span className="text-right font-medium text-slate-700 dark:text-slate-200">{value}</span>
                  </div>
                ))}
              </div>
            </Card>
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-[11px] leading-relaxed text-amber-700 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-300">
              <p className="flex items-center gap-1.5 font-semibold"><Bell className="h-3.5 w-3.5" /> Duplicate suppression</p>
              <p className="mt-1">Repeated alerts for the same website and type are suppressed for a cooldown window. Email, Slack and webhook credentials are set in <code className="rounded bg-amber-100 px-1 dark:bg-amber-900/40">.env</code>.</p>
            </div>
          </div>
          {isAdmin && <WhatsAppSettingsCard />}
        </div>
      ) : null}

      {tab === "users" ? (
        <div className="mt-4">
          {!isAdmin ? (
            <Card><EmptyState icon={<Lock className="h-5 w-5" />} title="Administrator access required" description="User management is restricted to administrators." /></Card>
          ) : (
            <Card className="overflow-hidden">
              <CardHeader
                title="Team members"
                description="Roles: Viewer (read-only), Developer (issues, scans, reports), Administrator (full control)."
                action={<Button size="sm" onClick={openNewUser}><Plus className="h-3 w-3" /> Add user</Button>}
              />
              {usersQuery.isLoading ? (
                <div className="space-y-2 p-4">{Array.from({ length: 4 }).map((_, index) => <Skeleton key={index} className="h-12" />)}</div>
              ) : (usersQuery.data?.users.length ?? 0) === 0 ? (
                <EmptyState icon={<Users className="h-5 w-5" />} title="No users" description="Add team members to collaborate on the maintenance queue." />
              ) : (
                <div className="mt-3">
                  <Table>
                    <THead>
                      <TR>
                        <TH>User</TH>
                        <TH>Role</TH>
                        <TH>Status</TH>
                        <TH>Workload</TH>
                        <TH>Last login</TH>
                        <TH className="text-right">Actions</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {usersQuery.data!.users.map((user) => (
                        <TR key={user.id}>
                          <TD>
                            <div className="flex items-center gap-2.5">
                              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-50 text-xs font-bold text-brand-600 dark:bg-brand-950/40 dark:text-brand-400">
                                {user.name.slice(0, 1).toUpperCase()}
                              </span>
                              <div>
                                <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">{user.name}</p>
                                <p className="text-[10px] text-slate-400">{user.email}</p>
                              </div>
                            </div>
                          </TD>
                          <TD>
                            <Badge className={user.role === "ADMIN" ? "border-brand-200 bg-brand-50 text-brand-700 dark:border-brand-800 dark:bg-brand-950 dark:text-brand-300" : "border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"}>
                              {user.role}
                            </Badge>
                          </TD>
                          <TD>
                            <Badge className={user.active ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" : "border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"} dot>
                              {user.active ? "Active" : "Disabled"}
                            </Badge>
                          </TD>
                          <TD className="text-[11px] text-slate-500 dark:text-slate-400">{user._count.assignedWebsites} sites · {user._count.assignedIssues} issues</TD>
                          <TD className="whitespace-nowrap text-[11px] text-slate-500 dark:text-slate-400">{user.lastLoginAt ? relativeTime(user.lastLoginAt) : "Never"}</TD>
                          <TD>
                            <div className="flex justify-end gap-1">
                              <Button size="sm" variant="outline" onClick={() => openEditUser(user)}><UserCog className="h-3 w-3" /> Edit</Button>
                              <Button
                                size="sm"
                                variant={user.active ? "ghost" : "secondary"}
                                onClick={() => updateUser.mutate({ id: user.id, patch: { active: !user.active } })}
                                loading={updateUser.isPending && (updateUser.variables as { id: string })?.id === user.id}
                              >
                                {user.active ? "Disable" : "Enable"}
                              </Button>
                            </div>
                          </TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </div>
              )}
            </Card>
          )}
        </div>
      ) : null}

      {tab === "environment" ? (
        <div className="mt-4 grid gap-4 xl:grid-cols-12">
          <Card className="xl:col-span-6">
            <CardHeader title="Infrastructure" description="Checks derived from server configuration" />
            <div className="space-y-2 px-5 pb-5 pt-3 text-xs">
              {[
                { label: "Redis rate limiter", ok: runtime?.redisConfigured, icon: <Database className="h-3.5 w-3.5" />, detail: "Queue and outbound pacing use Redis." },
                { label: "Lighthouse + Chrome", ok: runtime?.lighthouseEnabled && runtime?.chromeConfigured, icon: <Gauge className="h-3.5 w-3.5" />, detail: "Performance and Core Web Vitals audits." },
                { label: "AI provider", ok: runtime?.ai.configured, icon: <Bot className="h-3.5 w-3.5" />, detail: "Optional LLM analysis with deterministic fallback." },
                { label: "Email channel", ok: runtime?.notifications.emailConfigured, icon: <Mail className="h-3.5 w-3.5" />, detail: "SMTP or local sendmail and a recipient list." },
                { label: "Slack channel", ok: runtime?.notifications.slackConfigured, icon: <Bell className="h-3.5 w-3.5" />, detail: "Incoming webhook URL." },
                { label: "Webhook channel", ok: runtime?.notifications.webhookConfigured, icon: <Server className="h-3.5 w-3.5" />, detail: "Custom JSON POST endpoint." },
              ].map((item) => (
                <div key={item.label} className="flex items-start gap-2.5 rounded-lg border border-slate-100 p-2.5 dark:border-slate-800">
                  <span className={cn("mt-0.5 flex h-6 w-6 items-center justify-center rounded-md", item.ok ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-400" : "bg-slate-100 text-slate-400 dark:bg-slate-800")}>
                    {item.icon}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-slate-700 dark:text-slate-200">{item.label}</p>
                    <p className="text-[10px] text-slate-400">{item.detail}</p>
                  </div>
                  <Badge className={item.ok ? "border-emerald-200 bg-emerald-50 text-emerald-600 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-400" : "border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"}>
                    {item.ok ? "Ready" : "Optional"}
                  </Badge>
                </div>
              ))}
            </div>
          </Card>

          <Card className="xl:col-span-6">
            <CardHeader title="Security posture" description="Application-level controls" />
            <div className="space-y-2 px-5 pb-5 pt-3">
              {[
                { icon: <KeyRound className="h-3.5 w-3.5" />, title: "JWT HttpOnly session", detail: "Session cookies are HttpOnly, SameSite=Lax, and secure in production." },
                { icon: <ShieldCheck className="h-3.5 w-3.5" />, title: "Role-based access control", detail: "Viewer < Developer < Administrator enforced by API routes." },
                { icon: <Lock className="h-3.5 w-3.5" />, title: "Encrypted integration secrets", detail: "WordPress shared secrets are AES-256-GCM encrypted at rest." },
                { icon: <SlidersHorizontal className="h-3.5 w-3.5" />, title: "SSRF protection", detail: "Outbound URLs are validated, private ranges blocked, redirects re-checked." },
                { icon: <RefreshCw className="h-3.5 w-3.5" />, title: "Audit logging", detail: "Administrative and report actions are recorded with actor and IP." },
              ].map((item) => (
                <div key={item.title} className="flex items-start gap-2.5 rounded-lg bg-slate-50/60 p-2.5 dark:bg-slate-800/30">
                  <span className="mt-0.5 flex h-6 w-6 items-center justify-center rounded-md bg-white text-slate-500 shadow-sm dark:bg-slate-900 dark:text-slate-300">{item.icon}</span>
                  <div>
                    <p className="text-xs font-medium text-slate-700 dark:text-slate-200">{item.title}</p>
                    <p className="text-[10px] leading-relaxed text-slate-400">{item.detail}</p>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-4 text-[10px] text-slate-400">
        <span className="flex items-center gap-1.5"><CheckCircle2 className="h-3 w-3" /> Settings changes are audited</span>
        <span className="flex items-center gap-1.5"><RefreshCw className="h-3 w-3" /> Worker applies queue changes on the next job</span>
        <span className="flex items-center gap-1.5"><Lock className="h-3 w-3" /> Secrets stay in environment variables</span>
      </div>

      <Modal
        open={userModal}
        onClose={() => setUserModal(false)}
        title={editingUser ? `Edit ${editingUser.name}` : "Add a team member"}
        description={editingUser ? "Update role, status or password. The email address cannot be changed." : "Create a login with a role appropriate to the person's responsibilities."}
        footer={
          <>
            <Button variant="outline" onClick={() => setUserModal(false)}>Cancel</Button>
            <Button
              onClick={() => {
                if (editingUser) {
                  updateUser.mutate({
                    id: editingUser.id,
                    patch: {
                      name: userForm.name.trim(),
                      role: userForm.role,
                      ...(userForm.password ? { password: userForm.password } : {}),
                    },
                  });
                } else {
                  createUser.mutate();
                }
              }}
              loading={createUser.isPending || updateUser.isPending}
              disabled={!userForm.name.trim() || (!editingUser && (!userForm.email.trim() || userForm.password.length < 10))}
            >
              {editingUser ? "Save user" : "Create user"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Full name" htmlFor="user-name">
            <Input id="user-name" value={userForm.name} onChange={(event) => setUserForm({ ...userForm, name: event.target.value })} placeholder="Alex Morgan" />
          </Field>
          <Field label="Email" htmlFor="user-email">
            <Input id="user-email" type="email" value={userForm.email} disabled={Boolean(editingUser)} onChange={(event) => setUserForm({ ...userForm, email: event.target.value })} placeholder="alex@example.com" />
          </Field>
          <Field label="Role" htmlFor="user-role">
            <Select id="user-role" value={userForm.role} onChange={(event) => setUserForm({ ...userForm, role: event.target.value })}>
              <option value="VIEWER">Viewer — read-only</option>
              <option value="DEVELOPER">Developer — manage issues and scans</option>
              <option value="ADMIN">Administrator — full control</option>
            </Select>
          </Field>
          <Field label={editingUser ? "New password (optional)" : "Password"} htmlFor="user-password" hint="Minimum 10 characters. The user should change it after first login.">
            <Input id="user-password" type="password" value={userForm.password} onChange={(event) => setUserForm({ ...userForm, password: event.target.value })} placeholder="••••••••••" autoComplete="new-password" />
          </Field>
          <div className="rounded-lg bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-500 dark:bg-slate-800/40 dark:text-slate-400">
            <p className="flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300"><ShieldCheck className="h-3 w-3" /> Least privilege</p>
            <p className="mt-1">Use Viewer for clients or stakeholders, Developer for the maintenance team, and Administrator only for platform owners.</p>
          </div>
        </div>
      </Modal>

      {dirty ? (
        <div className="fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2.5 shadow-lg dark:border-slate-700 dark:bg-slate-900">
          <span className="text-xs text-slate-500 dark:text-slate-400">Unsaved changes</span>
          <Button size="sm" variant="outline" onClick={() => { setForm(settingsQuery.data?.settings ?? null); setDirty(false); }}>Discard</Button>
          <Button size="sm" onClick={save} loading={update.isPending} disabled={!isAdmin}>Save</Button>
        </div>
      ) : null}
    </div>
  );
}

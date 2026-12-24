"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button, Card, CardHeader, Checkbox, Field, Input, Textarea } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/client-api";
import { formatDateTime } from "@/lib/utils";
import type { WhatsAppSettings } from "@/lib/whatsapp";

type Response = {
  settings: WhatsAppSettings;
  provider: "meta" | "nexelt";
  configured: boolean;
  webhook: boolean;
  schemaReady: boolean;
  schemaMessage: string | null;
  logs: Array<{ id: string; kind: string; recipient: string; status: string; errorCode: string | null; attempts: number; updatedAt: string }>;
};
const url = "/api/settings/whatsapp";
const labels = { daily: "Daily summary", down: "Website down", recovery: "Recovery", ssl: "SSL expiry", test: "Test" };

export function WhatsAppSettingsCard() {
  const { toast } = useToast();
  const query = useQuery({ queryKey: ["whatsapp"], queryFn: () => api<Response>(url), retry: false });
  const [draft, setDraft] = useState<WhatsAppSettings | null>(null);
  const [numbers, setNumbers] = useState<string | null>(null);
  const [testRecipient, setTestRecipient] = useState<string>("");
  const form = draft ?? query.data?.settings;
  const dirty = draft !== null || numbers !== null;
  const provider = query.data?.provider ?? "meta";
  const schemaReady = query.data?.schemaReady === true;
  useEffect(() => {
    const recipients = query.data?.settings.recipients ?? [];
    if (!recipients.includes(testRecipient)) setTestRecipient(recipients[0] ?? "");
  }, [query.data?.settings.recipients, testRecipient]);

  const save = useMutation({
    mutationFn: () => api(url, { method: "PATCH", body: JSON.stringify({
      ...form, recipients: numbers === null ? form?.recipients : numbers.split(/[\s,;]+/).filter(Boolean),
    }) }),
    onSuccess: async () => {
      await query.refetch();
      setDraft(null);
      setNumbers(null);
      toast("success", "WhatsApp settings saved");
    },
    onError: error => toast("error", "Could not save WhatsApp settings", errorMessage(error)),
  });
  const test = useMutation({
    mutationFn: () => api<{ accepted: number; total: number }>(url, { method: "POST", body: JSON.stringify({ confirm: true, recipient: testRecipient }) }),
    onSuccess: ({ accepted, total }) => toast(accepted === total ? "success" : "error",
      `${provider.toUpperCase()} accepted ${accepted} of ${total} test message`, "Check the delivery log for updates."),
    onError: error => toast("error", "Test failed", errorMessage(error)),
    onSettled: () => query.refetch(),
  });

  return (
    <Card className="xl:col-span-12">
      <CardHeader title="WhatsApp" description={provider === "nexelt"
        ? "Daily summary via Nexelt campaign website_daily at the configured report time."
        : "Daily summary at 9 AM IST, confirmed outages, recoveries and SSL expiry alerts."} />
      {query.isError || !form ? (
        <div className="px-5 pb-5 pt-4 text-xs">
          <p className="font-medium text-rose-600 dark:text-rose-400">
            {query.isError ? "Could not load WhatsApp settings" : "Loading WhatsApp settings..."}
          </p>
          {query.isError && <p className="mt-1 text-slate-500">{errorMessage(query.error)}</p>}
          <Button size="sm" variant="outline" className="mt-3" onClick={() => query.refetch()}>Retry</Button>
        </div>
      ) : (
        <div className="grid gap-5 px-5 pb-5 pt-4 lg:grid-cols-2">
          <fieldset disabled={save.isPending || test.isPending} className="min-w-0 space-y-4">
            <Checkbox checked={form.enabled} onChange={enabled => setDraft({ ...form, enabled })}
              label="Enable WhatsApp" description="Requires outbound notifications and saved recipient numbers. Only add recipients who opted in." />
            <p className="text-xs text-slate-500">
              Provider <strong>{provider.toUpperCase()}</strong> · Server credentials {query.data?.configured ? "set" : "missing"}
              {provider === "meta" ? ` · Webhook secrets ${query.data?.webhook ? "set" : "missing"}` : " · Daily report 09:00 Asia/Kolkata · campaign website_daily"}
            </p>
            {!schemaReady && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                <strong>WhatsApp database table missing</strong>
                <p className="mt-1">{query.data?.schemaMessage}</p>
              </div>
            )}
            <Field label="Recipients" htmlFor="wa-recipients" hint="Up to 20 international numbers with + and country code, one per line.">
              <Textarea id="wa-recipients" rows={3} value={numbers ?? form.recipients.join("\n")}
                onChange={e => setNumbers(e.target.value)} placeholder="+919876543210" />
            </Field>
            {provider === "meta" ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Template language" htmlFor="wa-language">
                  <Input id="wa-language" value={form.language} onChange={e => setDraft({ ...form, language: e.target.value })} />
                </Field>
                {(Object.keys(labels) as Array<keyof typeof labels>).map(kind => (
                  <Field key={kind} label={labels[kind] + " template"} htmlFor={"wa-" + kind}>
                    <Input id={"wa-" + kind} value={form.templates[kind]} onChange={e =>
                      setDraft({ ...form, templates: { ...form.templates, [kind]: e.target.value } })} />
                  </Field>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500">Campaign, credentials, report time and timezone are read from server environment. Only recipient numbers are stored here.</p>
            )}
            <div className="flex flex-wrap items-end gap-2">
              <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!dirty || !schemaReady}>Save WhatsApp</Button>
              {form.recipients.length ? (
                <Field label="Test recipient" htmlFor="wa-test-recipient">
                  <select id="wa-test-recipient" value={testRecipient} onChange={e => setTestRecipient(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
                    {form.recipients.map(recipient => <option key={recipient} value={recipient}>{recipient}</option>)}
                  </select>
                </Field>
              ) : null}
              <Button variant="outline" loading={test.isPending}
                disabled={dirty || !form.enabled || !query.data?.configured || !schemaReady || !testRecipient}
                onClick={() => { if (window.confirm(`Send one real WhatsApp test to ${testRecipient}?`)) test.mutate(); }}>
                Send Test WhatsApp
              </Button>
            </div>
          </fieldset>
          <div className="min-w-0 space-y-2 text-xs">
            <div className="flex items-center justify-between"><strong>Recent deliveries</strong>
              <Button size="sm" variant="ghost" onClick={() => query.refetch()}>Refresh</Button>
            </div>
            <p className="text-slate-500">Accepted means the provider received the request. Meta delivery and read receipts require a webhook.</p>
            {!query.data?.logs.length && <p>No WhatsApp messages yet.</p>}
            {query.data?.logs.map(row => (
              <div key={row.id} className="flex flex-wrap justify-between gap-2 border-b border-slate-100 py-2 dark:border-slate-800">
                <span>{row.kind} · {row.recipient} · {formatDateTime(row.updatedAt)}</span>
                <span>{row.status} · {row.attempts} attempts {row.errorCode}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

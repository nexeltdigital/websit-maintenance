"use client";

import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button, Card, CardHeader, Checkbox, Field, Input, Textarea } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/client-api";
import { formatDateTime } from "@/lib/utils";
import type { WhatsAppSettings } from "@/lib/whatsapp";

type Response = {
  settings: WhatsAppSettings;
  configured: boolean;
  webhook: boolean;
  logs: Array<{ id: string; kind: string; recipient: string; status: string; errorCode: string | null; attempts: number; updatedAt: string }>;
};
const url = "/api/settings/whatsapp";
const labels = { daily: "Daily summary", down: "Website down", recovery: "Recovery", ssl: "SSL expiry", test: "Test" };

export function WhatsAppSettingsCard() {
  const { toast } = useToast();
  const query = useQuery({ queryKey: ["whatsapp"], queryFn: () => api<Response>(url) });
  const [draft, setDraft] = useState<WhatsAppSettings | null>(null);
  const [numbers, setNumbers] = useState<string | null>(null);
  const form = draft ?? query.data?.settings;
  const dirty = draft !== null || numbers !== null;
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
    onError: error => toast("error", "Check the phone numbers, language and template names", errorMessage(error)),
  });
  const test = useMutation({
    mutationFn: () => api<{ accepted: number; total: number }>(url, { method: "POST", body: JSON.stringify({ confirm: true }) }),
    onSuccess: ({ accepted, total }) => toast(accepted === total ? "success" : "error",
      `Meta accepted ${accepted} of ${total} test messages`, "Check the delivery log for updates."),
    onError: error => toast("error", "Test failed", errorMessage(error)),
    onSettled: () => query.refetch(),
  });
  if (!form) return <p className="xl:col-span-12 text-xs">{query.isError ? errorMessage(query.error) : "Loading WhatsApp settings..."}</p>;
  return (
    <Card className="xl:col-span-12">
      <CardHeader title="WhatsApp Cloud API" description="Daily summary at 9 AM IST, confirmed outages, recoveries and SSL expiry alerts." />
      <div className="grid gap-5 px-5 pb-5 pt-4 lg:grid-cols-2">
        <fieldset disabled={save.isPending || test.isPending} className="min-w-0 space-y-4">
          <Checkbox checked={form.enabled} onChange={enabled => setDraft({ ...form, enabled })}
            label="Enable WhatsApp" description="Requires outbound notifications. Only add recipients who opted in." />
          <p className="text-xs text-slate-500">Server credentials {query.data?.configured ? "set" : "missing"} · Webhook secrets {query.data?.webhook ? "set" : "missing"}</p>
          <Field label="Recipients" htmlFor="wa-recipients" hint="Up to 20 international numbers with country codes, one per line.">
            <Textarea id="wa-recipients" rows={3} value={numbers ?? form.recipients.map(n => "+" + n).join("\n")}
              onChange={e => setNumbers(e.target.value)} placeholder="+919876543210" />
          </Field>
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
          <p className="text-xs text-slate-500">Use Meta-approved template names. Save WhatsApp changes here before testing.</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!dirty}>Save WhatsApp</Button>
            <Button variant="outline" loading={test.isPending} disabled={dirty || !form.enabled || !query.data?.configured}
              onClick={() => { if (window.confirm(`Send a real WhatsApp test to ${form.recipients.length} saved recipient(s)?`)) test.mutate(); }}>
              Send Test WhatsApp
            </Button>
          </div>
        </fieldset>
        <div className="min-w-0 space-y-2 text-xs">
          <div className="flex items-center justify-between"><strong>Recent deliveries</strong>
            <Button size="sm" variant="ghost" onClick={() => query.refetch()}>Refresh</Button>
          </div>
          <p className="text-slate-500">Accepted means Meta received the request. Delivery and read receipts require a webhook.</p>
          {!query.data?.logs.length && <p>No WhatsApp messages yet.</p>}
          {query.data?.logs.map(row => (
            <div key={row.id} className="flex flex-wrap justify-between gap-2 border-b border-slate-100 py-2 dark:border-slate-800">
              <span>{row.kind} · {row.recipient} · {formatDateTime(row.updatedAt)}</span>
              <span>{row.status} · {row.attempts} attempts {row.errorCode}</span>
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}

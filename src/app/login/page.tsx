import Link from "next/link";
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, ArrowRight, LockKeyhole, Eye, EyeOff } from "lucide-react";
import { api, errorMessage } from "@/lib/client-api";
import { Button, Input, Field } from "@/components/ui/primitives";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      await api("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      const next = new URLSearchParams(window.location.search).get("next");
      router.push(next && next.startsWith("/") ? next : "/");
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen bg-white dark:bg-[#070c17]">
      <div className="relative hidden w-[52%] flex-col justify-between overflow-hidden bg-[#081120] p-10 text-white lg:flex">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(28,111,245,0.35),transparent_55%),radial-gradient(ellipse_at_bottom_left,rgba(16,185,129,0.12),transparent_45%)]" />
        <div className="absolute inset-0 opacity-[0.12]" style={{ backgroundImage: "linear-gradient(rgba(255,255,255,.12) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.12) 1px, transparent 1px)", backgroundSize: "42px 42px" }} />
          <div className="relative z-10 flex items-center gap-3 mb-12">
            <div className="rounded-2xl p-2 bg-brand-500/10 border border-brand-500/20">
              <img src="/images/nexelt-logo-normal.png" alt="Nexelt" className="h-10 w-10 object-contain shrink-0" />
            </div>
            <div>
              <p className="text-base font-bold tracking-tight">Nexelt Website Manager Agent</p>
              <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-slate-400">Website maintenance OS</p>
            </div>
          </div>

        <div className="relative z-10 max-w-lg">
          <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-medium text-brand-200">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            Monitoring 221-ready client portfolios
          </p>
          <h1 className="text-4xl font-bold leading-[1.12] tracking-tight">
            Every client website.
            <br />
            <span className="text-brand-400">One maintenance command center.</span>
          </h1>
          <p className="mt-5 max-w-md text-sm leading-relaxed text-slate-400">
            Automated availability, SSL, performance and security audits — enriched with AI analysis and
            developer-ready fix instructions. Read-only by design.
          </p>
          <div className="mt-8 grid grid-cols-3 gap-3">
            {[
              ["Availability & SSL", "Continuous"],
              ["Lighthouse audits", "Mobile-first"],
              ["AI recommendations", "Evidence-based"],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl border border-white/10 bg-white/[0.04] p-3">
                <p className="text-[10px] uppercase tracking-wide text-slate-400">{label}</p>
                <p className="mt-1 text-xs font-semibold text-slate-100">{value}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="relative z-10 flex items-center gap-2 text-[11px] text-slate-500">
          <LockKeyhole className="h-3 w-3" />
          Encrypted credentials · SSRF protection · Full audit trail
        </div>
      </div>

      <div className="flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <div className="rounded-xl p-1.5 bg-brand-500/10 border border-brand-500/20">
              <img src="/images/nexelt-logo-normal.png" alt="Nexelt" className="h-8 w-8 object-contain shrink-0" />
            </div>
            <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">Nexelt Website Manager Agent</span>
          </div>

          <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Welcome back</h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Sign in to your maintenance workspace.
          </p>

          <div className="rounded-2xl bg-white dark:bg-[#0a1120] p-8 shadow-xl border border-slate-200 dark:border-slate-800 mt-6">
            <form onSubmit={submit} className="space-y-5">
            <Field label="Email address" htmlFor="email">
              <Input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="admin@nexelt-website-manager-agent.local"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                autoFocus
              />
            </Field>
            <Field label="Password" htmlFor="password">
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder="••••••••••"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  className="pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((value) => !value)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-600"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
            </Field>

            {error ? (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-600 dark:border-red-900 dark:bg-red-950/30 dark:text-red-400">
                {error}
              </div>
            ) : null}

            <Button type="submit" className="w-full" size="lg" loading={loading}>
              {loading ? "Signing in" : "Sign in"}
              {!loading ? <ArrowRight className="h-4 w-4" /> : <Loader2 className="hidden" />}
            </Button>
          </form>
        </div>

          <p className="mt-6 text-center text-[11px] leading-relaxed text-slate-400">
            Access is restricted to authorized team members. Sessions expire after 12 hours and every
            action is recorded in the audit log.
          </p>
        </div>
      </div>
    </div>
  );
}


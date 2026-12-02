"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  LayoutDashboard,
  Globe2,
  AlertTriangle,
  ScanLine,
  FileBarChart,
  Bell,
  Settings,
  ScrollText,
  Menu,
  X,
  Moon,
  Sun,
  Activity,
  Lock,
} from "lucide-react";
import { cn, healthColor } from "@/lib/utils";
import { NotificationBell, UserMenu } from "./ui/header-widgets";

type SessionUser = { id: string; name: string; email: string; role: string };

const navigation = [
  {
    label: "Monitoring",
    items: [
      { href: "/", label: "Dashboard", icon: LayoutDashboard },
      { href: "/websites", label: "Websites", icon: Globe2 },
      { href: "/issues", label: "Issues", icon: AlertTriangle },
      { href: "/scans", label: "Scans", icon: ScanLine },
    ],
  },
  {
    label: "Reporting",
    items: [
      { href: "/reports", label: "Reports", icon: FileBarChart },
      { href: "/notifications", label: "Notifications", icon: Bell },
    ],
  },
  {
    label: "Administration",
    items: [
      { href: "/settings", label: "Settings", icon: Settings },
      { href: "/audit-logs", label: "Audit logs", icon: ScrollText, adminOnly: true },
    ],
  },
];

const titles: Record<string, string> = {
  "/": "Overview",
  "/websites": "Website inventory",
  "/issues": "Issue management",
  "/scans": "Scan activity",
  "/reports": "Reports",
  "/notifications": "Notifications",
  "/settings": "Settings",
  "/audit-logs": "Audit logs",
};

export function AppShell({ user, children }: { user: SessionUser; children: React.ReactNode }) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [dark, setDark] = useState(false);

  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark"));
  }, []);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    localStorage.setItem("sg-theme", next ? "dark" : "light");
  }

  const section =
    pathname === "/"
      ? "Overview"
      : Object.entries(titles)
          .filter(([path]) => path !== "/" && pathname.startsWith(path))
          .sort((a, b) => b[0].length - a[0].length)[0]?.[1] ?? "";

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center gap-3 border-b border-slate-200 px-4 dark:border-slate-800">
        <div className="rounded-xl p-1.5 bg-brand-500/10 border border-brand-500/20">            <img src="/images/nexelt-logo-normal.png" alt="Nexelt" className="h-7 w-7 object-contain shrink-0" />          </div>
        <div className="min-w-0">
          <p className="text-sm font-bold tracking-tight text-slate-900 dark:text-white truncate">Nexelt Website Manager Agent</p>
          <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-slate-400 truncate">Maintenance OS</p>
        </div>
        <button
          onClick={() => setMobileOpen(false)}
          className="ml-auto rounded-lg p-1 text-slate-400 hover:bg-slate-100 lg:hidden dark:hover:bg-slate-800"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4">
        {navigation.map((group) => {
          const items = group.items.filter((item) => !item.adminOnly || user.role === "ADMIN");
          if (items.length === 0) return null;
          return (
            <div key={group.label} className="mb-5">
              <p className="mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400 dark:text-slate-500">
                {group.label}
              </p>
              <div className="space-y-0.5">
                {items.map((item) => {
                  const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={cn(
                        "group flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors",
                        active
                          ? "bg-brand-50 text-brand-700 dark:bg-brand-950/40 dark:text-brand-300"
                          : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-100"
                      )}
                    >
                      <Icon
                        className={cn(
                          "h-4 w-4",
                          active ? "text-brand-600 dark:text-brand-400" : "text-slate-400 group-hover:text-slate-500 dark:group-hover:text-slate-300"
                        )}
                      />
                      {item.label}
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      <div className="border-t border-slate-200 p-3 dark:border-slate-800">
        <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/50">
          <div className="flex items-center gap-2 text-[11px] font-medium text-slate-600 dark:text-slate-300">
            <Lock className="h-3 w-3 text-emerald-500" /> Read-only monitoring
          </div>
          <p className="mt-1 text-[10px] leading-relaxed text-slate-400">
            Nexelt Website Manager Agent never modifies client websites. All changes are made by your team.
          </p>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#070c17]">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 border-r border-slate-200 bg-white lg:block dark:border-slate-800 dark:bg-[#0a1120]">
        {sidebar}
      </aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-950/50" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-64 border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0a1120]">
            {sidebar}
          </aside>
        </div>
      ) : null}

      <div className="lg:pl-60">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-slate-200 bg-white/85 px-4 backdrop-blur-md sm:px-6 dark:border-slate-800 dark:bg-[#070c17]/85">
          <button
            onClick={() => setMobileOpen(true)}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden dark:hover:bg-slate-800"
            aria-label="Open navigation"
          >
            <Menu className="h-5 w-5" />
          </button>

          <div className="flex min-w-0 items-center gap-2 text-sm">
            <img src="/images/nexelt-logo-normal.png" alt="Nexelt" className="hidden h-7 w-7 object-contain shrink-0 sm:inline" />
            <span className="hidden text-slate-300 sm:inline">/</span>
            <span className="truncate font-medium text-slate-700 dark:text-slate-200">{section}</span>
          </div>

          <div className="ml-auto flex items-center gap-1.5">
            <Link
              href="/websites"
              className="hidden items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-medium text-slate-500 hover:border-slate-300 hover:text-slate-700 sm:flex dark:border-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
            >
              <Activity className="h-3 w-3 text-emerald-500" />
              <span>{user.role === "VIEWER" ? "View only" : "Operations online"}</span>
            </Link>
            <button
              onClick={toggleTheme}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
              aria-label="Toggle theme"
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <NotificationBell />
            <div className="mx-1 h-6 w-px bg-slate-200 dark:bg-slate-800" />
            <UserMenu user={user} />
          </div>
        </header>

        <main className="mx-auto max-w-[1600px] px-4 py-6 sm:px-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}

export function ScoreDot({ score }: { score?: number | null }) {
  return <span className={cn("text-xs font-semibold", healthColor(score))}>{score ?? "—"}</span>;
}






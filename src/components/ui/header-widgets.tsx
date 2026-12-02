"use client";

import { useState } from "react";
import { ChevronDown, User, LogOut, Bell, Check } from "lucide-react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { formatDateTime, relativeTime } from "@/lib/utils";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/client-api";
import { Badge, Button } from "./primitives";
import { cn } from "@/lib/utils";

type SessionUser = { id: string; name: string; email: string; role: string };

export function UserMenu({ user }: { user: SessionUser }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();

  async function logout() {
    await api("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((value) => !value)}
        className="flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-slate-100 dark:hover:bg-slate-800"
      >
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-600 text-xs font-bold text-white">
          {user.name
            .split(" ")
            .map((part) => part[0])
            .slice(0, 2)
            .join("")
            .toUpperCase()}
        </span>
        <span className="hidden text-left sm:block">
          <span className="block max-w-[140px] truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
            {user.name}
          </span>
          <span className="block text-[10px] uppercase tracking-wide text-slate-400">{user.role}</span>
        </span>
        <ChevronDown className="hidden h-3.5 w-3.5 text-slate-400 sm:block" />
      </button>
      {open ? (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-30 mt-2 w-60 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-100 px-4 py-3 dark:border-slate-800">
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">{user.name}</p>
              <p className="truncate text-xs text-slate-500">{user.email}</p>
              <Badge className="mt-2 border-brand-200 bg-brand-50 text-brand-700 dark:border-brand-800 dark:bg-brand-950 dark:text-brand-300">
                {user.role}
              </Badge>
            </div>
            <Link
              href="/settings"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 px-4 py-2.5 text-sm text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <User className="h-4 w-4" /> Account & settings
            </Link>
            <button
              onClick={logout}
              className="flex w-full items-center gap-2 px-4 py-2.5 text-sm text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
            >
              <LogOut className="h-4 w-4" /> Sign out
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}

type NotificationRow = {
  id: string;
  title: string;
  message: string;
  severity: string;
  read: boolean;
  createdAt: string;
  websiteId: string | null;
  type: string;
};

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ["notifications"],
    queryFn: () => api<{ notifications: NotificationRow[]; unread: number }>("/api/notifications?limit=12"),
    refetchInterval: 60_000,
  });

  const markRead = useMutation({
    mutationFn: (ids?: string[]) => api("/api/notifications/read", { method: "POST", body: JSON.stringify({ ids }) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["notifications"] }),
  });

  const unread = data?.unread ?? 0;

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((value) => !value)}
        className="relative flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
        aria-label="Notifications"
      >
        <Bell className="h-4 w-4" />
        {unread > 0 ? (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[9px] font-bold text-white">
            {unread > 9 ? "9+" : unread}
          </span>
        ) : null}
      </button>
      {open ? (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-30 mt-2 w-[360px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 dark:border-slate-800">
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">Notifications</p>
              {unread > 0 ? (
                <button
                  onClick={() => markRead.mutate(undefined)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-400"
                >
                  <Check className="h-3 w-3" /> Mark all read
                </button>
              ) : null}
            </div>
            <div className="max-h-[420px] overflow-y-auto">
              {(data?.notifications ?? []).length === 0 ? (
                <p className="px-4 py-10 text-center text-xs text-slate-400">No notifications yet.</p>
              ) : (
                data?.notifications.map((item) => (
                  <Link
                    key={item.id}
                    href={item.websiteId ? `/websites/${item.websiteId}` : "/issues"}
                    onClick={() => setOpen(false)}
                    className={cn(
                      "block border-b border-slate-100 px-4 py-3 last:border-0 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50",
                      !item.read && "bg-brand-50/40 dark:bg-brand-950/10"
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">{item.title}</p>
                      <span className="shrink-0 text-[10px] text-slate-400">{relativeTime(item.createdAt)}</span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                      {item.message}
                    </p>
                  </Link>
                ))
              )}
            </div>
            <div className="border-t border-slate-100 px-4 py-2 dark:border-slate-800">
              <Link href="/notifications" onClick={() => setOpen(false)} className="text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-400">
                View all notifications
              </Link>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

export function RefreshHint({ date }: { date: string | Date }) {
  return <span className="hidden text-[11px] text-slate-400 md:inline">Updated {formatDateTime(date)}</span>;
}

export function ActionButton({
  children,
  onClick,
  variant = "outline",
}: {
  children: React.ReactNode;
  onClick?: () => void;
  variant?: "outline" | "primary";
}) {
  return (
    <Button size="sm" variant={variant} onClick={onClick}>
      {children}
    </Button>
  );
}

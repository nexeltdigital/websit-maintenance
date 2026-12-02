"use client";

import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

export function Table({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("w-full overflow-x-auto", className)}>
      <table className="w-full border-collapse text-sm">{children}</table>
    </div>
  );
}

export function THead({ children }: { children: React.ReactNode }) {
  return <thead className="table-header">{children}</thead>;
}

export function TBody({ children }: { children: React.ReactNode }) {
  return <tbody>{children}</tbody>;
}

export function TR({
  children,
  className,
  onClick,
}: {
  children: React.ReactNode;
  className?: string;
  onClick?: () => void;
}) {
  return (
    <tr
      onClick={onClick}
      className={cn(
        "border-b border-slate-100 transition-colors last:border-0 dark:border-slate-800/70",
        onClick && "cursor-pointer hover:bg-slate-50/80 dark:hover:bg-slate-800/40",
        className
      )}
    >
      {children}
    </tr>
  );
}

export function TH({ children, className }: { children?: React.ReactNode; className?: string }) {
  return <th className={cn("whitespace-nowrap px-4 py-2.5 font-semibold", className)}>{children}</th>;
}

export function TD({ children, className }: { children?: React.ReactNode; className?: string }) {
  return <td className={cn("px-4 py-3 align-middle", className)}>{children}</td>;
}

export function SortHeader({
  children,
  active,
  direction,
  onClick,
  className,
}: {
  children: React.ReactNode;
  active?: boolean;
  direction?: "asc" | "desc";
  onClick?: () => void;
  className?: string;
}) {
  return (
    <th className={cn("whitespace-nowrap px-4 py-2.5 font-semibold", className)}>
      <button className="inline-flex items-center gap-1 hover:text-slate-800 dark:hover:text-slate-200" onClick={onClick}>
        {children}
        <ChevronDown
          className={cn(
            "h-3 w-3 transition-transform",
            active ? "opacity-100" : "opacity-30",
            direction === "asc" && "rotate-180"
          )}
        />
      </button>
    </th>
  );
}

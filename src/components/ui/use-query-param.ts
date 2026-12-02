"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Reads a query parameter after hydration and keeps it in sync when the user
 * navigates with the browser back/forward buttons. Using this instead of
 * next/navigation's useSearchParams avoids the Suspense/prerender requirement
 * while still supporting deep links such as /issues?issue=<id>.
 */
export function useQueryParam(key: string): [string | null, (value: string | null) => void] {
  const [value, setValue] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => setValue(new URLSearchParams(window.location.search).get(key));
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [key]);

  const update = useCallback(
    (next: string | null) => {
      setValue(next);
      if (typeof window === "undefined") return;
      const params = new URLSearchParams(window.location.search);
      if (next === null || next === "") params.delete(key);
      else params.set(key, next);
      const query = params.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
    },
    [key]
  );

  return [value, update];
}

export function useInitialParam(key: string): string | null {
  const [value] = useQueryParam(key);
  return value;
}

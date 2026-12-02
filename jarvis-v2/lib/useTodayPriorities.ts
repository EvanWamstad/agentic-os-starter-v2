"use client";

import { useEffect, useRef, useState } from "react";
import type { TodayPriority } from "./todayPriorities";
import { startVisiblePoll } from "./visiblePoll";

export type TodayPrioritiesClient = {
  items: TodayPriority[];
  pulledAt: string;
  source: string;
  model?: string;
  vaultWritten: boolean;
  needsCreds?: string | null;
  error: string | null;
  refresh: () => void;
};

const EMPTY: Omit<TodayPrioritiesClient, "error" | "refresh"> = {
  items: [],
  pulledAt: "",
  source: "",
  vaultWritten: false,
  needsCreds: null,
};

/** Poll Top 5 with feeds cadence while visible; short TTL server-side. */
export function useTodayPriorities(intervalMs = 20_000): TodayPrioritiesClient {
  const [snap, setSnap] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const wakeRef = useRef(() => {});
  useEffect(() => {
    const ctl = startVisiblePoll({
      intervalMs,
      pull: async (signal) => {
        try {
          const res = await fetch("/api/today/priorities", {
            cache: "no-store",
            signal,
          });
          const data = await res.json().catch(() => ({}));
          if (signal.aborted) return;
          if (!res.ok && !Array.isArray(data.items)) {
            setError(data.error || res.statusText || "priorities unavailable");
            return;
          }
          setError(null);
          const items = Array.isArray(data.items) ? data.items.slice(0, 5) : [];
          setSnap({
            items,
            pulledAt: data.pulledAt || new Date().toISOString(),
            source: data.source || "",
            model: data.model,
            vaultWritten: !!data.vaultWritten,
            needsCreds: data.needsCreds || null,
          });
        } catch (e) {
          if (signal.aborted) return;
          setError(e instanceof Error ? e.message : "priorities offline");
        }
      },
    });
    wakeRef.current = ctl.wake;
    return ctl.stop;
  }, [intervalMs]);
  return { ...snap, error, refresh: () => wakeRef.current() };
}

"use client";

import { useEffect, useRef, useState } from "react";
import { startVisiblePoll } from "./visiblePoll";

export type LiveHealth = {
  glucose: number | null;
  direction: string | null;
  directionArrow: string | null;
  glucoseAt: string | null;
  glucoseTrend: number[];
  iob: number | null;
  eventualBG: number | null;
  whoopRecovery: number | null;
  whoopStrain: number | null;
  whoopHrv: number | null;
  whoopSleep: number | null;
  risks: string[];
  pulledAt: string | null;
  live: boolean;
  stale?: boolean;
  source?: string;
  net?: { nightscout: string; whoop: string };
  error?: string;
};

const EMPTY: LiveHealth = {
  glucose: null,
  direction: null,
  directionArrow: null,
  glucoseAt: null,
  glucoseTrend: [],
  iob: null,
  eventualBG: null,
  whoopRecovery: null,
  whoopStrain: null,
  whoopHrv: null,
  whoopSleep: null,
  risks: [],
  pulledAt: null,
  live: false,
};

/** Poll Nightscout+WHOOP while visible; pause in background; wake on resume. */
export function useLiveHealth(intervalMs = 15_000) {
  const [snap, setSnap] = useState<LiveHealth>(EMPTY);
  const wakeRef = useRef(() => {});
  useEffect(() => {
    const ctl = startVisiblePoll({
      intervalMs,
      pull: async (signal) => {
        try {
          const res = await fetch("/api/health/live", { cache: "no-store", signal });
          const data = await res.json().catch(() => ({}));
          if (signal.aborted) return;
          if (!res.ok && data.glucose == null && data.whoopRecovery == null) {
            setSnap((s) => ({ ...s, live: false, stale: true, error: data.error || res.statusText }));
            return;
          }
          setSnap((s) => ({
            glucose: typeof data.glucose === "number" ? data.glucose : s.glucose,
            direction: data.direction ?? s.direction,
            directionArrow: data.directionArrow ?? s.directionArrow,
            glucoseAt: data.glucoseAt ?? s.glucoseAt,
            glucoseTrend: Array.isArray(data.glucoseTrend)
              ? data.glucoseTrend.filter((n: unknown) => typeof n === "number")
              : s.glucoseTrend,
            iob: typeof data.iob === "number" ? data.iob : s.iob,
            eventualBG: typeof data.eventualBG === "number" ? data.eventualBG : s.eventualBG,
            whoopRecovery: typeof data.whoopRecovery === "number" ? data.whoopRecovery : s.whoopRecovery,
            whoopStrain: typeof data.whoopStrain === "number" ? data.whoopStrain : s.whoopStrain,
            whoopHrv: typeof data.whoopHrv === "number" ? data.whoopHrv : s.whoopHrv,
            whoopSleep: typeof data.whoopSleep === "number" ? data.whoopSleep : s.whoopSleep,
            risks: Array.isArray(data.risks)
              ? data.risks.filter((s2: unknown) => typeof s2 === "string")
              : s.risks,
            pulledAt: data.pulledAt ?? s.pulledAt,
            live: Boolean(data.live),
            stale: Boolean(data.stale) || !data.live,
            source: typeof data.source === "string" ? data.source : s.source,
            net: data.net || s.net,
            error: undefined,
          }));
        } catch (e) {
          if (signal.aborted) return;
          setSnap((s) => ({
            ...s,
            live: false,
            stale: true,
            error: e instanceof Error ? e.message : "offline",
          }));
        }
      },
    });
    wakeRef.current = ctl.wake;
    return ctl.stop;
  }, [intervalMs]);
  return { ...snap, refresh: () => wakeRef.current() };
}

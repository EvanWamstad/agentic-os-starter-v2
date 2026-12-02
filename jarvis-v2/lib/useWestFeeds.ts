"use client";

import { useEffect, useRef, useState } from "react";
import type { WestFeeds } from "./westFeeds";
import { startVisiblePoll } from "./visiblePoll";

const EMPTY: WestFeeds = {
  banks: [],
  calendar: [],
  messages: [],
  canvas: [],
  onedrive: [],
  brain: { who: "", scores: [], flag: "", updated: "" },
  threat: { level: "green", score: 0, label: "STABLE · HOLD" },
  westSays: {
    headline: "",
    risks: [],
    next: [],
    why: "",
    source: "rules",
  },
  pulledAt: "",
  net: undefined,
};

/** Poll banks/calendar/msgs/Canvas + West judgment while visible. */
export function useWestFeeds(intervalMs = 20_000) {
  const [snap, setSnap] = useState<WestFeeds>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const wakeRef = useRef(() => {});
  useEffect(() => {
    const ctl = startVisiblePoll({
      intervalMs,
      pull: async (signal) => {
        try {
          const res = await fetch("/api/feeds/live", { cache: "no-store", signal });
          const data = await res.json().catch(() => ({}));
          if (signal.aborted) return;
          if (!res.ok && !data.banks && !data.westSays) {
            setError(data.error || res.statusText || "feeds unavailable");
            return;
          }
          setError(null);
          setSnap((prev) => ({
            banks: data.banks || prev.banks,
            calendar: data.calendar || prev.calendar,
            messages: data.messages || prev.messages,
            canvas: data.canvas || prev.canvas,
            onedrive: data.onedrive || prev.onedrive,
            brain: data.brain || prev.brain || EMPTY.brain,
            threat: data.threat || prev.threat || EMPTY.threat,
            westSays: data.westSays || prev.westSays || EMPTY.westSays,
            pulledAt: data.pulledAt || prev.pulledAt || new Date().toISOString(),
            net: data.net || prev.net,
          }));
        } catch (e) {
          if (signal.aborted) return;
          const msg = e instanceof Error ? e.message : "feeds offline";
          // Ignore boot-abort noise until a successful pull has landed.
          setError((prev) => {
            if (/abort|Failed to fetch/i.test(msg)) return prev;
            return msg;
          });
        }
      },
    });
    wakeRef.current = ctl.wake;
    return ctl.stop;
  }, [intervalMs]);
  return { ...snap, error, refresh: () => wakeRef.current() };
}

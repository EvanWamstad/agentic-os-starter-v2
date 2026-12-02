/**
 * Poll while the app is visible; pause in background; wake on focus / Capacitor resume.
 * WHOOP-like freshness without hammering the Mac mini when the phone is asleep.
 */
export type VisiblePollOpts = {
  intervalMs: number;
  /** Hidden-tab interval (0 = pause). Default pause. */
  hiddenIntervalMs?: number;
  pull: (signal: AbortSignal) => Promise<void>;
};

type CapApp = {
  addListener?: (
    event: string,
    cb: (state: { isActive?: boolean }) => void
  ) => Promise<{ remove: () => void }> | { remove: () => void };
};

function capacitorApp(): CapApp | null {
  if (typeof window === "undefined") return null;
  const cap = (window as unknown as { Capacitor?: { Plugins?: { App?: CapApp } } }).Capacitor;
  return cap?.Plugins?.App ?? null;
}

export function startVisiblePoll(opts: VisiblePollOpts): { stop: () => void; wake: () => void } {
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let controller: AbortController | null = null;
  let busy = false;
  let capHandle: { remove: () => void } | null = null;

  const clearTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };

  const schedule = (ms: number) => {
    clearTimer();
    if (cancelled || ms <= 0) return;
    timer = setTimeout(() => void tick(), ms);
  };

  const visible = () => typeof document === "undefined" || document.visibilityState === "visible";

  let wakeQueued = false;

  const tick = async () => {
    if (cancelled) return;
    if (busy) {
      wakeQueued = true;
      return;
    }
    if (!visible()) {
      const hiddenMs = opts.hiddenIntervalMs ?? 0;
      if (hiddenMs > 0) schedule(hiddenMs);
      return;
    }
    busy = true;
    wakeQueued = false;
    controller?.abort();
    controller = new AbortController();
    try {
      await opts.pull(controller.signal);
    } catch {
      /* callers own error state */
    } finally {
      busy = false;
      if (cancelled) return;
      if (wakeQueued && visible()) {
        wakeQueued = false;
        void tick();
        return;
      }
      schedule(visible() ? opts.intervalMs : opts.hiddenIntervalMs ?? 0);
    }
  };

  const wake = () => {
    if (cancelled || !visible()) return;
    clearTimer();
    void tick();
  };

  const onVis = () => {
    if (document.hidden) {
      clearTimer();
      controller?.abort();
      const hiddenMs = opts.hiddenIntervalMs ?? 0;
      if (hiddenMs > 0) schedule(hiddenMs);
      return;
    }
    wake();
  };

  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVis);
  if (typeof window !== "undefined") {
    window.addEventListener("focus", wake);
    window.addEventListener("pageshow", wake);
  }

  const app = capacitorApp();
  if (app?.addListener) {
    void Promise.resolve(app.addListener("appStateChange", (state) => {
      if (state?.isActive) wake();
      else {
        clearTimer();
        controller?.abort();
      }
    })).then((h) => {
      if (cancelled) h?.remove?.();
      else capHandle = h;
    }).catch(() => {});
  }

  void tick();
  // Phone WebView sometimes mounts before Tailscale is ready.
  const boot = setTimeout(() => { if (!cancelled) wake(); }, 800);

  const stop = () => {
    cancelled = true;
    clearTimeout(boot);
    clearTimer();
    controller?.abort();
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVis);
    if (typeof window !== "undefined") {
      window.removeEventListener("focus", wake);
      window.removeEventListener("pageshow", wake);
    }
    capHandle?.remove?.();
  };
  return { stop, wake };
}

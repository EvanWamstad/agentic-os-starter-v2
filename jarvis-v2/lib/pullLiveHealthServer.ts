import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { LiveHealth } from "./liveHealth";
import { inflightDedupe } from "./inflightDedupe";

const NS = "https://evanator.nightscoutpro.com";
const CACHE = path.join(
  process.env.HOME || "/tmp",
  ".cache/west-hud/live-health-last.json"
);

export type LiveHealthSnap = LiveHealth & {
  source: string;
  loopAt: string | null;
  stale?: boolean;
  net?: {
    nightscout: "ok" | "down" | "skipped";
    whoop: "ok" | "down" | "skipped";
  };
};

let memoryLast: LiveHealthSnap | null = null;
/** After Nightscout failures, cool down before hammering the open API again. */
const NS_COOLDOWN_MS = 60_000;
const g = globalThis as typeof globalThis & { __westNsCooldownUntil?: number; __westNsLastErr?: string };
function nsCooldownUntil() {
  return g.__westNsCooldownUntil || 0;
}
function setNsCooldown(until: number, err?: string) {
  g.__westNsCooldownUntil = until;
  if (err) g.__westNsLastErr = err.slice(0, 160);
}

const WHOOP_SCRIPT = `
import sys, re, json
from datetime import date
sys.path.insert(0, "/Users/evanwamstad/west/.ai-tools")
from health import whoop
d = whoop.daily(date.today()) or {}
def num(label):
  raw = d.get(label)
  if raw is None: return None
  if isinstance(raw, (int, float)): return float(raw)
  m = re.search(r"([0-9.]+)", str(raw))
  return float(m.group(1)) if m else None
print(json.dumps({
  "recovery": num("Recovery"),
  "strain": num("Day strain"),
  "hrv": num("HRV (rmssd)"),
  "sleep": num("Sleep performance"),
}))
`;

function dirArrow(direction: string | null): string {
  if (!direction) return "";
  const map: Record<string, string> = {
    Flat: "→",
    FortyFiveUp: "↗",
    FortyFiveDown: "↘",
    SingleUp: "↑",
    DoubleUp: "⇈",
    SingleDown: "↓",
    DoubleDown: "⇊",
  };
  return map[direction] || direction;
}

function riskCallouts(opts: {
  glucose: number | null;
  iob: number | null;
  eventualBG: number | null;
  whoopRecovery: number | null;
  whoopSleep: number | null;
  whoopHrv: number | null;
  trend: number[];
}): string[] {
  const out: string[] = [];
  const { glucose: g, iob, eventualBG, whoopRecovery: rec, whoopSleep: sleep, whoopHrv: hrv, trend } = opts;
  if (g != null) {
    if (g < 70) out.push(`BG ${g} LOW`);
    else if (g >= 250) out.push(`BG ${g} HIGH`);
    else if (g >= 180) out.push(`BG ${g} elevated`);
  }
  if (eventualBG != null && g != null && eventualBG >= 180 && eventualBG > g + 20) {
    out.push(`Eventual ${eventualBG}`);
  }
  if (iob != null && iob >= 2.5) out.push(`IOB ${iob.toFixed(2)}U heavy`);
  if (rec != null && rec < 34) out.push(`WHOOP recovery ${Math.round(rec)}% red`);
  else if (rec != null && rec < 67) out.push(`WHOOP recovery ${Math.round(rec)}% yellow`);
  if (sleep != null && sleep < 50) out.push(`Sleep ${Math.round(sleep)}% weak`);
  if (hrv != null && hrv < 25) out.push(`HRV ${hrv} low`);
  if (trend.length >= 3) {
    const delta = trend[trend.length - 1] - trend[0];
    if (delta >= 40) out.push(`BG rising +${Math.round(delta)} recent`);
    if (delta <= -40) out.push(`BG falling ${Math.round(delta)} recent`);
  }
  return out.slice(0, 5);
}

function readDiskCache(): LiveHealthSnap | null {
  try {
    const j = JSON.parse(fs.readFileSync(CACHE, "utf8"));
    if (j && typeof j === "object") return j as LiveHealthSnap;
  } catch {
    /* empty */
  }
  return null;
}

function writeDiskCache(snap: LiveHealthSnap) {
  try {
    fs.mkdirSync(path.dirname(CACHE), { recursive: true });
    fs.writeFileSync(CACHE, JSON.stringify(snap));
  } catch {
    /* best-effort */
  }
}

function markStale(snap: LiveHealthSnap, reason: string): LiveHealthSnap {
  return {
    ...snap,
    live: false,
    stale: true,
    source: reason,
    error: reason,
    risks: [...(snap.risks || []).slice(0, 4), "Showing last-known vitals — live pull failed"],
  };
}

/** Async curl — Next/undici fetch fails to Nightscout in this environment ("fetch failed"). */
function curlJsonAsync(url: string, ms = 12000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "curl",
      ["-sS", "-A", "Mozilla/5.0", "-H", "Accept: application/json", "--max-time", String(Math.ceil(ms / 1000)), url],
      { stdio: ["ignore", "pipe", "pipe"] }
    );
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("curl timeout"));
    }, ms + 500);
    child.stdout.on("data", (b) => {
      out += String(b);
    });
    child.stderr.on("data", (b) => {
      err += String(b);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(err.trim() || `curl exit ${code}`));
      try {
        resolve(JSON.parse(out));
      } catch (e) {
        reject(e instanceof Error ? e : new Error("bad json"));
      }
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

function whoopLiveAsync(): Promise<Record<string, number | null> | null> {
  return new Promise((resolve) => {
    const child = spawn("python3", ["-c", WHOOP_SCRIPT], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve(null);
    }, 20000);
    child.stdout.on("data", (b) => {
      out += String(b);
    });
    child.stderr.on("data", (b) => {
      err += String(b);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) return resolve(null);
      try {
        resolve(JSON.parse(out.trim()));
      } catch {
        resolve(null);
      }
    });
    child.on("error", () => {
      clearTimeout(timer);
      resolve(null);
    });
    void err;
  });
}

function assemble(
  entries: unknown,
  devices: unknown,
  whoop: Record<string, number | null> | null,
  nsStatus: "ok" | "down" | "skipped"
): LiveHealthSnap {
  let glucose: number | null = null;
  let direction: string | null = null;
  let glucoseAt: string | null = null;
  const trend: number[] = [];
  if (Array.isArray(entries)) {
    for (const e of entries as Array<Record<string, unknown>>) {
      if (typeof e.sgv === "number") {
        trend.push(e.sgv);
        if (glucose == null) {
          glucose = e.sgv;
          direction = typeof e.direction === "string" ? e.direction : null;
          glucoseAt = typeof e.dateString === "string" ? e.dateString : null;
        }
      }
    }
  }
  trend.reverse();
  const device = Array.isArray(devices) ? (devices[0] as Record<string, any> | null) : null;
  const openaps = (device?.openaps || {}) as Record<string, any>;
  const iobObj = openaps.iob || {};
  const suggested = openaps.suggested || {};
  let iob = typeof iobObj.iob === "number" ? iobObj.iob : null;
  let eventualBG = typeof suggested.eventualBG === "number" ? suggested.eventualBG : null;

  const whoopStatus: "ok" | "down" = whoop ? "ok" : "down";
  let whoopRecovery = whoop?.recovery ?? null;
  let whoopStrain = whoop?.strain ?? null;
  let whoopHrv = whoop?.hrv ?? null;
  let whoopSleep = whoop?.sleep ?? null;

  // Partial failure: keep last-good NS vitals when WHOOP still lives (or vice versa).
  const prior = memoryLast || readDiskCache();
  if ((nsStatus === "down" || nsStatus === "skipped") && prior) {
    if (glucose == null && prior.glucose != null) {
      glucose = prior.glucose;
      direction = prior.direction;
      glucoseAt = prior.glucoseAt;
      trend.splice(0, trend.length, ...(prior.glucoseTrend || []));
    }
    if (iob == null && prior.iob != null) iob = prior.iob;
    if (eventualBG == null && prior.eventualBG != null) eventualBG = prior.eventualBG;
  }
  if (whoopStatus === "down" && prior) {
    if (whoopRecovery == null) whoopRecovery = prior.whoopRecovery;
    if (whoopStrain == null) whoopStrain = prior.whoopStrain;
    if (whoopHrv == null) whoopHrv = prior.whoopHrv;
    if (whoopSleep == null) whoopSleep = prior.whoopSleep;
  }

  const hasAny =
    glucose != null ||
    iob != null ||
    whoopRecovery != null ||
    whoopSleep != null ||
    whoopHrv != null;

  if (!hasAny) {
    const cached = memoryLast || readDiskCache();
    if (cached) {
      const stale = markStale(cached, "stale-cache · internet/health down");
      stale.net = { nightscout: nsStatus, whoop: whoopStatus };
      return stale;
    }
    return {
      source: "offline",
      live: false,
      stale: true,
      glucose: null,
      direction: null,
      directionArrow: "",
      glucoseAt: null,
      glucoseTrend: [],
      iob: null,
      eventualBG: null,
      loopAt: null,
      whoopRecovery: null,
      whoopStrain: null,
      whoopHrv: null,
      whoopSleep: null,
      risks: ["Health feeds offline — Nightscout + WHOOP unreachable"],
      pulledAt: new Date().toISOString(),
      error: "offline",
      net: { nightscout: nsStatus, whoop: whoopStatus },
    };
  }

  const parts = [
    nsStatus === "ok" && glucose != null ? "nightscout" : null,
    nsStatus === "ok" && iob != null ? "trio" : null,
    whoopStatus === "ok" ? "whoop" : null,
  ].filter(Boolean);
  const risks = riskCallouts({
    glucose,
    iob,
    eventualBG,
    whoopRecovery,
    whoopSleep,
    whoopHrv,
    trend,
  });
  if (nsStatus === "down") risks.unshift("Nightscout unreachable — BG/IOB may be missing");
  if (nsStatus === "skipped") risks.unshift("Nightscout cooldown — using last pull window");
  if (whoopStatus === "down") risks.push("WHOOP unreachable");

  const snap: LiveHealthSnap = {
    source: parts.join("+") || "partial",
    live: nsStatus === "ok" || whoopStatus === "ok",
    stale: nsStatus === "down" || nsStatus === "skipped" || whoopStatus === "down",
    glucose,
    direction,
    directionArrow: dirArrow(direction),
    glucoseAt,
    glucoseTrend: trend.slice(-8),
    iob,
    eventualBG,
    loopAt: typeof device?.created_at === "string" ? device.created_at : null,
    whoopRecovery,
    whoopStrain,
    whoopHrv,
    whoopSleep,
    risks: risks.slice(0, 6),
    pulledAt: new Date().toISOString(),
    net: { nightscout: nsStatus, whoop: whoopStatus },
  };
  // On NS skip, prefer prior glucose from memory if current pull lacked NS.
  if (nsStatus === "skipped" && memoryLast?.glucose != null && snap.glucose == null) {
    snap.glucose = memoryLast.glucose;
    snap.direction = memoryLast.direction;
    snap.directionArrow = memoryLast.directionArrow;
    snap.glucoseAt = memoryLast.glucoseAt;
    snap.glucoseTrend = memoryLast.glucoseTrend;
    snap.iob = memoryLast.iob ?? snap.iob;
    snap.eventualBG = memoryLast.eventualBG ?? snap.eventualBG;
    snap.source = [memoryLast.source, whoopStatus === "ok" ? "whoop" : null].filter(Boolean).join("+") || snap.source;
  }
  memoryLast = snap;
  // Never clobber a richer last-good snapshot with a partial cooldown miss.
  const richer =
    snap.glucose != null ||
    !prior ||
    (prior.glucose == null && snap.whoopRecovery != null);
  if (richer) writeDiskCache(snap);
  return snap;
}

/** Async Nightscout + WHOOP pull — does not block the Node event loop. */
export async function pullLiveHealthServerAsync(): Promise<LiveHealthSnap> {
  let entries: unknown = null;
  let devices: unknown = null;
  let nsStatus: "ok" | "down" | "skipped" = "ok";
  const now = Date.now();
  if (now < nsCooldownUntil()) {
    nsStatus = "skipped";
  } else {
    try {
      const [e, d] = await Promise.all([
        curlJsonAsync(`${NS}/api/v1/entries.json?count=12`),
        curlJsonAsync(`${NS}/api/v1/devicestatus.json?count=1`),
      ]);
      entries = e;
      devices = d;
      setNsCooldown(0);
    } catch (e) {
      nsStatus = "down";
      setNsCooldown(now + NS_COOLDOWN_MS, e instanceof Error ? e.message : String(e));
    }
  }
  const whoop = await whoopLiveAsync();
  const snap = assemble(entries, devices, whoop, nsStatus);
  if (nsStatus !== "ok" && g.__westNsLastErr) {
    snap.error = `nightscout: ${g.__westNsLastErr}`;
  }
  return snap;
}

/** Sync fallback for scripts/tests — blocks the event loop; prefer async/deduped in routes. */
export function pullLiveHealthServerSync(): LiveHealthSnap {
  let entries: unknown = null;
  let devices: unknown = null;
  let nsStatus: "ok" | "down" | "skipped" = "ok";
  const now = Date.now();
  if (now < nsCooldownUntil()) {
    nsStatus = "skipped";
  } else {
    try {
      const er = spawnSync(
        "curl",
        ["-sS", "-A", "Mozilla/5.0", "-H", "Accept: application/json", "--max-time", "12", `${NS}/api/v1/entries.json?count=12`],
        { encoding: "utf8", timeout: 15000 }
      );
      const dr = spawnSync(
        "curl",
        ["-sS", "-A", "Mozilla/5.0", "-H", "Accept: application/json", "--max-time", "12", `${NS}/api/v1/devicestatus.json?count=1`],
        { encoding: "utf8", timeout: 15000 }
      );
      if (er.status !== 0 || dr.status !== 0) throw new Error("ns curl failed");
      entries = JSON.parse(er.stdout);
      devices = JSON.parse(dr.stdout);
      setNsCooldown(0);
    } catch (e) {
      nsStatus = "down";
      setNsCooldown(now + NS_COOLDOWN_MS, e instanceof Error ? e.message : String(e));
    }
  }
  let whoop: Record<string, number | null> | null = null;
  try {
    const r = spawnSync("python3", ["-c", WHOOP_SCRIPT], { encoding: "utf8", timeout: 25000 });
    if (r.status === 0) whoop = JSON.parse(r.stdout.trim());
  } catch {
    whoop = null;
  }
  return assemble(entries, devices, whoop, nsStatus);
}

export function pullLiveHealthServer(): LiveHealthSnap {
  return pullLiveHealthServerSync();
}

/** In-flight dedupe so N HUD clients share one Nightscout/WHOOP pull. */
export function pullLiveHealthServerDeduped(): Promise<LiveHealthSnap> {
  return inflightDedupe("live-health", () => pullLiveHealthServerAsync());
}

import fs from "node:fs";
import path from "node:path";
import { TIME_ZONE } from "../../obsidian-v2/shared/timezone.mjs";
import type { Metric, VaultState } from "./vault";
import type { LiveHealth } from "./liveHealth";

export type FeedItem = {
  id: string;
  label: string;
  detail?: string;
  when?: string;
  urgency: "now" | "soon" | "watch" | "ok";
};

export type BankRow = {
  id: string;
  label: string;
  value: string;
  age: string;
  stale: boolean;
  urgency: "now" | "soon" | "watch" | "ok";
};

export type ScoreRow = { course: string; score: string; flag?: string };

export type WestFeeds = {
  banks: BankRow[];
  calendar: FeedItem[];
  messages: FeedItem[];
  canvas: FeedItem[];
  onedrive: FeedItem[];
  brain: {
    who: string;
    scores: ScoreRow[];
    flag: string;
    updated: string;
  };
  threat: { level: "green" | "amber" | "red"; score: number; label: string };
  westSays: {
    headline: string;
    risks: string[];
    next: string[];
    why: string;
    source: "rules" | "ollama+rules";
    model?: string;
  };
  pulledAt: string;
  net?: {
    nightscout: string;
    whoop: string;
    vault: "ok" | "down";
    onedrive: "ok" | "missing";
    localOnly: string[];
  };
};

const WEST = "/Users/evanwamstad/west";
const CANVAS_DAILY = path.join(WEST, "Areas/School/VT/Undergrad/Fall 2026/Canvas Daily.md");
const NOW_NOTE = path.join(WEST, "Resources/AI System/AI Context - Now.md");
const ONEDRIVE_VT = "/Users/evanwamstad/Library/CloudStorage/OneDrive-VirginiaTech";
const FALL_2026 = path.join(ONEDRIVE_VT, "Fall 2026");

function chicagoToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(new Date());
}

function ageLabel(ts: string | null | undefined): { label: string; stale: boolean; days: number } {
  if (!ts) return { label: "stale", stale: true, days: 99 };
  const ms = Date.now() - Date.parse(ts);
  if (Number.isNaN(ms)) return { label: "stale", stale: true, days: 99 };
  const days = Math.floor(ms / 86_400_000);
  const m = Math.floor(ms / 60_000);
  let label = "now";
  if (m >= 1 && m < 60) label = `${m}m`;
  else if (m >= 60 && m < 48 * 60) label = `${Math.floor(m / 60)}h`;
  else if (m >= 48 * 60) label = `${days}d`;
  const stale = ms > 13 * 3600 * 1000;
  return { label: stale && label !== "now" ? `stale · ${label}` : label, stale, days };
}

function findMetric(metrics: Metric[], source: string, metric: string): Metric | null {
  return metrics.find((m) => m.source === source && m.metric === metric) ?? null;
}

function money(n: number): string {
  return `$${Math.round(n).toLocaleString("en-US")}`;
}

/** Banks: vault money metrics with honest freshness. */
export function readBanks(metrics: Metric[]): BankRow[] {
  const defs: { source: string; metric: string; label: string; urgentBelowDays?: number }[] = [
    { source: "money", metric: "checking", label: "WF Checking" },
    { source: "money", metric: "card_used", label: "Card used" },
    { source: "money", metric: "min_due", label: "Card min due" },
  ];
  return defs
    .map((d) => {
      const m = findMetric(metrics, d.source, d.metric);
      if (!m) return null;
      const age = ageLabel(m.timestamp);
      let urgency: BankRow["urgency"] = age.stale ? "watch" : "ok";
      if (d.metric === "min_due") urgency = age.days >= 0 ? "now" : urgency;
      if (d.metric === "card_used" && m.value >= 4500) urgency = "soon";
      if (d.metric === "checking" && age.days > 14) urgency = "watch";
      return {
        id: d.metric,
        label: d.label,
        value: money(m.value),
        age: age.label,
        stale: age.stale,
        urgency,
      } satisfies BankRow;
    })
    .filter(Boolean) as BankRow[];
}

type UsageSnap = {
  status?: string;
  checkedAt?: string | null;
  message?: string;
  windows?: { usedPercent: number; windowDurationMins: number; resetsAt?: number | null }[];
};

/** Codex/ChatGPT quota banks — honest age from usage reader. */
export function readUsageBanks(codex: UsageSnap | null, chatgpt?: UsageSnap | null): BankRow[] {
  const rows: BankRow[] = [];
  const pushWindows = (snap: UsageSnap | null | undefined, prefix: string, idPrefix: string) => {
    if (!snap) {
      rows.push({
        id: `${idPrefix}_missing`,
        label: prefix,
        value: "—",
        age: "no reader",
        stale: true,
        urgency: "watch",
      });
      return;
    }
    const age = ageLabel(snap.checkedAt || undefined);
    if (!snap.windows?.length) {
      rows.push({
        id: `${idPrefix}_empty`,
        label: prefix,
        value: snap.status === "ok" ? "0%" : "—",
        age: snap.message ? snap.message.slice(0, 42) : age.label,
        stale: snap.status !== "ok" || age.stale,
        urgency: "watch",
      });
      return;
    }
    for (const w of snap.windows) {
      const label =
        w.windowDurationMins === 300
          ? `${prefix} 5h`
          : w.windowDurationMins === 10080
            ? `${prefix} week`
            : `${prefix} ${w.windowDurationMins}m`;
      const used = Math.round(w.usedPercent);
      let urgency: BankRow["urgency"] = "ok";
      if (used >= 90) urgency = "now";
      else if (used >= 70) urgency = "soon";
      else if (age.stale) urgency = "watch";
      rows.push({
        id: `${idPrefix}_${w.windowDurationMins}`,
        label,
        value: `${used}% used`,
        age: age.label,
        stale: age.stale || snap.status === "stale",
        urgency,
      });
    }
  };
  pushWindows(codex, "Codex", "codex");
  // ChatGPT Plus/Pro quota is the same Codex account meter when signed in via Codex CLI.
  // Only add a separate ChatGPT row when a distinct snap is provided.
  if (chatgpt) pushWindows(chatgpt, "ChatGPT", "chatgpt");
  return rows;
}

/** Calendar: today schedule + focus from daily note. */
export function readCalendar(state: VaultState | null): FeedItem[] {
  const d = state?.daily;
  if (!d) return [{ id: "empty", label: "No daily note", detail: "Run Plan Today", urgency: "watch" }];
  const items: FeedItem[] = d.schedule.map((s, i) => {
    const now = new Date();
    const [hh, mm] = s.time.split(":").map(Number);
    const mins = hh * 60 + mm;
    const nowMin = now.getHours() * 60 + now.getMinutes();
    let urgency: FeedItem["urgency"] = "ok";
    if (d.isToday) {
      if (mins <= nowMin && mins >= nowMin - 30) urgency = "now";
      else if (mins > nowMin && mins <= nowMin + 90) urgency = "soon";
      else if (mins < nowMin) urgency = "watch";
    }
    // Display 12-hour; source schedule stays 24h for urgency math.
    const h12 = (() => {
      let h = hh;
      const ap = h >= 12 ? "PM" : "AM";
      h = h % 12 || 12;
      return `${h}:${String(mm).padStart(2, "0")} ${ap}`;
    })();
    return {
      id: `cal-${i}`,
      label: s.item,
      when: h12,
      detail: d.isToday ? "today" : d.date,
      urgency,
    };
  });
  if (d.focus) {
    items.unshift({
      id: "focus",
      label: d.focus.slice(0, 120),
      detail: "focus",
      urgency: "soon",
    });
  }
  return items.slice(0, 8);
}

/** Messages: inbox-brief / morning TL;DR + inbox bullets (actionable, not a mail client). */
export function readMessages(state: VaultState | null): FeedItem[] {
  const m = state?.morning;
  const out: FeedItem[] = [];
  if (m?.heads?.length) {
    for (let i = 0; i < m.heads.length; i++) {
      const h = m.heads[i];
      const urgent =
        /due|declined|sign-in|nearing|limit|pay|confirm|stuck/i.test(h) ? "now" :
        /school|exam|canvas|fraud/i.test(h) ? "soon" : "watch";
      out.push({ id: `msg-h-${i}`, label: h, detail: "inbox brief", urgency: urgent });
    }
  }
  // Prefer richer bullets from the brief file when inbox[] only has category headers
  const briefPath = m?.rel ? path.join(WEST, m.rel) : null;
  const rich = briefPath ? parseInboxBullets(briefPath) : [];
  for (const b of rich) {
    if (out.some((x) => x.label.includes(b.label.slice(0, 28)))) continue;
    out.push(b);
  }
  if (!out.length) {
    out.push({
      id: "msg-empty",
      label: "No inbox brief today",
      detail: "Queue Inbox Brief from Skills",
      urgency: "watch",
    });
  }
  return out.slice(0, 8);
}

function parseInboxBullets(abs: string): FeedItem[] {
  try {
    const raw = fs.readFileSync(abs, "utf8");
    const section = raw.match(/^## Inbox[^\n]*\r?\n([\s\S]*?)(?=^## |\Z)/m)?.[1] ?? "";
    const items: FeedItem[] = [];
    let bucket = "Inbox";
    for (const line of section.split(/\r?\n/)) {
      const t = line.trim();
      if (!t) continue;
      if (/^\*\*[^*]+\*\*$/.test(t)) {
        bucket = t.replace(/\*/g, "");
        continue;
      }
      if (!/^[-*]\s+/.test(t)) continue;
      const label = t.replace(/^[-*]\s+/, "").replace(/\*\*/g, "").slice(0, 160);
      if (!label) continue;
      const urgency: FeedItem["urgency"] =
        /declined|nearing|limit|sign-in|suspect|pay|due/i.test(label) ? "now" :
        /Canvas|Exam|Fraud|School/i.test(bucket + label) ? "soon" : "watch";
      items.push({ id: `ib-${items.length}`, label, detail: bucket, urgency });
      if (items.length >= 8) break;
    }
    return items;
  } catch {
    return [];
  }
}

/** Canvas: parse Canvas Daily.md (ICS pull already on this Mac). */
export function readCanvas(): FeedItem[] {
  try {
    const raw = fs.readFileSync(CANVAS_DAILY, "utf8");
    const today = chicagoToday();
    const todayShort = new Date().toLocaleDateString("en-US", {
      timeZone: TIME_ZONE,
      weekday: "short",
      month: "short",
      day: "numeric",
    }); // e.g. Wed Dec 2
    const items: FeedItem[] = [];
    let day = "";
    let dayIsToday = false;
    let dayOffset = 0;
    for (const line of raw.split(/\r?\n/)) {
      const h = line.match(/^###\s+(.+)/);
      if (h) {
        day = h[1].trim();
        dayIsToday = day.replace(",", "") === todayShort.replace(",", "") || day.includes(`Dec ${Number(today.slice(8))}`);
        // crude: count ### order from start of upcoming list
        dayOffset = items.length === 0 && !dayIsToday ? dayOffset : dayOffset;
        continue;
      }
      const m = line.match(/^-\s+([^:]+):\s+(.+)\s+\((.+)\)\s*(?:\*\*NEW\*\*)?\s*$/);
      if (!m || !day) continue;
      const course = m[1].trim();
      const title = m[2].replace(/\s+\*\*NEW\*\*/, "").trim();
      const when = m[3].trim();
      const isToday = dayIsToday || /Wed Dec 2/.test(day);
      const urgency: FeedItem["urgency"] = isToday
        ? /1:00|13:00|due|Fraud Simulation Project$/i.test(title + when) ? "now" : "soon"
        : /Final Exam/i.test(title) ? "soon" : "ok";
      items.push({
        id: `cv-${items.length}`,
        label: `${course}: ${title}`,
        when: isToday ? `today · ${when}` : `${day} · ${when}`,
        detail: "Canvas ICS",
        urgency,
      });
      if (items.length >= 10) break;
    }
    if (!items.length) {
      return [{ id: "cv-empty", label: "Canvas Daily empty", detail: "Refresh canvas-daily.py", urgency: "watch" }];
    }
    // Prefer today + next 3 days first (already chronological in file)
    return items;
  } catch {
    return [{ id: "cv-miss", label: "Canvas Daily.md missing", detail: CANVAS_DAILY, urgency: "watch" }];
  }
}

/** OneDrive VT: recent school files under Fall 2026 (+ root fraud deck). */
export function readOneDrive(): FeedItem[] {
  const roots = [FALL_2026, ONEDRIVE_VT];
  const files: { name: string; full: string; mtime: number; course: string }[] = [];
  const walk = (dir: string, depth: number, courseHint: string) => {
    if (depth > 3) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        const course =
          /Forensic/i.test(e.name) ? "Forensic" :
          /Cost/i.test(e.name) ? "Cost" :
          /Advanced Financial|Advanced -|Advanced$/i.test(e.name) ? "Advanced" :
          /Analytics/i.test(e.name) ? "Analytics" :
          /BLaw|Business Law/i.test(e.name) ? "BLaw" :
          courseHint;
        walk(full, depth + 1, course);
      } else if (/\.(docx?|pptx?|xlsx?|pdf|md)$/i.test(e.name)) {
        try {
          const st = fs.statSync(full);
          files.push({ name: e.name, full, mtime: st.mtimeMs, course: courseHint || "OneDrive" });
        } catch {
          /* skip */
        }
      }
    }
  };
  for (const r of roots) walk(r, 0, "");
  files.sort((a, b) => b.mtime - a.mtime);
  const seen = new Set<string>();
  const out: FeedItem[] = [];
  for (const f of files) {
    if (seen.has(f.name)) continue;
    seen.add(f.name);
    const ageH = (Date.now() - f.mtime) / 3_600_000;
    const urgency: FeedItem["urgency"] =
      /Fraud Simulation/i.test(f.name) && ageH < 48 ? "now" :
      ageH < 24 ? "soon" :
      ageH < 72 ? "watch" : "ok";
    const when =
      ageH < 1 ? "just now" :
      ageH < 24 ? `${Math.round(ageH)}h ago` :
      `${Math.round(ageH / 24)}d ago`;
    out.push({
      id: `od-${out.length}`,
      label: f.name.replace(/\.[^.]+$/, ""),
      when,
      detail: f.course,
      urgency,
    });
    if (out.length >= 6) break;
  }
  if (!out.length) {
    return [{ id: "od-miss", label: "OneDrive VT not mounted", detail: ONEDRIVE_VT, urgency: "watch" }];
  }
  return out;
}

export type IntelInput = {
  live: LiveHealth | null;
  state: VaultState | null;
  banks: BankRow[];
  calendar: FeedItem[];
  messages: FeedItem[];
  canvas: FeedItem[];
  onedrive: FeedItem[];
};

/** Deterministic West judgment — always available; Ollama can refine later. */
export function buildWestSays(input: IntelInput): WestFeeds["westSays"] {
  const risks: string[] = [];
  const next: string[] = [];
  const live = input.live;
  const daily = input.state?.daily;

  if (live?.glucose != null) {
    if (live.glucose >= 250) risks.push(`BG ${Math.round(live.glucose)} high — treat / watch`);
    else if (live.glucose >= 180) risks.push(`BG ${Math.round(live.glucose)} elevated`);
    else if (live.glucose < 70) risks.push(`BG ${Math.round(live.glucose)} low — treat now`);
  }
  if (live?.whoopRecovery != null && live.whoopRecovery < 34) {
    risks.push(`WHOOP recovery ${Math.round(live.whoopRecovery)}% — red day, protect finals focus`);
  }
  if (live?.whoopSleep != null && live.whoopSleep < 50) {
    risks.push(`Sleep performance ${Math.round(live.whoopSleep)}% — expect fog`);
  }
  if (live?.iob != null && Math.abs(live.iob) > 2) {
    risks.push(`IOB ${live.iob.toFixed(2)}U — insulin on board`);
  }

  const minDue = input.banks.find((b) => b.id === "min_due");
  if (minDue) risks.push(`Card min ${minDue.value} — due today (confirm paid)`);

  const fraud = input.canvas.find((c) => /Fraud Simulation Project$/i.test(c.label) && /today/i.test(c.when || ""));
  if (fraud) {
    risks.push("Forensic Fraud Sim due 1:00pm today");
    next.push("Submit Fraud Simulation Project");
  }

  const calNow = input.calendar.filter((c) => c.urgency === "now" || c.urgency === "soon").slice(0, 2);
  for (const c of calNow) {
    if (c.id === "focus") continue;
    next.push(c.when ? `${c.when} ${c.label}` : c.label);
  }

  const msgNow = input.messages.filter((m) => m.urgency === "now").slice(0, 2);
  for (const m of msgNow) next.push(`Msg: ${m.label.slice(0, 72)}`);

  const odHot = input.onedrive.find((o) => o.urgency === "now" || /Fraud Simulation/i.test(o.label));
  if (odHot) next.push(`OneDrive: ${odHot.label}`);

  if (daily?.top3?.length) {
    for (const p of daily.top3.filter((t) => !t.done).slice(0, 2)) {
      if (!next.some((n) => n.includes(p.text.slice(0, 24)))) next.push(p.text);
    }
  }

  if (!risks.length) risks.push("No acute BG/money alarms in live feeds");
  if (!next.length) next.push(daily?.focus || "Stay on Plan Today block");

  const bg = live?.glucose != null ? `BG ${Math.round(live.glucose)} ${live.direction || ""}`.trim() : "BG —";
  const rec = live?.whoopRecovery != null ? `REC ${Math.round(live.whoopRecovery)}%` : "REC —";
  const headline = fraud
    ? `Fraud Sim due 1pm · ${bg} · ${rec}`
    : `${bg} · ${rec} · ${minDue ? `min ${minDue.value}` : "money watch"}`;

  const why = [
    live?.live ? "Nightscout+WHOOP live" : "live health offline",
    input.canvas.length ? "Canvas Daily ICS" : null,
    input.messages.length ? "inbox brief" : null,
    input.onedrive.length ? "OneDrive VT" : null,
    daily?.isToday ? `daily ${daily.date}` : "daily note stale",
  ]
    .filter(Boolean)
    .join(" · ");

  return {
    headline,
    risks: risks.slice(0, 4),
    next: next.slice(0, 4),
    why,
    source: "rules",
  };
}

/** Second-brain slice from AI Context - Now (grades + flag). */
export function readBrain(): WestFeeds["brain"] {
  try {
    const raw = fs.readFileSync(NOW_NOTE, "utf8");
    const updated = raw.match(/^updated:\s*(.+)$/m)?.[1]?.trim() || "";
    const who =
      raw.match(/^Evan Wamstad[^\n]*/m)?.[0]?.slice(0, 140) ||
      "Evan · VT accounting · T1D · West hub";
    const scores: ScoreRow[] = [];
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\|\s*([^|]+?)\s*\|\s*\d+\s*\|\s*([^|]+?)\s*\|/);
      if (!m) continue;
      const course = m[1].replace(/\(.*?\)/g, "").trim();
      if (/^Course$/i.test(course) || /^---/.test(course)) continue;
      scores.push({ course: course.split("(")[0].trim().slice(0, 28), score: m[2].trim() });
    }
    const flag =
      raw.match(/\*\*Flag:\*\*\s*([^\n]+)/)?.[1]?.trim().slice(0, 180) ||
      raw.match(/\*\*Watch:\*\*\s*([^\n]+)/)?.[1]?.trim().slice(0, 180) ||
      "";
    return { who, scores: scores.slice(0, 6), flag, updated };
  } catch {
    return { who: "West vault offline", scores: [], flag: "", updated: "" };
  }
}

export function threatLevel(input: {
  live: LiveHealth | null;
  westSays: WestFeeds["westSays"];
  canvas: FeedItem[];
}): WestFeeds["threat"] {
  let score = 0;
  const risks = input.westSays.risks.length;
  score += Math.min(40, risks * 12);
  if (input.live?.glucose != null && (input.live.glucose >= 250 || input.live.glucose < 70)) score += 30;
  else if (input.live?.glucose != null && input.live.glucose >= 180) score += 12;
  if (input.live?.whoopRecovery != null && input.live.whoopRecovery < 34) score += 18;
  if (input.canvas.some((c) => c.urgency === "now")) score += 20;
  score = Math.min(100, score);
  const level = score >= 55 ? "red" : score >= 28 ? "amber" : "green";
  const label =
    level === "red" ? "THREAT · ACT" : level === "amber" ? "PRESSURE · FOCUS" : "STABLE · HOLD";
  return { level, score, label };
}

export function collectWestFeeds(
  state: VaultState | null,
  live: LiveHealth | null,
  usage?: { codex?: UsageSnap | null; chatgpt?: UsageSnap | null },
  opts?: { westSays?: WestFeeds["westSays"] }
): WestFeeds {
  const money = readBanks(state?.metrics || []);
  const usageBanks = readUsageBanks(usage?.codex ?? null, usage?.chatgpt);
  const banks = [...usageBanks, ...money];
  const calendar = readCalendar(state);
  const messages = readMessages(state);
  const canvas = readCanvas();
  const onedrive = readOneDrive();
  const brain = readBrain();
  const westSays =
    opts?.westSays ||
    buildWestSays({ live, state, banks: money, calendar, messages, canvas, onedrive });
  const threat = threatLevel({ live, westSays, canvas });
  const liveNet = (live as { net?: { nightscout?: string; whoop?: string } } | null)?.net;
  const net = {
    nightscout: liveNet?.nightscout || (live?.live ? "ok" : "down"),
    whoop: liveNet?.whoop || (live?.whoopRecovery != null ? "ok" : "down"),
    vault: fs.existsSync(WEST) ? ("ok" as const) : ("down" as const),
    onedrive: fs.existsSync(ONEDRIVE_VT) ? ("ok" as const) : ("missing" as const),
    localOnly: ["vault", "whisper", "kokoro", "ollama", "bridge", "hud"],
  };
  return {
    banks,
    calendar,
    messages,
    canvas,
    onedrive,
    brain,
    threat,
    westSays,
    pulledAt: new Date().toISOString(),
    net,
  };
}

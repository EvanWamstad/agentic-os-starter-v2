import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { TIME_ZONE } from "../../obsidian-v2/shared/timezone.mjs";
import { fmtClock12 } from "./time12";
import type { LiveHealth } from "./liveHealth";
import type { VaultState } from "./vault";
import { invalidateVaultSnapshot } from "./vault";
import {
  collectWestFeeds,
  type FeedItem,
  type WestFeeds,
} from "./westFeeds";

export type TodayPriority = {
  rank: number;
  title: string;
  why: string;
  source: string;
  when?: string;
};

export type TodayPrioritiesSnap = {
  items: TodayPriority[];
  pulledAt: string;
  model?: string;
  source: "rules" | "ollama+rules" | "cache";
  vaultWritten: boolean;
  vaultPath: string;
  needsCreds?: string | null;
  fingerprint: string;
};

const DEFAULT_WEST = "/Users/evanwamstad/west";
const OLLAMA = process.env.WEST_OLLAMA_URL || "http://127.0.0.1:11434";
const MODEL =
  process.env.WEST_OLLAMA_TOP5_MODEL ||
  process.env.WEST_OLLAMA_WEST_SAYS_MODEL ||
  "qwen3:4b";
const TIMEOUT_MS = Number(process.env.WEST_OLLAMA_TOP5_MS || 4500);
/** Short TTL — vault edits must show up quickly; never cache forever. */
const CACHE_TTL_MS = Number(process.env.WEST_TOP5_TTL_MS || 20_000);

let cache: { at: number; key: string; value: TodayPrioritiesSnap } | null = null;

function chicagoToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(new Date());
}

function safeRead(abs: string, max = 6000): string {
  try {
    if (!fs.existsSync(abs)) return "";
    return fs.readFileSync(abs, "utf8").slice(0, max);
  } catch {
    return "";
  }
}

function scrubSecrets(text: string): string {
  return text
    .replace(/\bsk-[a-zA-Z0-9_-]{10,}\b/g, "[redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._-]{8,}\b/gi, "Bearer [redacted]")
    .replace(/\b(api[_-]?key|token|password|secret)\s*[:=]\s*\S+/gi, "$1=[redacted]");
}

function clip(s: string, n: number): string {
  const t = scrubSecrets(s).replace(/\s+/g, " ").trim();
  return t.length <= n ? t : `${t.slice(0, n - 1)}…`;
}

function mtimeKey(files: string[]): string {
  return files
    .map((f) => {
      try {
        return `${path.basename(f)}:${Math.floor(fs.statSync(f).mtimeMs)}`;
      } catch {
        return `${path.basename(f)}:0`;
      }
    })
    .join("|");
}

function contextPaths(west: string) {
  const today = chicagoToday();
  return {
    daily: path.join(west, "daily-notes", `${today}.md`),
    about: path.join(west, "Resources/AI System/About Evan.md"),
    aboutAlt: path.join(west, "system/v2/about-me.md"),
    playbook: path.join(west, "Resources/AI System/Evan Decision Playbook.md"),
    inbox: path.join(west, "Inbox/Inbox.md"),
    now: path.join(west, "Resources/AI System/AI Context - Now.md"),
    canvas: path.join(west, "Areas/School/VT/Undergrad/Fall 2026/Canvas Daily.md"),
  };
}

function gatherVaultContext(west: string) {
  const paths = contextPaths(west);
  const files = [
    paths.daily,
    paths.about,
    paths.aboutAlt,
    paths.playbook,
    paths.inbox,
    paths.now,
    paths.canvas,
  ];
  const fingerprint = mtimeKey(files);
  const chunks = [
    `DATE ${chicagoToday()}`,
    `DAILY\n${safeRead(paths.daily, 4500)}`,
    `ABOUT\n${safeRead(paths.about, 1800) || safeRead(paths.aboutAlt, 1200)}`,
    `PLAYBOOK\n${safeRead(paths.playbook, 2200)}`,
    `INBOX\n${safeRead(paths.inbox, 1800)}`,
    `NOW\n${safeRead(paths.now, 2200)}`,
    `CANVAS\n${safeRead(paths.canvas, 2200)}`,
  ];
  return {
    text: scrubSecrets(chunks.join("\n\n")).slice(0, 14_000),
    fingerprint,
    paths,
  };
}

function feedLines(label: string, items: FeedItem[], n = 5): string {
  if (!items.length) return `${label}: (none)`;
  return `${label}:\n${items
    .slice(0, n)
    .map(
      (i) =>
        `- ${i.label}${i.when ? ` @ ${i.when}` : ""}${i.detail ? ` (${i.detail})` : ""} [${i.urgency}]`
    )
    .join("\n")}`;
}

function healthLines(live: LiveHealth | null): string {
  if (!live) return "HEALTH: offline";
  const parts = [
    live.glucose != null
      ? `BG ${Math.round(live.glucose)}${live.direction ? ` ${live.direction}` : ""}`
      : null,
    live.whoopRecovery != null ? `REC ${Math.round(live.whoopRecovery)}%` : null,
    live.whoopSleep != null ? `SLEEP ${Math.round(live.whoopSleep)}%` : null,
    live.iob != null ? `IOB ${live.iob.toFixed(2)}U` : null,
    ...(live.risks || []).slice(0, 4),
  ].filter(Boolean);
  return `HEALTH: ${parts.join(" · ") || "no readings"}`;
}

function rulesTop5(
  feeds: WestFeeds,
  live: LiveHealth | null,
  state: VaultState | null
): TodayPriority[] {
  const scored: {
    title: string;
    why: string;
    source: string;
    when?: string;
    score: number;
  }[] = [];
  const push = (
    title: string,
    why: string,
    source: string,
    score: number,
    when?: string
  ) => {
    const t = clip(title, 90);
    if (!t || scored.some((s) => s.title.slice(0, 28) === t.slice(0, 28))) return;
    scored.push({
      title: t,
      why: clip(why, 140),
      source: clip(source, 48),
      score,
      when,
    });
  };

  for (const r of live?.risks || []) {
    push(r, "Live body risk from NS / Trio / WHOOP", "health-live", 100);
  }
  if (live?.glucose != null && (live.glucose < 70 || live.glucose >= 250)) {
    push(
      live.glucose < 70
        ? `Treat low BG (${Math.round(live.glucose)})`
        : `Address high BG (${Math.round(live.glucose)})`,
      "Glucose outside safe band",
      "nightscout",
      98
    );
  }
  if (live?.whoopRecovery != null && live.whoopRecovery < 34) {
    push(
      `Protect focus — WHOOP recovery ${Math.round(live.whoopRecovery)}%`,
      "Red recovery day",
      "whoop",
      70
    );
  }

  for (const c of feeds.canvas.filter((x) => x.urgency === "now" || x.urgency === "soon")) {
    push(
      c.label,
      c.detail || "Canvas / ICS due window",
      "canvas-ics",
      c.urgency === "now" ? 95 : 80,
      c.when
    );
  }
  for (const c of feeds.calendar.filter(
    (x) => x.id !== "focus" && (x.urgency === "now" || x.urgency === "soon")
  )) {
    push(c.label, "On today's schedule", "calendar", c.urgency === "now" ? 88 : 72, c.when);
  }
  for (const m of feeds.messages.filter((x) => x.urgency === "now" || x.urgency === "soon")) {
    push(m.label, m.detail || "Inbox brief", "inbox-brief", m.urgency === "now" ? 85 : 60);
  }
  for (const b of feeds.banks.filter((x) => x.urgency === "now" || x.urgency === "soon")) {
    push(
      `${b.label}: ${b.value}`,
      b.stale ? `Stale ${b.age}` : "Money watch",
      "banks",
      b.urgency === "now" ? 90 : 65
    );
  }
  for (const p of state?.daily?.top3?.filter((t) => !t.done) || []) {
    push(p.text, "Daily note Top 3", "daily-note", 78);
  }
  for (const n of feeds.westSays.next) {
    push(n, feeds.westSays.headline || "West says", "west-says", 55);
  }
  if (state?.daily?.focus) {
    push(state.daily.focus, "Current focus", "daily-note", 50);
  }

  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, 5);
  while (top.length < 5) {
    top.push({
      title: `Hold Plan Today block ${top.length + 1}`,
      why: "Insufficient live signals — keep runway",
      source: "fallback",
      score: 1,
    });
  }
  return top.map((t, i) => ({
    rank: i + 1,
    title: t.title,
    why: t.why,
    source: t.source,
    when: t.when,
  }));
}

function parseOllamaTop5(raw: string): TodayPriority[] | null {
  const text = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```(?:json)?/gi, "")
    .replace(/```/g, "")
    .trim();
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start < 0 || end <= start) return null;
  try {
    const arr = JSON.parse(text.slice(start, end + 1)) as unknown;
    if (!Array.isArray(arr)) return null;
    const items: TodayPriority[] = [];
    for (let i = 0; i < arr.length && items.length < 5; i++) {
      const row = arr[i] as Partial<TodayPriority>;
      const title = typeof row.title === "string" ? clip(row.title, 90) : "";
      if (!title) continue;
      items.push({
        rank: items.length + 1,
        title,
        why: typeof row.why === "string" ? clip(row.why, 140) : "AI priority",
        source: typeof row.source === "string" ? clip(row.source, 48) : "ollama",
        when: typeof row.when === "string" ? clip(row.when, 32) : undefined,
      });
    }
    return items.length === 5 ? items : null;
  } catch {
    return null;
  }
}

function ollamaReachable(): boolean {
  const r = spawnSync(
    "curl",
    [
      "-sS",
      "-o",
      "/dev/null",
      "-w",
      "%{http_code}",
      "--max-time",
      "1",
      "--connect-timeout",
      "1",
      `${OLLAMA}/api/tags`,
    ],
    { encoding: "utf8", timeout: 1500, killSignal: "SIGKILL" }
  );
  return r.status === 0 && String(r.stdout || "").trim() === "200";
}

function callOllamaTop5(context: string, seed: TodayPriority[]): TodayPriority[] | null {
  const prompt = [
    "/no_think",
    "You are West. Pick exactly 5 high-priority todos for Evan today.",
    "Use only facts in CONTEXT. Do not invent numbers, emails, or secrets.",
    'Return JSON array only: [{"rank":1,"title":"...","why":"...","source":"...","when":"optional 12h time"}]',
    "title <= 90 chars. Prefer school/health/money urgency. Exactly 5 items.",
    "SEED_RULES (may reorder/refine, keep true facts):",
    JSON.stringify(seed),
    "CONTEXT:",
    context.slice(0, 10_000),
  ].join("\n");

  const body = JSON.stringify({
    model: MODEL,
    stream: false,
    keep_alive: "10m",
    think: false,
    options: { temperature: 0.15, num_predict: 420 },
    prompt,
  });
  const maxSec = Math.max(1, Math.ceil(TIMEOUT_MS / 1000));
  const r = spawnSync(
    "curl",
    [
      "-sS",
      "-X",
      "POST",
      `${OLLAMA}/api/generate`,
      "-H",
      "Content-Type: application/json",
      "--connect-timeout",
      "1",
      "--max-time",
      String(maxSec),
      "-d",
      body,
    ],
    { encoding: "utf8", timeout: TIMEOUT_MS + 500, killSignal: "SIGKILL" }
  );
  if (r.status !== 0 || !r.stdout) return null;
  try {
    const out = JSON.parse(r.stdout) as { response?: string };
    return parseOllamaTop5(String(out.response || ""));
  } catch {
    return null;
  }
}

/** Upsert `## West Top 5` on today's daily note so Obsidian mirrors HUD. */
export function writeWestTop5ToDaily(
  west: string,
  items: TodayPriority[]
): { ok: boolean; path: string } {
  const file = path.join(west, "daily-notes", `${chicagoToday()}.md`);
  const clock = fmtClock12(new Date());
  const section = [
    "## West Top 5",
    ...items.map((it, i) => {
      const when = it.when ? ` · ${it.when}` : "";
      return `${i + 1}. [ ] ${it.title}${when} — ${it.why} _(src: ${it.source})_`;
    }),
    `_HUD sync · ${clock}_`,
    "",
  ].join("\n");

  try {
    if (!fs.existsSync(path.dirname(file))) fs.mkdirSync(path.dirname(file), { recursive: true });
    let raw = fs.existsSync(file)
      ? fs.readFileSync(file, "utf8")
      : `# ${chicagoToday()}\n\n`;
    const eol = raw.includes("\r\n") ? "\r\n" : "\n";
    const normalized = section.replace(/\n/g, eol);
    const re = /^## West Top 5\r?\n[\s\S]*?(?=^## |\Z)/m;
    if (re.test(raw)) {
      raw = raw.replace(re, normalized + (normalized.endsWith(eol) ? "" : eol));
    } else {
      const insertAfter = raw.match(/^## Top 3 Priorities[\s\S]*?(?=^## |\Z)/m);
      if (insertAfter) {
        const at = (insertAfter.index || 0) + insertAfter[0].length;
        raw = raw.slice(0, at) + eol + normalized + raw.slice(at);
      } else {
        raw = raw.replace(/\s*$/, "") + eol + eol + normalized;
      }
    }
    fs.writeFileSync(file, scrubSecrets(raw), "utf8");
    invalidateVaultSnapshot(west);
    return { ok: true, path: file };
  } catch {
    return { ok: false, path: file };
  }
}

export function buildTodayPriorities(opts: {
  west?: string;
  state: VaultState | null;
  live: LiveHealth | null;
  writeVault?: boolean;
  force?: boolean;
}): TodayPrioritiesSnap {
  const west = opts.west || DEFAULT_WEST;
  const { text: vaultText, fingerprint: vaultFp, paths } = gatherVaultContext(west);
  const feeds = collectWestFeeds(opts.state, opts.live);
  const feedFp = [
    feeds.pulledAt,
    feeds.westSays.headline,
    feeds.canvas.map((c) => c.label).join(";"),
    feeds.calendar.map((c) => c.label).join(";"),
    String(opts.live?.glucose ?? ""),
    String(opts.live?.whoopRecovery ?? ""),
  ].join("|");
  const key = `${vaultFp}::${feedFp.slice(0, 240)}`;
  const now = Date.now();
  if (!opts.force && cache && cache.key === key && now - cache.at < CACHE_TTL_MS) {
    return { ...cache.value, source: "cache", pulledAt: new Date().toISOString() };
  }

  const seed = rulesTop5(feeds, opts.live, opts.state);
  const context = [
    vaultText,
    healthLines(opts.live),
    feedLines("CALENDAR", feeds.calendar),
    feedLines("CANVAS", feeds.canvas),
    feedLines("MESSAGES", feeds.messages),
    feedLines(
      "BANKS",
      feeds.banks.map((b) => ({
        id: b.id,
        label: `${b.label} ${b.value}`,
        detail: b.age,
        urgency: b.urgency,
      }))
    ),
    `WEST_SAYS: ${feeds.westSays.headline} | risks: ${feeds.westSays.risks.join("; ")} | next: ${feeds.westSays.next.join("; ")}`,
  ].join("\n\n");

  let items = seed;
  let source: TodayPrioritiesSnap["source"] = "rules";
  let model: string | undefined;
  const needsCreds: string | null = null;

  if (ollamaReachable()) {
    const refined = callOllamaTop5(context, seed);
    if (refined) {
      items = refined;
      source = "ollama+rules";
      model = MODEL;
    }
  }

  let vaultWritten = false;
  if (opts.writeVault !== false) {
    vaultWritten = writeWestTop5ToDaily(west, items).ok;
  }

  const snap: TodayPrioritiesSnap = {
    items,
    pulledAt: new Date().toISOString(),
    model,
    source,
    vaultWritten,
    vaultPath: paths.daily,
    needsCreds,
    fingerprint: key,
  };
  cache = { at: now, key, value: snap };
  return snap;
}

export function resetTodayPrioritiesCache() {
  cache = null;
}

export function parseTodayPrioritiesForTest(raw: string) {
  return parseOllamaTop5(raw);
}

export function rulesTop5ForTest(
  feeds: WestFeeds,
  live: LiveHealth | null,
  state: VaultState | null
) {
  return rulesTop5(feeds, live, state);
}

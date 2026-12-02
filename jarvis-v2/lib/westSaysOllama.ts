import { spawnSync } from "node:child_process";
import type { WestFeeds } from "./westFeeds";

const OLLAMA = process.env.WEST_OLLAMA_URL || "http://127.0.0.1:11434";
const MODEL = process.env.WEST_OLLAMA_WEST_SAYS_MODEL || "qwen3:4b";
/** Hard cap — feeds route must not stall the phone HUD. */
const TIMEOUT_MS = Number(process.env.WEST_OLLAMA_WEST_SAYS_MS || 2500);
const CACHE_TTL_MS = 45_000;

type Says = WestFeeds["westSays"];

let cache: { at: number; key: string; value: Says } | null = null;
let lastAttemptAt = 0;

function fingerprint(rules: Says): string {
  return `${rules.headline}|${rules.risks.join(";")}|${rules.next.join(";")}`;
}

function ollamaReachable(): boolean {
  const r = spawnSync(
    "curl",
    ["-sS", "-o", "/dev/null", "-w", "%{http_code}", "--max-time", "1", "--connect-timeout", "1", `${OLLAMA}/api/tags`],
    { encoding: "utf8", timeout: 1500, killSignal: "SIGKILL" }
  );
  return r.status === 0 && String(r.stdout || "").trim() === "200";
}

export function parseOllamaSays(raw: string, fallback: Says, model = MODEL): Says | null {
  const text = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```(?:json)?/gi, "")
    .replace(/```/g, "")
    .trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const j = JSON.parse(text.slice(start, end + 1)) as Partial<Says>;
    const headline = typeof j.headline === "string" ? j.headline.trim().slice(0, 120) : "";
    const risks = Array.isArray(j.risks)
      ? j.risks.filter((x): x is string => typeof x === "string").map((s) => s.trim().slice(0, 140)).filter(Boolean).slice(0, 4)
      : [];
    const next = Array.isArray(j.next)
      ? j.next.filter((x): x is string => typeof x === "string").map((s) => s.trim().slice(0, 140)).filter(Boolean).slice(0, 4)
      : [];
    if (!headline) return null;
    return {
      headline,
      risks: risks.length ? risks : fallback.risks,
      next: next.length ? next : fallback.next,
      why: `${fallback.why} · ollama ${model}`,
      source: "ollama+rules",
      model,
    };
  } catch {
    return null;
  }
}

function callOllama(rules: Says): Says | null {
  const prompt = [
    "/no_think",
    "Rewrite this life-OS judgment as JSON only.",
    "Do not invent facts. Keep BG/money/deadline numbers unchanged.",
    'Schema: {"headline":"string","risks":["string"],"next":["string"]}',
    "headline <= 90 chars; risks/next <= 4 items.",
    "Output the JSON object now.",
    JSON.stringify({ headline: rules.headline, risks: rules.risks, next: rules.next }),
  ].join("\n");

  const body = JSON.stringify({
    model: MODEL,
    stream: false,
    keep_alive: "10m",
    // qwen3 thinking can hang — force non-think path when supported
    think: false,
    options: { temperature: 0.1, num_predict: 160 },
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
    { encoding: "utf8", timeout: TIMEOUT_MS + 400, killSignal: "SIGKILL" }
  );
  if (r.status !== 0 || !r.stdout) return null;
  try {
    const out = JSON.parse(r.stdout) as { response?: string };
    return parseOllamaSays(String(out.response || ""), rules);
  } catch {
    return null;
  }
}

/**
 * Local Ollama refine of rule-based West Says.
 * Never blocks feeds long: serves fresh cache, else tries a hard-capped call, else rules.
 */
export function refineWestSaysWithOllama(rules: Says): Says {
  const key = fingerprint(rules);
  const now = Date.now();
  if (cache && cache.key === key && now - cache.at < CACHE_TTL_MS) return cache.value;

  // Cooldown after a miss so N feed polls don't stampede a cold Ollama.
  if (now - lastAttemptAt < 8_000 && !(cache && cache.key === key)) return rules;
  lastAttemptAt = now;

  if (!ollamaReachable()) return rules;
  const refined = callOllama(rules);
  if (!refined) return rules;
  cache = { at: now, key, value: refined };
  return refined;
}

/** Test helper */
export function resetWestSaysOllamaCache() {
  cache = null;
  lastAttemptAt = 0;
}

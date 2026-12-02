import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const SEED = path.join(here, "..", "data", "seed-snapshot.json");
const CACHE =
  process.env.WEST_HEALTH_CACHE ||
  path.join(process.env.HOME || "", ".cache", "west-hud", "live-health-last.json");

function rulesSays(health) {
  const g = health?.glucose;
  const arrow = health?.directionArrow || "";
  const iob = health?.iob;
  const risks = Array.isArray(health?.risks) ? health.risks.slice(0, 4) : [];
  const bgLine =
    typeof g === "number"
      ? `BG ${g}${arrow ? ` ${arrow}` : ""}${typeof iob === "number" ? ` · IOB ${iob}` : ""}`
      : "BG unavailable offline";
  const headline =
    typeof g === "number" && g < 70
      ? `Low risk — ${bgLine}`
      : typeof g === "number" && g > 250
        ? `High — ${bgLine}`
        : `Steady offline — ${bgLine}`;
  return {
    headline,
    risks: risks.length ? risks : ["Offline shell: last-good only"],
    next: ["Check BG on device if treating", "Reconnect Mini for live feeds / Ollama"],
    why: "rules · offline shell",
    source: "rules",
    model: null,
  };
}

function loadJson(file) {
  try {
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** Offline-first snapshot: last-good cache when present, else bundled seed. */
export function loadSnapshot() {
  const seed = loadJson(SEED) || {
    mode: "offline",
    today: [
      { id: "1", text: "Ship Cap HTTPS / Live mic TF", done: false },
      { id: "2", text: "Keep west offline shell alive", done: false },
      { id: "3", text: "Bridge Ollama only when needed", done: false },
    ],
    health: null,
    note: "Bundled seed — no local cache yet.",
  };

  const cached = loadJson(CACHE);
  const health = cached
    ? {
        glucose: cached.glucose ?? null,
        directionArrow: cached.directionArrow || "",
        iob: cached.iob ?? null,
        eventualBG: cached.eventualBG ?? null,
        whoopRecovery: cached.whoopRecovery ?? null,
        whoopStrain: cached.whoopStrain ?? null,
        live: false,
        stale: true,
        source: cached.source || "cache",
        pulledAt: cached.pulledAt || null,
        risks: Array.isArray(cached.risks) ? cached.risks.slice(0, 6) : [],
      }
    : seed.health;

  return {
    mode: "offline",
    at: new Date().toISOString(),
    today: seed.today,
    health,
    westSays: rulesSays(health || seed.health),
    bridge: {
      ollamaUrl: process.env.WEST_OLLAMA_URL || "http://127.0.0.1:11434",
      role: "Mini local models only — shell runs without it",
    },
    note: cached
      ? "Last-good health from Mini cache · shell is disconnected-capable"
      : seed.note || "Seed snapshot",
  };
}

import { spawnSync } from "node:child_process";

export const OLLAMA = process.env.WEST_OLLAMA_URL || "http://127.0.0.1:11434";
export const DEFAULT_MODEL = process.env.WEST_OLLAMA_CHAT_MODEL || "qwen3:4b";

export function scrub(text) {
  return String(text || "")
    .replace(/\bsk-[a-zA-Z0-9_-]{10,}\b/g, "[redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._-]{8,}\b/gi, "Bearer [redacted]")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim();
}

function curl(args, timeoutMs) {
  return spawnSync("curl", args, {
    encoding: "utf8",
    timeout: timeoutMs,
    killSignal: "SIGKILL",
  });
}

export function listModels() {
  const r = curl(
    ["-sS", "--max-time", "2", "--connect-timeout", "1", `${OLLAMA}/api/tags`],
    2500
  );
  if (r.status !== 0 || !r.stdout) {
    return { ok: false, models: [], error: "Ollama offline on Mini (:11434)" };
  }
  try {
    const j = JSON.parse(r.stdout);
    const models = (j.models || [])
      .map((m) => m.name || "")
      .filter(Boolean)
      .filter((n) => !/embed/i.test(n))
      .slice(0, 12);
    return { ok: true, models, defaultModel: DEFAULT_MODEL };
  } catch {
    return { ok: false, models: [], error: "Ollama tags unreadable" };
  }
}

export function generate({ prompt, model = DEFAULT_MODEL, timeoutMs = 12_000 }) {
  const maxSec = Math.max(2, Math.ceil(timeoutMs / 1000));
  const payload = JSON.stringify({
    model,
    stream: false,
    keep_alive: "10m",
    think: false,
    options: { temperature: 0.3, num_predict: 280 },
    prompt,
  });
  const r = curl(
    [
      "-sS",
      "-X",
      "POST",
      `${OLLAMA}/api/generate`,
      "-H",
      "Content-Type: application/json",
      "--connect-timeout",
      "2",
      "--max-time",
      String(maxSec),
      "-d",
      payload,
    ],
    timeoutMs + 800
  );
  if (r.status !== 0 || !r.stdout) {
    return { ok: false, error: "Ollama generate failed — is ollama running?" };
  }
  try {
    const out = JSON.parse(r.stdout);
    if (out.error) return { ok: false, error: scrub(String(out.error)) };
    const reply = scrub(String(out.response || "")).slice(0, 4000);
    if (!reply) return { ok: false, error: "Empty Ollama reply" };
    return { ok: true, reply, model, source: "ollama" };
  } catch {
    return { ok: false, error: "Ollama response unreadable" };
  }
}

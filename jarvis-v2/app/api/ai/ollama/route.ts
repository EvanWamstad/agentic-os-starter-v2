import { spawnSync } from "node:child_process";

export const dynamic = "force-dynamic";

const OLLAMA = process.env.WEST_OLLAMA_URL || "http://127.0.0.1:11434";
const DEFAULT_MODEL = process.env.WEST_OLLAMA_CHAT_MODEL || "qwen3:4b";
const TIMEOUT_MS = Number(process.env.WEST_OLLAMA_CHAT_MS || 12_000);

function scrub(text: string): string {
  return text
    .replace(/\bsk-[a-zA-Z0-9_-]{10,}\b/g, "[redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._-]{8,}\b/gi, "Bearer [redacted]")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim();
}

export async function GET() {
  const r = spawnSync(
    "curl",
    ["-sS", "--max-time", "2", "--connect-timeout", "1", `${OLLAMA}/api/tags`],
    { encoding: "utf8", timeout: 2500, killSignal: "SIGKILL" }
  );
  if (r.status !== 0 || !r.stdout) {
    return Response.json(
      { ok: false, models: [], error: "Ollama offline on Mac mini (:11434)" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
  try {
    const j = JSON.parse(r.stdout) as { models?: { name?: string }[] };
    const models = (j.models || [])
      .map((m) => m.name || "")
      .filter(Boolean)
      .filter((n) => !/embed/i.test(n))
      .slice(0, 12);
    return Response.json(
      { ok: true, models, defaultModel: DEFAULT_MODEL },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return Response.json(
      { ok: false, models: [], error: "Ollama tags unreadable" },
      { status: 503 }
    );
  }
}

export async function POST(request: Request) {
  let body: { message?: string; model?: string; history?: { role: string; content: string }[] };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const message = String(body.message || "").trim().slice(0, 4000);
  if (!message) return Response.json({ error: "Empty message" }, { status: 400 });
  const model = String(body.model || DEFAULT_MODEL).slice(0, 80);
  const history = Array.isArray(body.history)
    ? body.history
        .filter((h) => h && typeof h.content === "string")
        .slice(-8)
        .map((h) => `${h.role === "assistant" ? "West" : "Evan"}: ${String(h.content).slice(0, 500)}`)
        .join("\n")
    : "";

  const prompt = [
    "/no_think",
    "You are West's local Ollama brain on Evan's Mac mini. Short, direct, no secrets.",
    history ? `Recent:\n${history}` : "",
    `Evan: ${message}`,
    "West:",
  ]
    .filter(Boolean)
    .join("\n");

  const payload = JSON.stringify({
    model,
    stream: false,
    keep_alive: "10m",
    think: false,
    options: { temperature: 0.3, num_predict: 280 },
    prompt,
  });
  const maxSec = Math.max(2, Math.ceil(TIMEOUT_MS / 1000));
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
      "2",
      "--max-time",
      String(maxSec),
      "-d",
      payload,
    ],
    { encoding: "utf8", timeout: TIMEOUT_MS + 800, killSignal: "SIGKILL" }
  );
  if (r.status !== 0 || !r.stdout) {
    return Response.json(
      {
        error: "Ollama generate failed — is ollama running? No cloud key needed for local models.",
        needsCreds: null,
      },
      { status: 503 }
    );
  }
  try {
    const out = JSON.parse(r.stdout) as { response?: string; error?: string };
    if (out.error) {
      return Response.json({ error: scrub(String(out.error)) }, { status: 502 });
    }
    const reply = scrub(String(out.response || "")).slice(0, 4000);
    if (!reply) return Response.json({ error: "Empty Ollama reply" }, { status: 502 });
    return Response.json(
      { reply, model, source: "ollama" },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return Response.json({ error: "Ollama response unreadable" }, { status: 502 });
  }
}

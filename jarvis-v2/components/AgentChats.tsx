"use client";

import { memo, useEffect, useRef, useState } from "react";
import { voice } from "@/lib/voiceClient";
import type { CoreMode } from "./GraphCore";
import { liveToggleLabel } from "../../obsidian-v2/shared/live-controls";
import type { LiveSnapshot } from "../../obsidian-v2/shared/live-session";
import { voicePrefs } from "@/lib/voiceClient";

type AgentId = "west-claude" | "codex" | "ollama" | "live";

type ChatMsg = { id: string; role: "evan" | "agent" | "sys"; text: string; at: number };

type AgentDef = {
  id: AgentId;
  name: string;
  blurb: string;
  driver: string;
};

const AGENTS: AgentDef[] = [
  {
    id: "west-claude",
    name: "West",
    blurb: "Claude driver · primary",
    driver: "claude",
  },
  {
    id: "codex",
    name: "Codex",
    blurb: "OpenAI Codex via AOS",
    driver: "codex",
  },
  {
    id: "ollama",
    name: "Ollama",
    blurb: "Local Mac mini models",
    driver: "ollama",
  },
  {
    id: "live",
    name: "Live",
    blurb: "OpenAI realtime call",
    driver: "live",
  },
];

function newId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

const AgentChats = memo(function AgentChats({
  provider,
  voiceMode,
  call,
  voiceMessage,
  ensuring,
  onEnsureClaude,
  onEnsureCodex,
}: {
  provider: "claude" | "codex";
  voiceMode: CoreMode;
  call: LiveSnapshot;
  voiceMessage: string;
  ensuring: boolean;
  onEnsureClaude: () => Promise<boolean>;
  onEnsureCodex: () => Promise<boolean>;
}) {
  const [active, setActive] = useState<AgentId>("west-claude");
  const [histories, setHistories] = useState<Record<AgentId, ChatMsg[]>>({
    "west-claude": [],
    codex: [],
    ollama: [],
    live: [],
  });
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [ollamaOk, setOllamaOk] = useState<boolean | null>(null);
  const [ollamaModel, setOllamaModel] = useState("qwen3:4b");
  const [credsHint, setCredsHint] = useState("");
  const threadRef = useRef<HTMLDivElement>(null);
  const lastVoiceMsg = useRef("");

  useEffect(() => {
    void fetch("/api/ai/ollama", { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        setOllamaOk(!!d.ok);
        if (d.defaultModel) setOllamaModel(d.defaultModel);
      })
      .catch(() => setOllamaOk(false));
  }, []);

  // Capture bridge/voice replies into the active AOS agent thread.
  useEffect(() => {
    if (!voiceMessage || voiceMessage === lastVoiceMsg.current) return;
    lastVoiceMsg.current = voiceMessage;
    const target: AgentId =
      provider === "codex" ? "codex" : active === "live" ? "live" : "west-claude";
    setHistories((h) => ({
      ...h,
      [target]: [
        ...h[target],
        { id: newId(), role: "agent", text: voiceMessage, at: Date.now() },
      ].slice(-40),
    }));
  }, [voiceMessage, provider, active]);

  useEffect(() => {
    const el = threadRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [histories, active, busy]);

  const push = (agent: AgentId, msg: Omit<ChatMsg, "id" | "at">) => {
    setHistories((h) => ({
      ...h,
      [agent]: [...h[agent], { ...msg, id: newId(), at: Date.now() }].slice(-40),
    }));
  };

  const send = async () => {
    const text = draft.trim();
    if (!text || busy || ensuring) return;
    setDraft("");
    setCredsHint("");
    push(active, { role: "evan", text });

    if (active === "ollama") {
      setBusy(true);
      try {
        const res = await fetch("/api/ai/ollama", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: text,
            model: ollamaModel,
            history: histories.ollama.map((m) => ({
              role: m.role === "evan" ? "user" : "assistant",
              content: m.text,
            })),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          push(active, {
            role: "sys",
            text: data.error || "Ollama unavailable on :11434",
          });
          setOllamaOk(false);
        } else {
          push(active, { role: "agent", text: String(data.reply || "") });
          setOllamaOk(true);
        }
      } catch (e) {
        push(active, {
          role: "sys",
          text: e instanceof Error ? e.message : "Ollama offline",
        });
      } finally {
        setBusy(false);
      }
      return;
    }

    if (active === "live") {
      const prefs = voicePrefs.getSnapshot().prefs;
      if (prefs.voiceMode !== "live") {
        push(active, {
          role: "sys",
          text: "Switch Voice → Live in settings, or run `node aos.mjs openai-key` if Live is blocked.",
        });
        setCredsHint("Live needs an OpenAI key — run `node aos.mjs openai-key` on the Mac mini if missing.");
        return;
      }
      setBusy(true);
      try {
        void voice.sendText(text);
      } finally {
        setBusy(false);
      }
      return;
    }

    setBusy(true);
    try {
      const ok =
        active === "codex" ? await onEnsureCodex() : await onEnsureClaude();
      if (!ok) {
        push(active, {
          role: "sys",
          text:
            active === "codex"
              ? "Codex driver unavailable — check Codex CLI login on Mac mini."
              : "Claude driver unavailable — finish Claude login on Mac mini (`claude` auth).",
        });
        setCredsHint(
          active === "codex"
            ? "Codex path missing/unauthenticated on Mac mini."
            : "Claude Code auth needed on Mac mini."
        );
        return;
      }
      void voice.sendText(text);
    } finally {
      setBusy(false);
    }
  };

  const msgs = histories[active];
  const def = AGENTS.find((a) => a.id === active)!;
  const liveFeel =
    voiceMode === "listening" || voiceMode === "working" || voiceMode === "speaking";

  return (
    <div className="ai-sheet" data-panel="ai-chats">
      <header className="ai-sheet-head">
        <h2 className="ai-sheet-title">AI</h2>
        <p className="ai-sheet-sub">
          {def.blurb}
          {active === "ollama" && ollamaOk === false ? " · offline" : ""}
          {active === "west-claude" && provider === "claude" ? " · active" : ""}
          {active === "codex" && provider === "codex" ? " · active" : ""}
        </p>
      </header>

      <div className="ai-agent-rail" role="tablist" aria-label="Agents">
        {AGENTS.map((a) => (
          <button
            key={a.id}
            type="button"
            role="tab"
            aria-selected={active === a.id}
            className={`ai-agent-chip ${active === a.id ? "is-active" : ""}`}
            onClick={() => setActive(a.id)}
          >
            {a.name}
          </button>
        ))}
      </div>

      {credsHint && <p className="ai-creds" role="status">{credsHint}</p>}

      <div className="ai-thread" ref={threadRef} aria-live="polite">
        {!msgs.length && (
          <p className="ai-empty">
            {active === "west-claude" && "Ask West — Claude drives replies."}
            {active === "codex" && "Ask Codex via AOS bridge."}
            {active === "ollama" &&
              (ollamaOk === false
                ? "Ollama offline on Mac mini (:11434)."
                : `Local ${ollamaModel} — no cloud key.`)}
            {active === "live" && "Start a Live call, or type if Live surface is up."}
          </p>
        )}
        {msgs.map((m) => (
          <div
            key={m.id}
            className={`ai-bubble ai-${m.role}${m.role === "evan" ? " from-me" : ""}`}
          >
            <p>{m.text}</p>
          </div>
        ))}
        {(busy || (liveFeel && (active === "west-claude" || active === "codex"))) && (
          <div className="ai-bubble ai-agent ai-typing">
            <span /><span /><span />
          </div>
        )}
      </div>

      {active === "live" && (
        <div className="ai-live-row">
          <button
            type="button"
            className="ai-live-btn"
            disabled={!!call.occupied}
            onClick={() => void voice.toggle()}
          >
            {liveToggleLabel(call)}
          </button>
        </div>
      )}

      <form
        className="ai-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <input
          aria-label={`Message ${def.name}`}
          placeholder={`Message ${def.name}…`}
          value={draft}
          maxLength={4000}
          disabled={busy || ensuring}
          onChange={(e) => setDraft(e.target.value)}
          style={{ fontSize: 17, lineHeight: 1.25, fontFamily: 'system-ui, -apple-system, "SF Pro Text", sans-serif' }}
        />
        <button type="submit" disabled={busy || ensuring || !draft.trim()}>
          Send
        </button>
      </form>
    </div>
  );
});

export default AgentChats;

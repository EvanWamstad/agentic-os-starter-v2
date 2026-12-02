# west-offline (parallel track)

Offline-first **west** shell + Mac mini **Ollama MCP bridge**. Does **not** replace Cap TestFlight (`~/JarvisIOS` → HUD `:3217`).

Coordination: Cursor Project **westIphoneApp**. Progress: vault `Projects/Agentic OS V2/Agentic OS V2.md`.

## Run (tonight)

```bash
cd ~/agentic-os/west-offline
npm start
# → http://127.0.0.1:3230
```

Smoke:

```bash
cd ~/agentic-os/west-offline && npm run smoke
```

## MCP (Mini local models only)

```bash
cd ~/agentic-os/west-offline
node mcp/ollama-mcp.mjs
```

Claude Code (example):

```bash
claude mcp add west-ollama -s user -- node /Users/evanwamstad/agentic-os/west-offline/mcp/ollama-mcp.mjs
```

Tools: `ollama_status`, `ollama_chat`. No secrets. Shell UI stays up when Ollama is down.

## What stays Cap vs this

| Cap TestFlight (`~/JarvisIOS`) | west-offline |
|---|---|
| Live ship → remote HUD | Disconnected-capable local shell |
| Tailscale / Serve HTTPS | Last-good cache + seed snapshot |
| Full AOS stack on Mini | Mini bridge **only** for Ollama |

## Ports

- Shell HTTP: `3230` (override `WEST_OFFLINE_PORT`)
- Never binds `3217–3221` (HUD / bridge / voice / supervisor)

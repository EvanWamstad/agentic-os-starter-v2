#!/usr/bin/env node
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const port = 3237;
const host = "127.0.0.1";
const base = `http://${host}:${port}`;

const child = spawn(process.execPath, ["server.mjs"], {
  cwd: root,
  env: { ...process.env, WEST_OFFLINE_PORT: String(port), WEST_OFFLINE_HOST: host },
  stdio: ["ignore", "pipe", "pipe"],
});

function kill() {
  try {
    child.kill("SIGTERM");
  } catch {
    /* ignore */
  }
}

async function waitReady(ms = 4000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const r = await fetch(`${base}/api/health`);
      if (r.ok) return true;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

async function mcpRoundtrip() {
  return new Promise((resolve, reject) => {
    const mcp = spawn(process.execPath, ["mcp/ollama-mcp.mjs"], {
      cwd: root,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let out = "";
    const timer = setTimeout(() => {
      mcp.kill("SIGKILL");
      reject(new Error("MCP timeout"));
    }, 5000);
    mcp.stdout.on("data", (d) => {
      out += d.toString();
      const lines = out.split("\n").filter(Boolean);
      if (lines.length >= 2) {
        clearTimeout(timer);
        mcp.kill("SIGTERM");
        try {
          const init = JSON.parse(lines[0]);
          const tools = JSON.parse(lines[1]);
          if (!init.result?.serverInfo?.name) throw new Error("bad initialize");
          if (!tools.result?.tools?.some((t) => t.name === "ollama_chat")) {
            throw new Error("missing ollama_chat");
          }
          resolve(true);
        } catch (e) {
          reject(e);
        }
      }
    });
    mcp.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "smoke", version: "0" } },
      }) + "\n"
    );
    mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) + "\n");
  });
}

try {
  if (!(await waitReady())) throw new Error("server did not become ready");
  const health = await (await fetch(`${base}/api/health`)).json();
  const snap = await (await fetch(`${base}/api/snapshot`)).json();
  const html = await (await fetch(`${base}/`)).text();
  if (!health.ok) throw new Error("health not ok");
  if (snap.mode !== "offline") throw new Error("snapshot not offline");
  if (!html.includes("west")) throw new Error("shell html missing");
  await mcpRoundtrip();
  console.log("west-offline smoke OK");
  console.log(`  shell  ${base}`);
  console.log(`  mcp    node mcp/ollama-mcp.mjs`);
  console.log(`  ollama bridge optional: ${health.ollama?.ok ? "up" : "down (ok offline)"}`);
  kill();
  process.exit(0);
} catch (e) {
  console.error("west-offline smoke FAIL:", e.message);
  kill();
  process.exit(1);
}

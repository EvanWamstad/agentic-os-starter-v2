#!/usr/bin/env node
/**
 * Mini-local Ollama MCP bridge (stdio JSON-RPC).
 * Pattern mirrors obsidian-v2/runner/vault-mcp.mjs — no secrets, tools only.
 * Shell runs offline; Claude Code / agents attach this MCP when Mini models are needed.
 */
import readline from "node:readline";
import { DEFAULT_MODEL, generate, listModels } from "../lib/ollama.mjs";

const schema = (properties) => ({ type: "object", properties, additionalProperties: false });

const definitions = [
  {
    name: "ollama_status",
    description:
      "Check whether Ollama on the Mac mini is reachable and list local chat models. Offline shell does not need this.",
    inputSchema: schema({}),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotent: true, openWorldHint: false },
  },
  {
    name: "ollama_chat",
    description:
      "Ask a local Ollama model on the Mac mini. Use only when Evan wants Mini-bridged inference; never for cloud keys.",
    inputSchema: {
      ...schema({
        message: { type: "string", minLength: 1, maxLength: 4000 },
        model: { type: "string", maxLength: 80 },
      }),
      required: ["message"],
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotent: false, openWorldHint: false },
  },
];

async function call(name, args = {}) {
  if (name === "ollama_status") {
    const status = listModels();
    return { ...status, bridge: "west-offline/mcp/ollama-mcp", host: "mini-local" };
  }
  if (name === "ollama_chat") {
    const message = String(args.message || "").trim().slice(0, 4000);
    if (!message) throw new Error("message required");
    const model = String(args.model || DEFAULT_MODEL).slice(0, 80);
    const prompt = [
      "/no_think",
      "You are West's local Ollama brain on Evan's Mac mini. Short, direct, no secrets.",
      `Evan: ${message}`,
      "West:",
    ].join("\n");
    const out = generate({ prompt, model });
    if (!out.ok) throw new Error(out.error || "generate failed");
    return out;
  }
  throw new Error("Unknown tool");
}

const send = (value) => process.stdout.write(JSON.stringify(value) + "\n");

readline.createInterface({ input: process.stdin, crlfDelay: Infinity }).on("line", async (line) => {
  let request;
  try {
    request = JSON.parse(line);
    if (request.id === undefined) return;
    let result;
    if (request.method === "initialize") {
      result = {
        protocolVersion: request.params?.protocolVersion || "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "west-ollama-bridge", version: "0.1.0" },
      };
    } else if (request.method === "ping") result = {};
    else if (request.method === "tools/list") result = { tools: definitions };
    else if (request.method === "tools/call") {
      try {
        const value = await call(request.params.name, request.params.arguments || {});
        result = { content: [{ type: "text", text: JSON.stringify(value) }] };
      } catch (e) {
        result = { isError: true, content: [{ type: "text", text: e.message }] };
      }
    } else {
      return send({ jsonrpc: "2.0", id: request.id, error: { code: -32601, message: "Unknown method" } });
    }
    send({ jsonrpc: "2.0", id: request.id, result });
  } catch (e) {
    if (request?.id !== undefined) {
      send({ jsonrpc: "2.0", id: request.id, error: { code: -32603, message: e.message } });
    }
  }
});

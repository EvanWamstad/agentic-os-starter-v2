#!/usr/bin/env node
/**
 * Offline-first west shell (:3230 by default).
 * Does NOT touch Cap ~/JarvisIOS or HUD :3217.
 * Mini Ollama is optional — bridged only via /api/ollama* or mcp/ollama-mcp.mjs.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadSnapshot } from "./lib/snapshot.mjs";
import { DEFAULT_MODEL, generate, listModels } from "./lib/ollama.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, "public");
const PORT = Number(process.env.WEST_OFFLINE_PORT || 3230);
const HOST = process.env.WEST_OFFLINE_HOST || "127.0.0.1";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

function send(res, status, body, type = "application/json; charset=utf-8") {
  const buf = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
  });
  res.end(buf);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function api(req, res, url) {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    });
    return res.end();
  }

  if (url.pathname === "/api/health" && req.method === "GET") {
    const ollama = listModels();
    return send(res, 200, {
      ok: true,
      service: "west-offline",
      mode: "offline-first",
      port: PORT,
      ollama: { ok: ollama.ok, models: ollama.models?.slice(0, 5) || [] },
      mcp: "node mcp/ollama-mcp.mjs",
    });
  }

  if (url.pathname === "/api/snapshot" && req.method === "GET") {
    return send(res, 200, loadSnapshot());
  }

  if (url.pathname === "/api/ollama" && req.method === "GET") {
    const status = listModels();
    return send(res, status.ok ? 200 : 503, status);
  }

  if (url.pathname === "/api/ollama" && req.method === "POST") {
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return send(res, 400, { error: "Invalid JSON" });
    }
    const message = String(body.message || "").trim().slice(0, 4000);
    if (!message) return send(res, 400, { error: "Empty message" });
    const model = String(body.model || DEFAULT_MODEL).slice(0, 80);
    const prompt = [
      "/no_think",
      "You are West's local Ollama brain on Evan's Mac mini. Short, direct, no secrets.",
      `Evan: ${message}`,
      "West:",
    ].join("\n");
    const out = generate({ prompt, model });
    if (!out.ok) return send(res, 503, { error: out.error, bridge: "mini-optional" });
    return send(res, 200, out);
  }

  return send(res, 404, { error: "not found" });
}

function staticFile(res, filePath) {
  if (!filePath.startsWith(PUBLIC)) return send(res, 403, { error: "forbidden" });
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    return send(res, 404, { error: "not found" });
  }
  const ext = path.extname(filePath);
  send(res, 200, fs.readFileSync(filePath), TYPES[ext] || "application/octet-stream");
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${HOST}:${PORT}`);
    if (url.pathname.startsWith("/api/")) return api(req, res, url);
    const rel = url.pathname === "/" ? "/index.html" : url.pathname;
    staticFile(res, path.normalize(path.join(PUBLIC, rel)));
  } catch (e) {
    send(res, 500, { error: e.message || "server error" });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`west-offline shell  http://${HOST}:${PORT}`);
  console.log(`snapshot            http://${HOST}:${PORT}/api/snapshot`);
  console.log(`ollama bridge HTTP  http://${HOST}:${PORT}/api/ollama`);
  console.log(`ollama MCP (stdio)  node mcp/ollama-mcp.mjs`);
  console.log(`(Cap / HUD :3217 untouched)`);
});

import assert from "node:assert/strict";
import test from "node:test";
import { proxyBridge } from "../lib/bridgeProxy";

test("proxy forwards Tailscale HUD voice health without leaking Origin to bridge", async () => {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => { headers[k.toLowerCase()] = v; });
    calls.push({ url, headers });
    return new Response(JSON.stringify({ ok: true, proxied: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  try {
    const request = new Request("http://100.95.37.13:3217/api/v2/voice/health", {
      method: "GET",
      headers: {
        host: "100.95.37.13:3217",
        origin: "http://100.95.37.13:3217",
        "sec-fetch-site": "same-origin",
      },
    });
    const response = await proxyBridge(request, ["voice", "health"]);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, proxied: true });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "http://127.0.0.1:3219/voice/health");
    assert.equal(calls[0].headers.host, "127.0.0.1:3219");
    assert.equal(calls[0].headers.origin, undefined);
  } finally {
    globalThis.fetch = original;
  }
});

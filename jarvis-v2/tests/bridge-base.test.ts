import assert from "node:assert/strict";
import test from "node:test";
import { browserBridgeBase, isInsecureRemoteHud } from "../lib/bridgeBase";

test("loopback HUD keeps direct bridge", () => {
  assert.equal(browserBridgeBase({ protocol: "http:", host: "127.0.0.1:3217", hostname: "127.0.0.1" }), "http://127.0.0.1:3219");
  assert.equal(browserBridgeBase({ protocol: "http:", host: "localhost:3217", hostname: "localhost" }), "http://127.0.0.1:3219");
  assert.equal(isInsecureRemoteHud({ protocol: "http:", hostname: "127.0.0.1" }), false);
});

test("Tailscale / Capacitor HUD uses same-origin /api/v2 proxy", () => {
  assert.equal(
    browserBridgeBase({ protocol: "http:", host: "100.95.37.13:3217", hostname: "100.95.37.13" }),
    "http://100.95.37.13:3217/api/v2",
  );
  assert.equal(
    browserBridgeBase({ protocol: "https:", host: "mac-mini:3217", hostname: "mac-mini" }),
    "https://mac-mini:3217/api/v2",
  );
  assert.equal(isInsecureRemoteHud({ protocol: "http:", hostname: "100.95.37.13" }), true);
  assert.equal(isInsecureRemoteHud({ protocol: "https:", hostname: "100.95.37.13" }), false);
});

/** Resolve the browser bridge base for this page.
 * Loopback HUD talks to the bridge directly. Tailscale / Capacitor West loads the HUD
 * from a non-loopback host, so voice and work must use the same-origin /api/v2 proxy
 * (bridge stays on 127.0.0.1:3219). */
export function browserBridgeBase(locationLike?: Pick<Location, "protocol" | "host" | "hostname">): string {
  const loc = locationLike ?? (typeof window !== "undefined" ? window.location : undefined);
  if (!loc) return "http://127.0.0.1:3219";
  const host = (loc.hostname || "").toLowerCase();
  if (host === "127.0.0.1" || host === "localhost") return "http://127.0.0.1:3219";
  return `${loc.protocol}//${loc.host}/api/v2`;
}

export function isInsecureRemoteHud(locationLike?: Pick<Location, "protocol" | "hostname">): boolean {
  const loc = locationLike ?? (typeof window !== "undefined" ? window.location : undefined);
  if (!loc) return false;
  const host = (loc.hostname || "").toLowerCase();
  if (host === "127.0.0.1" || host === "localhost") return false;
  return loc.protocol === "http:";
}

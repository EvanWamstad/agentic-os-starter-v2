import { sameOrigin } from "@/lib/preview";

const BRIDGE = "http://127.0.0.1:3219";
const HOP = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailers", "transfer-encoding", "upgrade", "host", "origin", "content-length"]);

function forwardHeaders(request: Request): Headers {
  const headers = new Headers();
  request.headers.forEach((value, key) => {
    if (HOP.has(key.toLowerCase())) return;
    headers.set(key, value);
  });
  // Bridge only accepts Host 127.0.0.1:3219 and rejects foreign Origins.
  headers.set("Host", "127.0.0.1:3219");
  return headers;
}

export async function proxyBridge(request: Request, parts: string[]): Promise<Response> {
  if (!parts.length) return Response.json({ error: "Missing bridge path" }, { status: 404 });
  if (!sameOrigin(request) && request.method !== "GET" && request.method !== "HEAD") {
    return Response.json({ error: "Origin not allowed" }, { status: 403 });
  }
  const url = new URL(request.url);
  const target = `${BRIDGE}/${parts.map(encodeURIComponent).join("/")}${url.search}`;
  const init: RequestInit = {
    method: request.method,
    headers: forwardHeaders(request),
    cache: "no-store",
    redirect: "manual",
    duplex: "half",
  } as RequestInit;
  if (request.method !== "GET" && request.method !== "HEAD") {
    init.body = request.body;
  }
  let upstream: Response;
  try {
    upstream = await fetch(target, init);
  } catch {
    return Response.json({ error: "V2 bridge unavailable" }, { status: 503 });
  }
  const out = new Headers();
  upstream.headers.forEach((value, key) => {
    if (HOP.has(key.toLowerCase())) return;
    out.set(key, value);
  });
  out.set("Cache-Control", "no-store");
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: out });
}

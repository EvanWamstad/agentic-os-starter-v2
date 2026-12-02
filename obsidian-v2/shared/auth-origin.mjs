// Origin/host gate for HUD auth bootstrap and same-origin API writes.
// Loopback is always allowed. Tailscale CGNAT (100.64/10) + MagicDNS are an
// explicit Evan override so the iPhone shell can reach the Mac mini HUD without
 // public internet exposure. Set AOS_V2_HUD_HOSTS for short MagicDNS names.
const LOOPBACK = new Set(['127.0.0.1', 'localhost']);

function splitHostPort(host) {
  if (!host) return { hostname: '', port: '' };
  const idx = host.lastIndexOf(':');
  if (idx <= 0) return { hostname: host, port: '' };
  return { hostname: host.slice(0, idx), port: host.slice(idx + 1) };
}

function isTailscaleCgnat(hostname) {
  const m = /^100\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (!m) return false;
  const a = Number(m[1]), b = Number(m[2]), c = Number(m[3]);
  if ([a, b, c].some(n => n > 255)) return false;
  return a >= 64 && a <= 127;
}

function isMagicDns(hostname) {
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net$/i.test(hostname);
}

function extraHudHosts() {
  return String(process.env.AOS_V2_HUD_HOSTS || 'mac-mini')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);
}

export function allowedServiceHost(host, port) {
  const { hostname, port: hostPort } = splitHostPort(host || '');
  if (!hostname) return false;
  if (hostPort && hostPort !== String(port)) return false;
  const name = hostname.toLowerCase();
  if (LOOPBACK.has(name)) return true;
  if (isTailscaleCgnat(name) || isMagicDns(name)) return true;
  if (extraHudHosts().includes(name)) return true;
  return false;
}

export function allowsAuthBootstrap(request, port) {
  if (request.method !== 'GET') return false;
  const url = new URL(request.url), host = request.headers.get('host') || url.host;
  if (url.protocol !== 'http:' || !allowedServiceHost(host, port)) return false;
  const origin = request.headers.get('origin'), site = request.headers.get('sec-fetch-site');
  if (origin) {
    const okOrigin = origin === `http://${host}`
      || /^capacitor:\/\/localhost$/i.test(origin)
      || /^ionic:\/\/localhost$/i.test(origin);
    if (!okOrigin) return false;
  }
  if (site && site !== 'same-origin' && site !== 'none') return false;
  return site === 'same-origin' || site === 'none' || origin === `http://${host}`
    || (origin && (/^capacitor:\/\/localhost$/i.test(origin) || /^ionic:\/\/localhost$/i.test(origin)));
}

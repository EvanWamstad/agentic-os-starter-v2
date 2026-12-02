const $ = (id) => document.getElementById(id);

function renderSnapshot(s) {
  $("mode").textContent = `${s.mode} · ${s.note || "snapshot"}`;
  const h = s.health || {};
  const g = h.glucose;
  $("bg").textContent =
    typeof g === "number" ? `${g}${h.directionArrow ? ` ${h.directionArrow}` : ""}` : "—";
  const bits = [];
  if (typeof h.iob === "number") bits.push(`IOB ${h.iob}`);
  if (typeof h.whoopRecovery === "number") bits.push(`REC ${h.whoopRecovery}`);
  if (h.stale) bits.push("stale/cache");
  if (h.pulledAt) bits.push(`pulled ${h.pulledAt}`);
  $("health-meta").textContent = bits.join(" · ") || "no live health — offline ok";

  const w = s.westSays || {};
  $("headline").textContent = w.headline || "—";
  $("why").textContent = w.why || "";
  $("risks").innerHTML = (w.risks || []).map((r) => `<li>${escapeHtml(r)}</li>`).join("");
  $("next").innerHTML = (w.next || []).map((r) => `<li>${escapeHtml(r)}</li>`).join("");
  $("today").innerHTML = (s.today || [])
    .map(
      (t) =>
        `<li><input type="checkbox" ${t.done ? "checked" : ""} disabled /><span>${escapeHtml(t.text)}</span></li>`
    )
    .join("");
}

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function refreshBridge() {
  const pill = $("bridge-pill");
  try {
    const r = await fetch("/api/ollama");
    const j = await r.json();
    if (j.ok) {
      pill.textContent = "ollama up";
      pill.className = "pill ok";
    } else {
      pill.textContent = "ollama down";
      pill.className = "pill down";
    }
  } catch {
    pill.textContent = "bridge n/a";
    pill.className = "pill down";
  }
}

async function boot() {
  const snap = await fetch("/api/snapshot").then((r) => r.json());
  renderSnapshot(snap);
  refreshBridge();
}

$("ask").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = $("msg").value.trim();
  if (!msg) return;
  const reply = $("reply");
  reply.hidden = false;
  reply.textContent = "calling Mini Ollama…";
  try {
    const r = await fetch("/api/ollama", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: msg }),
    });
    const j = await r.json();
    reply.textContent = j.reply || j.error || JSON.stringify(j);
  } catch (err) {
    reply.textContent = err.message || "bridge failed — shell still offline-ok";
  }
});

boot();

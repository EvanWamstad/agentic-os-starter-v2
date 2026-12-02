import { collectWestFeeds, threatLevel } from "@/lib/westFeeds";
import { refineWestSaysWithOllama } from "@/lib/westSaysOllama";
import { readCachedVaultState, setVaultRoot } from "@/lib/vault";
import { pullLiveHealthServerDeduped } from "@/lib/pullLiveHealthServer";
import { serverBridge as bridge } from "@/lib/bridge-server";
import { inflightDedupe } from "@/lib/inflightDedupe";
import fs from "node:fs";
import path from "node:path";

export const dynamic = "force-dynamic";

function vaultRoot(): string {
  const candidates = [
    path.resolve(process.cwd(), "../obsidian-v2/.runtime/vault.json"),
    path.resolve(process.cwd(), "obsidian-v2/.runtime/vault.json"),
    "/Users/evanwamstad/agentic-os/obsidian-v2/.runtime/vault.json",
  ];
  for (const p of candidates) {
    try {
      const j = JSON.parse(fs.readFileSync(p, "utf8"));
      if (j.vault) return j.vault as string;
    } catch {
      /* try next */
    }
  }
  return "/Users/evanwamstad/west";
}

async function usageCodex() {
  return inflightDedupe("usage:codex", async () => {
    try {
      return await bridge("/usage?provider=codex", undefined, 25000);
    } catch {
      return { status: "unavailable", checkedAt: null, windows: [], message: "Codex usage unavailable" };
    }
  });
}

export async function GET() {
  try {
    const root = vaultRoot();
    setVaultRoot(root);
    const state = await readCachedVaultState();
    let live = null;
    try {
      live = await pullLiveHealthServerDeduped();
    } catch {
      live = null;
    }
    // Usage via bridge (has CLI discovery); Next's thin PATH often cannot spawn Codex.
    const codex = await usageCodex();
    const feeds = collectWestFeeds(state, live, { codex, chatgpt: codex });
    // Rules always land; Ollama paraphrases locally when daemon is up (works when cloud is down).
    const westSays = refineWestSaysWithOllama(feeds.westSays);
    const threat = threatLevel({ live, westSays, canvas: feeds.canvas });
    return Response.json(
      { ...feeds, westSays, threat, live, vault: root },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (e) {
    return Response.json(
      { error: e instanceof Error ? e.message : "Feeds unavailable" },
      { status: 503 }
    );
  }
}

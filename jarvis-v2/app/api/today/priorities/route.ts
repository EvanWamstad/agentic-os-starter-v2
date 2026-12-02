import fs from "node:fs";
import path from "node:path";
import { buildTodayPriorities } from "@/lib/todayPriorities";
import { readCachedVaultState, setVaultRoot } from "@/lib/vault";
import { pullLiveHealthServerDeduped } from "@/lib/pullLiveHealthServer";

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

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const force = url.searchParams.get("force") === "1";
    const write = url.searchParams.get("write") !== "0";
    const root = vaultRoot();
    setVaultRoot(root);
    const state = await readCachedVaultState();
    let live = null;
    try {
      live = await pullLiveHealthServerDeduped();
    } catch {
      live = null;
    }
    const snap = buildTodayPriorities({
      west: root,
      state,
      live,
      writeVault: write,
      force,
    });
    return Response.json(
      {
        items: snap.items,
        pulledAt: snap.pulledAt,
        model: snap.model,
        source: snap.source,
        vaultWritten: snap.vaultWritten,
        vaultPath: snap.vaultPath,
        needsCreds: snap.needsCreds || null,
        count: snap.items.length,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (e) {
    return Response.json(
      {
        error: e instanceof Error ? e.message : "Today priorities unavailable",
        items: [],
        count: 0,
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}

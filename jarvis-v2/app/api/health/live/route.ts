import { pullLiveHealthServerDeduped } from "@/lib/pullLiveHealthServer";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const snap = await pullLiveHealthServerDeduped();
    // Always 200 with honest live/stale flags so phone HUD can keep last numbers.
    return Response.json(snap, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json(
      {
        error: e instanceof Error ? e.message : "Health feed unavailable",
        live: false,
        stale: true,
        risks: ["Health route crashed"],
        pulledAt: new Date().toISOString(),
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}

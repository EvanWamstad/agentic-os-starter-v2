import { pullLiveHealthServerDeduped } from "@/lib/pullLiveHealthServer";

export const dynamic = "force-dynamic";

/** Alias of /api/health/live — phone/clients sometimes hit the short path. */
export async function GET() {
  try {
    const snap = await pullLiveHealthServerDeduped();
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

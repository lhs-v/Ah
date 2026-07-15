import { mapStatusRouteLogic, type MapStatus } from "./logic";
import { db } from "@/db/client";

/**
 * POST /api/papers/[id]/map-status  { status: 'pending_entry'|'active'|'shelved' }
 *   지도 멤버십 전환(F-1 §6.6). 3상태 자유 전환 — pending_entry→active는 ready 미검사(사용자 의지 존중).
 *   셸빙은 지도 렌더만 제외(DB·서재·허브·렌즈·통계 무영향).
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { status?: string } | null;
  const status = body?.status as MapStatus | undefined;
  if (!status) return Response.json({ error: "status가 필요합니다" }, { status: 400 });

  const result = await mapStatusRouteLogic(db, id, status);
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
  return Response.json({ ok: true, status: result.status });
}

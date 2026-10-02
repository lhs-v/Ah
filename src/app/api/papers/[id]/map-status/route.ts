import { mapStatusRouteLogic, type MapStatus } from "./logic";
import { db } from "@/db/client";
import { parseIdParam } from "@/lib/uuid";
import { errorBody } from "@/app/api-error-text";

export const dynamic = "force-dynamic";

/**
 * POST /api/papers/[id]/map-status  { status: 'pending_entry'|'active'|'shelved' }
 *   지도 멤버십 전환(F-1 §6.6). 3상태 자유 전환 — pending_entry→active는 ready 미검사(사용자 의지 존중).
 *   셸빙은 지도 렌더만 제외(DB·서재·허브·렌즈 무영향 — 통계도 무영향, 단 지도 도넛 areaCounts는
 *   active 기준이라 셸브·복원이 비율을 움직인다(G-1: 도넛은 지도가 칠하는 것과 같아야 한다)).
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const bad = parseIdParam(id); if (bad) return bad; // 경로 id 형식 오류 = 404(PG uuid 캐스트 500 방지 — 감사 A74)
  const body = (await req.json().catch(() => null)) as { status?: string } | null;
  const status = body?.status as MapStatus | undefined;
  if (!status) return Response.json({ error: "status가 필요합니다" }, { status: 400 });

  const result = await mapStatusRouteLogic(db, id, status);
  if (!result.ok) return Response.json(errorBody(result), { status: result.status });
  return Response.json({ ok: true, status: result.status });
}

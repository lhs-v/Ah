import { queueStateRouteLogic, type QueueState } from "./logic";
import { db } from "@/db/client";

/**
 * PATCH /api/papers/[id]/queue-state  { state: 'pinned'|'later'|null }
 *   읽기 큐 상태 전환(G-2c §4). 홈 큐·서재 행이 같은 API를 쓴다(파편화 금지).
 *   null=해제(자동). body에 state 키 자체가 없으면 400(실수 방어 — null 해제는 명시적 {state:null}).
 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { state?: QueueState } | null;
  if (!body || !("state" in body)) return Response.json({ error: "state가 필요합니다" }, { status: 400 });

  const result = await queueStateRouteLogic(db, id, body.state ?? null);
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
  return Response.json({ ok: true, state: result.state });
}

/**
 * POST /api/papers/[id]/events/ack  { eventId }  — Home "정리" 블록의 흡수 알림 [닫기](여정 §6.3·§10).
 * route는 얇게, 검증·쓰기는 ./logic.ts.
 */
import { db } from "@/db/client";
import { ackPaperEvent } from "./logic";
import { errorBody } from "@/app/api-error-text";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { eventId?: unknown } | null;
  const result = await ackPaperEvent(db, id, body?.eventId);
  if (!result.ok) return Response.json(errorBody(result), { status: result.status });
  return Response.json({ ok: true });
}

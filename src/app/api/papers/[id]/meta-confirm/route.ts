/**
 * POST /api/papers/[id]/meta-confirm — 도착 확인 카드 [맞음](여정 §4.B). route는 얇게, 검증·쓰기는
 * ./logic.ts(authors/[id]/refresh/route.ts와 같은 두께).
 * 본문 없음 = 확인. `{ undo: true }` = 확인 되돌리기(인박스 최근 결정 줄 — 확인 시각을 비운다, title_match 행만).
 */
import { db } from "@/db/client";
import { confirmPaperMeta, unconfirmPaperMeta } from "./logic";
import { parseIdParam } from "@/lib/uuid";
import { errorBody } from "@/app/api-error-text";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const bad = parseIdParam(id); if (bad) return bad; // 경로 id 형식 오류 = 404(PG uuid 캐스트 500 방지 — 감사 A74)
  const body = (await req.json().catch(() => null)) as { undo?: unknown } | null;
  const result = body?.undo === true ? await unconfirmPaperMeta(db, id) : await confirmPaperMeta(db, id);
  if (!result.ok) return Response.json(errorBody(result), { status: result.status });
  return Response.json({ ok: true });
}

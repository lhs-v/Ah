import { deletePaperRouteLogic, deletePreview } from "./logic";
import { db } from "@/db/client";
import { parseIdParam } from "@/lib/uuid";
import { errorBody } from "@/app/api-error-text";

export const dynamic = "force-dynamic";

/**
 * DELETE /api/papers/[id] — 논문 완전 삭제(§10 DB 관리, 07-19). corpus deletePaper 위임
 * (cascade + 명시 정리 5종 + 이웃 재계산 + PDF 파일). 없는 논문은 404. 서재엔 진입점 없음 — /status 전용.
 */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const bad = parseIdParam(id); if (bad) return bad; // 경로 id 형식 오류 = 404(PG uuid 캐스트 500 방지 — 감사 A74)
  const result = await deletePaperRouteLogic(db, id);
  if (!result.ok) return Response.json(errorBody(result), { status: result.status });
  return Response.json({ ok: true });
}

/** GET /api/papers/[id] — 삭제 미리보기(무엇이 함께 사라지는지 count). 없으면 404. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const bad = parseIdParam(id); if (bad) return bad; // 경로 id 형식 오류 = 404(PG uuid 캐스트 500 방지 — 감사 A74)
  const preview = await deletePreview(db, id);
  if (!preview) return Response.json({ error: "not_found", message: "논문 없음" }, { status: 404 });
  return Response.json(preview);
}

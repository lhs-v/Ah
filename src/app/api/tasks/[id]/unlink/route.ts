/**
 * POST /api/tasks/[id]/unlink  { paperId }
 *   논문 페이지 태스크 칩의 [빼기](브리프 §4) — 구 /api/classify/batch
 *   `{ unlink:[{kind:"task", entityId}] }`가 가리키던 자리. 그 라우트가 정리 카드와 함께 폐지되므로
 *   개념판과 **대칭인 주소**로 옮긴다(손잡이 자체는 그대로다: source='note_auto' 행만 지우고,
 *   primary가 비면 남은 링크가 승계한다 — unlink-auto-link.ts).
 */
import { db } from "@/db/client";
import { unlinkAutoLink } from "@/notes/unlink-auto-link";
import { errorBody } from "@/app/api-error-text";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const paperId = typeof raw?.paperId === "string" ? raw.paperId : "";
  if (paperId === "") return Response.json({ error: "paperId가 필요합니다" }, { status: 400 });

  const result = await unlinkAutoLink(db, { paperId, kind: "task", entityId: id });
  if (!result.ok) return Response.json(errorBody(result), { status: result.status });
  return Response.json({ ok: true });
}

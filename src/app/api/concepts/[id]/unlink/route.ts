/**
 * POST /api/concepts/[id]/unlink  { paperId }
 *   개념 페이지의 [자동 링크 빼기](개념 층 §5) — 그 논문에 **묻지 않고** 붙은 개념 링크를 되돌린다.
 *   구 /api/classify/batch의 unlink 갈래가 정리 카드 폐지와 함께 이 자리로 왔다: 손잡이는 이제
 *   "카드를 처리하는 화면"이 아니라 **그 링크가 보이는 화면**(개념 페이지)에 붙는다.
 *   판단·트랜잭션은 src/notes/unlink-auto-link.ts, 여기는 형 변환만(primary-task 라우트 관례).
 *   경로 id = 개념(method) id · 본문 paperId = 링크의 반대쪽. 버튼은 Task 9가 붙인다.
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

  const result = await unlinkAutoLink(db, { paperId, kind: "concept", entityId: id });
  if (!result.ok) return Response.json(errorBody(result), { status: result.status });
  return Response.json({ ok: true });
}

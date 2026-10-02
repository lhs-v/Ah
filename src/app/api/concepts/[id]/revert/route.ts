/**
 * POST /api/concepts/[id]/revert { revisionId } — 큐레이터 원장 되돌리기(개념 층 스펙 §5 표 1행).
 * 얇은 어댑터 — 술어·복원·트랜잭션은 src/curate/revert.ts(라우트 전용이 아니라 T9 화면도 같은 모듈을 읽는다).
 * 라우트만이 답하는 것: **형식 400**과 **경로 id가 그 행의 주인이 아닐 때 400**(다른 개념 페이지에서 남의 원장
 * 행을 되돌리는 요청은 되돌리기가 아니라 오배선이다 — 404로 뭉개면 화면이 "행이 없다"로 오독한다).
 *
 * 주인은 **둘**이다(R7·R20): 병합된 `from`(행의 `method_id`)과 그것을 흡수한 `to`(행의 `after.to` — R8 정본 키).
 * 병합이 끝나면 from 개념 페이지는 to로 리다이렉트되어 사라지므로, 화면의 [되돌리기]는 언제나 **보고 있는 개념**
 * (= to) id로 부른다. methodId 하나만 비교하면 병합 되돌리기가 **항상 400**이 된다(그래서 `loadRevisionOwner`가
 * 둘을 함께 돌려준다). 행이 아예 없으면(null) 여기서 가르지 않고 본체에 맡겨 404로 착지시킨다.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadRevisionOwner, revertMethodRevision } from "@/curate/revert";
import { isUuid } from "@/lib/uuid";

export const dynamic = "force-dynamic";

const METHOD_MISMATCH = "이 개념의 원장 행이 아닙니다";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { revisionId?: unknown } | null;
  const revisionId = body?.revisionId;
  if (!isUuid(id)) return NextResponse.json({ error: "not_found" }, { status: 404 }); // 경로 id 형식 오류 = 404(감사 A74 판정)
  if (!isUuid(revisionId)) {
    return NextResponse.json({ error: "revisionId는 uuid 형식이어야 합니다" }, { status: 400 });
  }
  const owner = await loadRevisionOwner(db, revisionId);
  if (owner != null && id !== owner.methodId && id !== owner.to) {
    return NextResponse.json({ error: METHOD_MISMATCH }, { status: 400 });
  }
  const result = await revertMethodRevision(db, revisionId);
  // 404는 오류 계약(감사 B6) — 본체(src/curate)의 문장은 message로 옮겨 싣는다(화면 문구는 api-error-text가 그대로 돌려준다).
  if (!result.ok) {
    const fail = result.status === 404 ? { error: "not_found", message: result.error } : { error: result.error };
    return NextResponse.json(fail, { status: result.status });
  }
  return NextResponse.json(result);
}

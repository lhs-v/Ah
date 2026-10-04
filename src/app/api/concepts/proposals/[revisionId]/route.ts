/**
 * POST /api/concepts/proposals/[revisionId] { apply: true } | { dismiss: true } | { undismiss: true } — 큐레이터 제안의
 * 적용·무시·무시 되돌리기(개념 층 스펙 §5 표 2행 · §3.2 K3 · 2026-10-04 인박스 스펙 §2 concept 행). 얇은 어댑터 — 본체는
 * src/curate/proposals.ts. 셋을 한 라우트에 둔 이유: 인박스 개념 카드의 두 행동과 최근 결정의 [되돌리기]는 같은 행을
 * 대상으로 하는 한 묶음이고, 본문 한 키가 어느 쪽인지 정한다. 정확히 하나만 true가 아니면 400 — 기본값을 고르면 잘못
 * 누른 쪽이 조용히 실행된다.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { applyProposal, dismissProposal, undismissProposal } from "@/curate/proposals";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ revisionId: string }> }) {
  const { revisionId } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { apply?: unknown; dismiss?: unknown; undismiss?: unknown } | null;
  const apply = body?.apply === true;
  const dismiss = body?.dismiss === true;
  const undismiss = body?.undismiss === true;
  if ([apply, dismiss, undismiss].filter(Boolean).length !== 1) {
    return NextResponse.json({ error: "apply·dismiss·undismiss 중 정확히 하나만 true여야 합니다" }, { status: 400 });
  }
  const result = apply
    ? await applyProposal(db, revisionId)
    : dismiss ? await dismissProposal(db, revisionId) : await undismissProposal(db, revisionId);
  // 404는 오류 계약(감사 B6) — 본체(src/curate)의 문장은 message로 옮겨 싣는다(화면 문구는 api-error-text가 그대로 돌려준다).
  if (!result.ok) {
    const fail = result.status === 404 ? { error: "not_found", message: result.error } : { error: result.error };
    return NextResponse.json(fail, { status: result.status });
  }
  return NextResponse.json(result);
}

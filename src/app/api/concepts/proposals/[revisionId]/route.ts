/**
 * POST /api/concepts/proposals/[revisionId] { apply: true } | { dismiss: true } — 분리·폐기 제안의 적용·무시
 * (개념 층 스펙 §5 표 2행 · §3.2 K3). 얇은 어댑터 — 본체는 src/curate/proposals.ts.
 * 둘을 한 라우트에 둔 이유: /status 제안 카드의 두 버튼은 같은 행을 대상으로 하는 한 쌍이고, 본문 한 키가
 * 어느 쪽인지 정한다. 둘 다 오거나 둘 다 없으면 400 — 기본값을 고르면 잘못 누른 쪽이 조용히 실행된다.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { applyProposal, dismissProposal } from "@/curate/proposals";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ revisionId: string }> }) {
  const { revisionId } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { apply?: unknown; dismiss?: unknown } | null;
  const apply = body?.apply === true;
  const dismiss = body?.dismiss === true;
  if (apply === dismiss) {
    return NextResponse.json({ error: "apply 또는 dismiss 중 하나만 true여야 합니다" }, { status: 400 });
  }
  const result = apply ? await applyProposal(db, revisionId) : await dismissProposal(db, revisionId);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result);
}

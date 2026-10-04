/**
 * POST /api/institutions/aliases/[raw]/revert — 별칭 되돌리기(기관 스펙 §6). 얇은 어댑터 — 술어·복원·
 * 트랜잭션은 ./logic.ts. body 없음(대상은 서버가 최신 행으로 고른다 — 기관 페이지 표) 또는 { revisionId }(인박스 카드 — 그
 * 결정이 아직 최신일 때만, 아니면 409). raw 재디코드 금지는 부모 route 주석 참조.
 */
import { errorBody } from "@/app/api-error-text";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { revertAlias } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ raw: string }> }) {
  const { raw } = await ctx.params;
  const body: unknown = await req.json().catch(() => null); // 본문 없음(표) → null
  const revisionId = typeof body === "object" && body != null ? (body as { revisionId?: unknown }).revisionId : undefined;
  const result = await revertAlias(db, raw, revisionId);
  if (!result.ok) return NextResponse.json(errorBody(result), { status: result.status });
  return NextResponse.json(result);
}

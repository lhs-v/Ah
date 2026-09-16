/**
 * POST /api/authors/[id]/refresh — 저자 프로필 갱신 요청(저자 스펙 §7). entity-sections route와 같은 얇기:
 * 검증·트랜잭션은 ./logic.ts.
 *
 * POST   → 갱신 요청(플래그 + runNowRequested) → { ok, policyVerifyLimit, warning? }
 * DELETE → 요청 취소(플래그 null — 페이지 상태기 requested의 "요청 취소") → { ok }
 * (코디네이터 결정: 취소는 같은 경로의 DELETE — T7 author-client.ts cancelAuthorRefresh가 이 형태를 부른다.)
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { cancelProfileRefresh, requestProfileRefresh } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const result = await requestProfileRefresh(db, id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result);
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const result = await cancelProfileRefresh(db, id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result);
}

/**
 * POST /api/institutions/[id]/refresh — 기관 프로필 갱신 요청(기관 스펙 §6). 저자 refresh route와 같은 얇기:
 * 검증·트랜잭션은 ./logic.ts.
 *
 * POST   → 갱신 요청(플래그 + 잡 수동 요청 verify.institution) → { ok, warning? }
 * DELETE → 요청 취소(플래그 null — 상태기 requested의 "요청 취소") → { ok }
 *
 * 경로 주의: 형제 세그먼트 `aliases`(정적)가 `[id]`(동적)보다 우선한다 — Next 라우팅 규칙. id는 uuid라
 * "aliases"와 겹칠 수 없어 실제 가림은 없다.
 */
import { errorBody } from "@/app/api-error-text";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { cancelInstitutionRefresh, requestInstitutionRefresh } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const result = await requestInstitutionRefresh(db, id);
  if (!result.ok) return NextResponse.json(errorBody(result), { status: result.status });
  return NextResponse.json(result);
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const result = await cancelInstitutionRefresh(db, id);
  if (!result.ok) return NextResponse.json(errorBody(result), { status: result.status });
  return NextResponse.json(result);
}

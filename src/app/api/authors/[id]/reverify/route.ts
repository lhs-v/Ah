/**
 * POST /api/authors/[id]/reverify — 정체성 재검증 요청(저자 스펙 §5.3). 얇은 어댑터 — ./logic.ts.
 * 본문 없음(멱등 — 두 번 눌러도 마커는 null·수동 요청 표지는 선 채).
 */
import { errorBody } from "@/app/api-error-text";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { requestReverify } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const result = await requestReverify(db, id);
  if (!result.ok) return NextResponse.json(errorBody(result), { status: result.status });
  return NextResponse.json(result);
}

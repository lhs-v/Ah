/**
 * POST /api/jobs/kinds/[kind]/policy — 호출 종류별 정책 부분 갱신(호출 종류 설계 §5). 얇은 어댑터: ./logic.ts.
 * 200 → 유효 호출 정책(EffectiveCallPolicy) · 404 종류 아님 · 400 검증 실패(묶음 규칙 · 주와 같은 폴백 공급자).
 */
import { errorBody } from "@/app/api-error-text";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { applyKindPolicyBody } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ kind: string }> }) {
  const { kind } = await ctx.params;
  const body = await req.json().catch(() => null);
  const r = await applyKindPolicyBody(db, kind, body);
  if (!r.ok) return NextResponse.json(errorBody(r), { status: r.status });
  return NextResponse.json(r.policy);
}

/**
 * POST /api/jobs/[id]/policy — 잡별 정책 부분 갱신(실행 구조 리뉴얼 §6). 얇은 어댑터: ./logic.ts.
 * 200 → 유효 정책(EffectiveJobPolicy) · 404 잡 아님 · 400 검증 실패(모드 불일치 포함 — Task 2 검증기).
 */
import { errorBody } from "@/app/api-error-text";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { applyJobPolicyBody } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  const r = await applyJobPolicyBody(db, id, body);
  if (!r.ok) return NextResponse.json(errorBody(r), { status: r.status });
  return NextResponse.json(r.policy);
}

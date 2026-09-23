/**
 * GET·POST /api/jobs/policy — 전역 LLM 정책(실행 구조 리뉴얼 §6 · 구 /api/notes/policy의 후계, 구 라우트 삭제는 Task 10).
 * GET  → 현재 행(없으면 기본 행 생성 후) · POST → 부분 갱신(검증·저장은 ./logic.ts) → 저장된 행.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadLlmPolicy } from "@/jobs/policy";
import { applyLlmPolicyBody } from "./logic";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(await loadLlmPolicy(db));
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const r = await applyLlmPolicyBody(db, body);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json(r.policy);
}

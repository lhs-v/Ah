/**
 * POST /api/jobs/resume { provider } — 공급자 수동 재개(실행 구조 리뉴얼 §6 · 구 노트 정책 API {resume:true} 갈래의 후계 — Task 10에서 은퇴).
 * 200 → 전역 정책(그 공급자의 정지 칸이 풀린 행) · 400 공급자 어휘 밖. 본체는 ./logic.ts.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { resumeProviderBody } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const r = await resumeProviderBody(db, body);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json(r.policy);
}

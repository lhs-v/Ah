/**
 * F-2 §Task3 — 노트 러너 정책(단일 행) 읽기·갱신. 얇은 HTTP 어댑터(검증은 ./logic.ts, 저장은
 * @/notes/policy-store) — "언제 깨우나"(OS 고정 틱)와 분리된 "무엇을 할지"를 웹에서 편집한다.
 *
 * GET  → 현재 정책(없으면 DEFAULT_POLICY로 자동 초기화 후 반환)
 * POST → 부분 갱신. runNowRequested는 true로만 세울 수 있다(false는 러너의 1회성 소비 몫).
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadOrInitPolicy, updatePolicy } from "@/notes/policy-store";
import { validatePolicyPatch } from "./logic";

export const dynamic = "force-dynamic";

export async function GET() {
  const policy = await loadOrInitPolicy(db);
  return NextResponse.json(policy);
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const result = validatePolicyPatch(body);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  const policy = await updatePolicy(db, result.patch);
  return NextResponse.json(policy);
}

import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { runWeekly } from "@/ops/run-weekly";

export const dynamic = "force-dynamic";
// 최장 단계(S2 10편 × 3연쇄 × 1.1s 페이싱 + CWC 30편)를 감안해 상한을 늘린다(로컬 수동 실행 전제).
export const maxDuration = 300;

/**
 * 주간 갱신 루틴 (E-4 §7 확정 계약) — 수동 POST.
 *  ① CWC 재수확 오래된 순 30편  ② S2 계량 재수확 오래된 순 10편  ③ authors 갱신
 *  ④ citations rebuild(지도 반영은 직읽기 — 07-18 단일 원천화로 엣지 재파생 소멸)  ⑤ needsLlm 배치 20  ⑥ 진화 제안 재생성
 * 각 단계 try/catch 순차 — 부분 실패 허용(멱등), 결과 JSON에 단계별 카운트/에러 기록.
 * 조립·job_runs 이력은 @/ops(run-weekly·weekly-steps)로 단일 원천화(07-19 §10) — 헤드리스 러너와 공유.
 * 동시성 가드(I2): 로컬 단일 사용자 전제 — in-flight 중 재진입 시 409(인증은 플랜 5 Auth 몫).
 */
export async function POST() {
  const result = await runWeekly(db);
  return NextResponse.json(result.body, { status: result.status });
}

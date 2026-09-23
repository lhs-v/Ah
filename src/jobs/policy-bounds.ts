/**
 * 실행 정책 숫자 칸의 허용 범위 한 벌(실행 구조 리뉴얼 §4) — **순수 상수 모듈, import 0개**.
 *
 * 왜 따로 두나(ids.ts·llm-vocab.ts 관례): 저장 검증(src/jobs/policy.ts validate*)과 /status/jobs 입력칸의
 * min·max가 같은 표를 읽어야 한다(Task 9 수정 라운드 1 — 입력칸이 perHour min 0을 허용하고 검증기가 1부터 받던
 * 어긋남). policy.ts는 drizzle을 끌고 와 "use client"가 import할 수 없으므로 값은 여기 두고 policy.ts는 재수출만 한다.
 */
export const POLICY_BOUNDS = {
  perHour: { min: 1, max: 120 },
  intervalDays: { min: 1, max: 60 },
  dailyCap: { min: 1, max: 1000 },
  hour: { min: 0, max: 23 },
} as const;

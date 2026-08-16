/**
 * 검증기(verifier) 계약 — 검증 라인 스펙 §3(2026-08-15-verification-line-design.md)의 코드 자리.
 *
 * 검증기 하나는 **네 조각의 계약**이다(Pass D의 게이트→프롬프트→파서→인입과 같은 정신 — 각 조각은
 * 독립 테스트 가능해야 한다). 러너(V 큐, src/verify/run-verify.ts — V-Task 5)는 T를 모른 채 예산과
 * 순서만 배분한다.
 *
 * | 조각 | 계약 |
 * |---|---|
 * | 선별 `select(db, limit)` | DB에서 검증 대상을 **결정론 순서**로 수집(벤치마크: 카드 최초 created_at asc → slug asc). LLM 없이 끝낼 수 있는 대상(어휘 일치·거절 명부 일치)은 autoApprove·autoReject 버킷으로 **분류만** 한다 — select는 **순수 읽기**다(스펙 §4의 "즉시 처리"의 *실행*은 소비자 run-verify가 apply 층으로 한다 — 선별을 다시 돌려도 DB가 안 변해야 테스트·재선정이 결정론이다). `limit`은 **verify 버킷만** 소비한다(LLM 예산이므로 — auto 버킷은 호출 0이라 무제한). |
 * | 프롬프트 `buildPrompt(db, target)` | 컨텍스트+질문+출력 스키마. 도구 필요 여부는 검증기가 `allowedTools`로 선언(벤치마크는 `["WebSearch"]` — passDAllowedTools 관례. `undefined`면 `--allowedTools` 플래그 자체가 안 붙는다). db를 받는 이유: 어휘·로컬 증거를 **호출 직전에** 읽어야 같은 회차의 앞선 생성이 뒤 프롬프트에 실린다(순차 처리 계약 — 스펙 §4). |
 * | 파서 `parse(raw)` | **던지지 않고 빈손(null) 착지**(parsePassDOutput 동형). 형식 위반·근거 없는 판정은 버린다 — null이면 apply를 부르지 않고 대상은 다음 회차에 재선정된다. |
 * | 인입 `apply(db, target, verdict)` | 판정의 적용(모든 쓰기)을 **한 트랜잭션**으로. 실패 시 전체 롤백 → 대상이 다음 회차에 재선정. 외부 의존(HTTP 실측 등)은 검증기 조립 시점에 닫는다(주입 — 계약 시그니처에 안 실린다). |
 *
 * **수렴은 카드 상태 전이가 담보한다**(스펙 §3): 대상이 approved/rejected로 전이되면 select에서
 * 빠진다. 파싱 실패는 pending 유지 — 다음 회차 재시도되지만 회차 예산이 상한이고, 인박스에 그대로
 * 보이므로 사람이 수동 승인/거절로 언제든 탈출시킬 수 있다(무한 루프 없음·조용한 유실 없음).
 */
import type { Db } from "@/db/client";

/**
 * 선별의 3버킷(스펙 §4). 각 버킷 안 순서는 결정론(select 계약). autoApprove·autoReject도 T를 그대로
 * 쓴다 — 즉시 처리에 필요한 근거(예: 벤치마크의 매칭된 기존 행)는 T가 담는다.
 */
export type VerifierSelection<T> = {
  /** 어휘 일치 — 검증 없이 기존 실체로 승인(호출 0). */
  autoApprove: T[];
  /** 거절 명부 일치 — 검증 없이 거절(호출 0). */
  autoReject: T[];
  /** LLM 검증 대상 — 이 버킷만 limit을 소비한다. */
  verify: T[];
};

/**
 * `T` = 검증 대상(검증기별 — 벤치마크는 slug 그룹), `V` = 파서가 세운 판정(parse → apply 이음새).
 * 메서드 문법인 이유: 파라미터 이변성으로 구체 검증기(`Verifier<BenchmarkTarget, BenchmarkVerdict>`)가
 * `Verifier<unknown, unknown>` 목록(VERIFIERS)에 실린다 — 러너는 T·V를 모른 채 조각을 순서대로 이을
 * 뿐이고, 구체 타입이 필요한 소비자는 검증기 모듈을 직접 import한다.
 */
export type Verifier<T, V> = {
  /** 로그·요약의 접두(예: "benchmark"). */
  name: string;
  /** `claude -p --allowedTools` 선언 — undefined면 플래그 없음(passDAllowedTools·buildClaudeArgs 계약). */
  allowedTools: readonly string[] | undefined;
  select(db: Db, limit: number): Promise<VerifierSelection<T>>;
  buildPrompt(db: Db, target: T): Promise<string>;
  parse(raw: string): V | null;
  apply(db: Db, target: T, verdict: V): Promise<unknown>;
};

/**
 * 등록된 검증기 목록 — 러너가 이 순서대로 돈다. 지금은 빈 배열이 정직하다: 벤치마크 검증기의 네
 * 조각은 V-Task 3~5가 채우고(src/verify/benchmark/), 조립(의존 주입·등록)은 run-verify가 한다.
 * 다음 사이클의 저자·기관 검증기도 여기 꽂힌다(스펙 §2 확장성 — 이번 사이클은 자리만 보장).
 */
export const VERIFIERS: readonly Verifier<unknown, unknown>[] = [];

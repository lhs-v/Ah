/**
 * 검증기(verifier) 계약 — 검증 라인 스펙 §3(2026-08-15-verification-line-design.md)의 코드 자리.
 * E-Task 3(확장 준비 스펙 §4)에서 auto 버킷 인입·집계 어휘·로그 훅까지 계약에 올렸다 — 러너(V 큐,
 * src/verify/run-verify.ts)는 T·V를 모른 채 VERIFIER_FACTORIES 목록을 돌며 예산과 순서만 배분한다.
 *
 * 검증기 하나는 **조각들의 계약**이다(Pass D의 게이트→프롬프트→파서→인입과 같은 정신 — 각 조각은
 * 독립 테스트 가능해야 한다).
 *
 * | 조각 | 계약 |
 * |---|---|
 * | 선별 `select(db, limit)` | DB에서 검증 대상을 **결정론 순서**로 수집(벤치마크: 카드 최초 created_at asc → slug asc). LLM 없이 끝낼 수 있는 대상(어휘 일치·거절 명부 일치)은 autoApprove·autoReject 버킷으로 **분류만** 한다 — select는 **순수 읽기**다(스펙 §4의 "즉시 처리"의 *실행*은 소비자 run-verify가 apply 층으로 한다 — 선별을 다시 돌려도 DB가 안 변해야 테스트·재선정이 결정론이다). `limit`은 **verify 버킷만** 소비한다(LLM 예산이므로 — auto 버킷은 호출 0이라 무제한). |
 * | 프롬프트 `buildPrompt(db, target)` | 컨텍스트+질문+출력 스키마. 도구 필요 여부는 검증기가 `allowedTools`로 선언(벤치마크는 `["WebSearch"]` — passDAllowedTools 관례. `undefined`면 `--allowedTools` 플래그 자체가 안 붙는다). db를 받는 이유: 어휘·로컬 증거를 **호출 직전에** 읽어야 같은 회차의 앞선 생성이 뒤 프롬프트에 실린다(순차 처리 계약 — 스펙 §4). |
 * | 파서 `parse(raw)` | **던지지 않고 빈손(null) 착지**(parsePassDOutput 동형). 형식 위반·근거 없는 판정은 버린다 — null이면 apply를 부르지 않고 대상은 다음 회차에 재선정된다. |
 * | 인입 `apply(db, target, verdict)` | 판정의 적용(모든 쓰기)을 **한 트랜잭션**으로. 실패 시 전체 롤백 → 대상이 다음 회차에 재선정. 외부 의존(HTTP 실측 등)은 검증기 조립 시점에 닫는다(주입 — 계약 시그니처에 안 실린다). 반환은 공통 `VerifyOutcome`(러너 집계 재료). |
 * | auto 인입 `applyAutoApprove`/`applyAutoReject`(db, target) | 선별 auto 2버킷의 *실행*(호출 0) — E-Task 3에서 계약 승격(전에는 run-verify가 applyBenchmarkAuto*를 직수입). 인입과 같은 트랜잭션·반환 규율. |
 * | 로그 훅 `targetLabel`·`cardCount`·`resultLogParts` | 러너 로그의 검증기별 재료: 대상 식별자(로그 접두는 러너가 `name/label`로 조립 — kind 접두 규율의 단일 자리)·카드 수(진행 로그)·요약 키 밖 확장 관측(droppedLinks류 — 결과 로그 뒤에 이어 붙는 조각들). **훅은 던지지 않아야 한다** — 던지면 러너가 그 단위(대상)만 실패로 착지시킨다(격리 — 회차·다른 검증기는 산다). 조립(팩토리)도 같은 규율 — 던지면 그 검증기만 스킵된다. |
 *
 * **수렴은 카드 상태 전이가 담보한다**(스펙 §3): 대상이 approved/rejected로 전이되면 select에서
 * 빠진다. 파싱 실패는 pending 유지 — 다음 회차 재시도되지만 회차 예산이 상한이고, 인박스에 그대로
 * 보이므로 사람이 수동 승인/거절로 언제든 탈출시킬 수 있다(무한 루프 없음·조용한 유실 없음).
 */
import type { Db } from "@/db/client";
// 순환 없음: benchmark/factory는 이 파일에서 **타입만** 가져간다(import type — 런타임에 지워진다).
import { createBenchmarkVerifier } from "@/verify/benchmark/factory";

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
 * 인입 outcome 어휘 — 러너가 요약 키(PassVTally)로 옮기는 이름의 공통 계약(E-Task 3에서 apply.ts
 * BenchmarkApplyOutcome 도크를 승격 — 스펙 §4①·②): created→vCreated · folded→vFolded ·
 * originPaper→vOriginPaper · rejected→vRejected · autoApproved→vAutoApproved · failed→failedV.
 * **예외 1곳: autoRejected→vListRejected** — 요약·로그 어휘는 "명부"(passVDoneLine의 "명부 f" —
 * 거절 명부 적중)이고, 내부 outcome은 선별 버킷 이름(autoReject)과 짝을 맞춘다.
 * 검증기별 요약 키 분리(vCreated류를 kind별 칸으로)는 둘째 검증기 스펙의 몫으로 명시 이월(확장 준비
 * 스펙 §4⑦) — 지금은 전 검증기의 outcome이 같은 칸에 합산된다.
 */
export type VerifyOutcomeKind =
  | "created" | "folded" | "originPaper" | "rejected" | "autoApproved" | "autoRejected" | "failed";

/**
 * apply 계열(인입·auto 인입)의 공통 반환 — 러너 집계·로그의 재료(스펙 §4②). 검증기별 확장 정보
 * (벤치마크의 droppedLinks·hfIdConflict류)는 이 형상에 안 올라온다 — 구체 반환(교차 타입)에 싣고
 * `resultLogParts` 훅으로만 로그에 낸다(요약 키 집합 불변 계약의 경계).
 */
export type VerifyOutcome = {
  outcome: VerifyOutcomeKind;
  /** 착지 식별자 — created·originPaper는 최종 생성 slug(충돌 사다리 반영), folded는 접힌 대상의 slug,
   *  나머지는 원 slug. 결과 로그의 재료. */
  slug: string;
  /** 실제 전이된 카드 수(pending→approved/rejected) — failed=0. */
  cards: number;
  /** failed 전용 — 왜 착지하지 못했는지(러너 실패 로그 재료). */
  failReason?: string;
};

/**
 * `T` = 검증 대상(검증기별 — 벤치마크는 slug 그룹), `V` = 파서가 세운 판정(parse → apply 이음새).
 * 메서드 문법인 이유: 파라미터 이변성으로 구체 검증기(`Verifier<BenchmarkTarget, BenchmarkVerdict>`)가
 * `Verifier<unknown, unknown>` 반환의 팩토리 목록(VERIFIER_FACTORIES)에 실린다 — 러너는 T·V를 모른 채
 * 조각을 순서대로 이을 뿐이고(같은 검증기의 select가 준 T·parse가 준 V·apply가 돌려준 결과만 서로
 * 잇는다 — 런타임 형은 항상 맞는다), 구체 타입이 필요한 소비자는 검증기 모듈을 직접 import한다.
 */
export type Verifier<T, V> = {
  /** 로그·요약의 접두(예: "benchmark") — 러너가 `name/targetLabel`로 대상 참조를 조립한다. */
  name: string;
  /** `claude -p --allowedTools` 선언 — undefined면 플래그 없음(passDAllowedTools·buildClaudeArgs 계약). */
  allowedTools: readonly string[] | undefined;
  select(db: Db, limit: number): Promise<VerifierSelection<T>>;
  buildPrompt(db: Db, target: T): Promise<string>;
  parse(raw: string): V | null;
  apply(db: Db, target: T, verdict: V): Promise<VerifyOutcome>;
  /** autoApprove 버킷의 실행(어휘 일치 — 호출 0). 인입과 같은 트랜잭션·롤백 규율. */
  applyAutoApprove(db: Db, target: T): Promise<VerifyOutcome>;
  /** autoReject 버킷의 실행(거절 명부 일치 — 호출 0). */
  applyAutoReject(db: Db, target: T): Promise<VerifyOutcome>;
  /** 대상 식별자(예: 벤치마크 slug) — 러너가 진행·실패·파싱 실패 로그의 `name/label` 참조로 쓴다.
   *  로그 훅 3종(targetLabel·cardCount·resultLogParts)은 **던지지 않아야 한다** — 던지면 러너의 종
   *  단위 try가 그 대상만 실패로 착지시킨다(무던짐 계약의 관통 방지 — E-Task 3 리뷰 minor 2). */
  targetLabel(target: T): string;
  /** 대상의 카드 수 — 진행 로그("카드 N장") 재료. 검증 대상은 인박스 카드 그룹이라는 공통 형상. */
  cardCount(target: T): number;
  /** 결과 로그 뒤에 이어 붙는 검증기별 확장 조각(요약 키 밖 관측 — 벤치마크의 droppedLinks류).
   *  러너는 자기 검증기의 apply가 돌려준 결과를 그대로 넘긴다(구체 타입은 메서드 이변성으로 좁힌다). */
  resultLogParts(result: VerifyOutcome): string[];
};

/** 검증기 조립에 주입되는 외부 의존 묶음 — 러너가 실전 기본값(defaultHttpCheck)을 닫아 넘기고,
 *  테스트는 스텁을 꽂는다. 둘째 검증기의 새 의존은 여기 필드로 늘린다(옵셔널·기본값은 러너 몫). */
export type VerifierDeps = {
  /** URL 생사 실측 — true=2xx/3xx. **던지지 않는 계약**(benchmark/apply.ts BenchmarkApplyDeps 도크). */
  httpCheck: (url: string) => Promise<boolean>;
};

/** 팩토리 시그니처 — 인스턴스가 아니라 팩토리인 이유: 인스턴스 목록은 조립 시점에 의존이 닫혀
 *  테스트가 스텁을 못 꽂는다(V-Task 5 실측 — 확장 준비 스펙 §4③). */
export type VerifierFactory = (deps: VerifierDeps) => Verifier<unknown, unknown>;

/**
 * 등록된 검증기 팩토리 목록 — "어떤 검증기가 존재하는가"의 단일 원천이고, 이 대입 자체가 구체
 * 검증기의 계약 적합을 tsc로 잡는 핀이다(위 메서드 이변성 주석의 그 대입). 러너(runVerify·
 * countVerifyTargets)가 이 목록을 순서대로 돈다 — **목록 순서가 곧 예산 우선순위**다(스펙 §4⑧:
 * verifyLimit 단일 수를 목록 순서대로 소진 — 뒤 검증기는 앞이 남긴 예산만 받는다).
 * 다음 사이클의 저자·기관 검증기도 여기 꽂힌다(스펙 §2 확장성) — 팩토리 한 줄이 등록의 전부다.
 */
export const VERIFIER_FACTORIES: readonly VerifierFactory[] = [
  createBenchmarkVerifier,
];

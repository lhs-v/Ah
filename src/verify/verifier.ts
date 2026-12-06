/**
 * 검증기(verifier) 계약 — 검증 라인 스펙 §3(2026-08-15-verification-line-design.md)의 코드 자리.
 * E-Task 3(확장 준비 스펙 §4)에서 auto 버킷 인입·집계 어휘·로그 훅까지 계약에 올렸다 — 러너
 * (src/jobs/runners/verify.ts — kind별 잡 verify.<kind>, 라운드로빈)는 T·V를 모른 채 VERIFIER_FACTORIES에서 자기 검증기를 꺼내 돈다.
 *
 * 검증기 하나는 **조각들의 계약**이다(Pass D의 게이트→프롬프트→파서→인입과 같은 정신 — 각 조각은
 * 독립 테스트 가능해야 한다).
 *
 * | 조각 | 계약 |
 * |---|---|
 * | 선별 `select(db, limit)` | DB에서 검증 대상을 **결정론 순서**로 수집(벤치마크: 카드 최초 created_at asc → slug asc). LLM 없이 끝낼 수 있는 대상(어휘 일치·거절 명부 일치)은 autoApprove·autoReject 버킷으로 **분류만** 한다 — select는 **순수 읽기**다(스펙 §4의 "즉시 처리"의 *실행*은 소비자 run-verify가 apply 층으로 한다 — 선별을 다시 돌려도 DB가 안 변해야 테스트·재선정이 결정론이다). `limit`은 **verify 버킷만** 소비한다(LLM 예산이므로 — auto 버킷은 호출 0이라 무제한). |
 * | 호출 종류 `kindOf(target)` | 그 대상이 부르는 호출 종류(call-kinds.ts — 저자: 신원 \| 지금 소속, 기관: 표기 묶기 \| 프로필, 출처: 실린 곳 \| 실린 해, 벤치마크·인용은 하나). 모델·폴백·큰 모델로 다시도 도구(웹 검색)도 그 종류가 가진다 — 러너가 `allowedToolsFor(kind)`로 읽어 호출에 넘기고(`undefined`면 `--allowedTools` 플래그 자체가 안 붙는다) 검증기는 도구를 따로 선언하지 않는다. 아래 로그 훅과 같이 **던지지 않아야 한다**. |
 * | 프롬프트 `buildPrompt(db, target)` | 컨텍스트+질문+출력 스키마. db를 받는 이유: 어휘·로컬 증거를 **호출 직전에** 읽어야 같은 회차의 앞선 생성이 뒤 프롬프트에 실린다(순차 처리 계약 — 스펙 §4). |
 * | 파서 `parse(raw)` | **던지지 않고 빈손(null) 착지**(parseEnrichOutput 동형). 형식 위반·근거 없는 판정은 버린다 — null이면 apply를 부르지 않고 대상은 다음 회차에 재선정된다. |
 * | 인입 `apply(db, target, verdict)` | 판정의 적용(모든 쓰기)을 **한 트랜잭션**으로. 실패 시 전체 롤백 → 대상이 다음 회차에 재선정. 외부 의존(HTTP 실측 등)은 검증기 조립 시점에 닫는다(주입 — 계약 시그니처에 안 실린다). 반환은 공통 `VerifyOutcome`(러너 집계 재료). |
 * | auto 인입 `applyAutoApprove`/`applyAutoReject`(db, target) | 선별 auto 2버킷의 *실행*(호출 0) — E-Task 3에서 계약 승격(전에는 run-verify가 applyBenchmarkAuto*를 직수입). 인입과 같은 트랜잭션·반환 규율. |
 * | 로그 훅 `targetLabel`·`cardCount`·`resultLogParts` | 러너 로그의 검증기별 재료: 대상 식별자(로그 접두는 러너가 `name/label`로 조립 — kind 접두 규율의 단일 자리)·카드 수(진행 로그)·요약 키 밖 확장 관측(droppedLinks류 — 결과 로그 뒤에 이어 붙는 조각들). **훅은 던지지 않아야 한다** — 던지면 러너가 그 단위(대상)만 실패로 착지시킨다(격리 — 회차·다른 검증기는 산다). 조립(팩토리)도 같은 규율 — 던지면 그 검증기만 스킵된다. |
 * | (옵셔널) `targetNote`·`noteAttempt` | 저자 스펙 §4.7·§4.8에서 추가. `targetNote(target)`은 진행 로그의 대상 설명(없으면 러너가 "카드 N장"), `noteAttempt(db, target, cause)`는 재시도 기록(파싱 실패·종 단위 예외 두 경로에서 러너가 try로 감싸 호출 — 시도 수는 **파싱 실패(cause "unparsed")만** 올린다: 규칙 한 벌 `src/verify/attempt.ts`). **미구현 = 무동작·로그 바이트 불변**(벤치마크). |
 *
 * **수렴은 대상 상태 전이가 담보한다**(검증 라인 스펙 §3 · 저자 스펙 §4.7) — 카드 status 전이(벤치마크:
 * approved/rejected로 전이되면 select에서 빠진다) **또는 엔티티 행 마커**(저자: identity_checked_at·
 * profile_refresh_requested_at·profile_snapshot_at_refresh)가 그 자리다. 파싱 실패는 대상을 그대로 둔다 —
 * 다음 회차 재시도되지만 회차 예산이 상한이고, 카드는 인박스 수동 승인/거절로, 엔티티 행은 `noteAttempt`
 * 훅의 재시도 카운터(select 술어 `verify_attempts < 3`)와 화면 버튼(0 리셋)으로 사람이 언제든 탈출시킬 수
 * 있다(무한 루프 없음·조용한 유실 없음).
 */
import type { Db } from "@/db/client";
import type { CallKindId } from "@/jobs/call-kind-ids";
import type { PageText } from "@/verify/http-check";
// 순환 없음: benchmark/factory는 이 파일에서 **타입만** 가져간다(import type — 런타임에 지워진다).
import { createBenchmarkVerifier } from "@/verify/benchmark/factory";
import { createAuthorVerifier } from "@/verify/author/factory";
import { createInstitutionVerifier } from "@/verify/institution/factory";
import { createCitationVerifier } from "@/verify/citation/factory";
import { createVenueVerifier } from "@/verify/venue/factory";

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
 * **예외 1곳: autoRejected→vListRejected** — 요약·로그 어휘는 "명부"(이력 요약 라벨·passVTargetLine의
 * "명부 일치 거절" — 거절 명부 적중)이고, 내부 outcome은 선별 버킷 이름(autoReject)과 짝을 맞춘다.
 * 저자 검증기(저자 스펙 §4.6 — E3 이월 "요약 키 공용 합산" 해소): profiled→vProfiled(confirmed 최초·
 * refresh 완료) · corrected→vCorrected(id 재지정·프로필 보류) · ambiguous→vAmbiguous. failedV·vUnparsed는
 * 공용 유지(단위 "대상 1종 = 호출 1회" 동일 — 로그 ref `author/<slug>`가 kind를 말한다).
 * 기관 검증기(기관 스펙 §5.5): promoted→vPromoted(승격 묶음 단위 — 묶음 20 = 호출 1) · 프로필은 profiled→vProfiled
 * 공용(로그 ref institution/<slug>가 kind를 말한다).
 * 인용 검증기(2026-10-04 인박스 스펙 §7): citationsChecked→vCitationBatches(묶음 단위 — 20쌍 = 호출 1). 쌍 단위 판정 수는
 * outcome이 아니라 `items`(VerifyItemKind — same·different·unsure·unread → vSame·vDifferent·vUnsure·vUnread)로 싣는다.
 * 출처 검증기(2026-10-04 인박스 스펙 §7 verify.venue): 답 셋이 곧 outcome — venueAssigned(출처를 붙임)·venueUnpublished(게재처 없음)·
 * venueUnsure(못 정함 — 근거 URL 실측 실패가 상한에 닿아 강등된 것 포함) → vVenueAssigned·vVenueUnpublished·vVenueUnsure(단위 논문 — doneV에 합산).
 * 넷째 venueRetry(다시 볼 것 — 근거 URL이 아직 열리지 않아 답을 미뤘다: 시도 + 1) → vVenueRetry. 실패가 아니라 "다음에 다시"라 성공 착지
 * (doneV에 합산 · 단위 ok)이고 `retryLater`로 러너가 그 대상을 잠시 억제한다(학술 사이트의 봇 403이 홈 "실패 중" 경보를 켜지 않게).
 * 어휘 확장의 tsc 자리: run-verify.ts OUTCOME_KEY(satisfies)·ITEM_KEY(satisfies)·passVTargetLine 라벨 Record.
 */
export type VerifyOutcomeKind =
  | "created" | "folded" | "originPaper" | "rejected" | "autoApproved" | "autoRejected" | "failed"
  | "profiled" | "corrected" | "ambiguous"
  | "promoted" // 기관(기관 스펙 §5.5) — 승격 묶음 1 = 호출 1 = 착지 1 → vPromoted. 프로필은 profiled(vProfiled 공용 — ref `institution/<slug>`)
  | "citationsChecked" // 인용(인박스 스펙 §7) — 묶음 1 = 호출 1 = 착지 1 → vCitationBatches. 쌍 판정 수는 items
  | "venueAssigned" | "venueUnpublished" | "venueUnsure" // 출처(인박스 스펙 §7) — 논문 1 = 호출 1 = 착지 1 → vVenueAssigned·vVenueUnpublished·vVenueUnsure
  | "venueRetry"; // 출처 — 근거 URL이 아직 안 열려 답을 미룸(retryLater) → vVenueRetry

/**
 * 묶음 대상의 **항목 단위** 판정 수(인용 검증기 — 묶음 1 = 쌍 20). 대상 단위 outcome 하나로는 "몇 쌍이 확인·아님·못 정함·못 읽음인가"를
 * 말할 수 없어 둔 옵셔널 칸이다 — 러너 집계(run-verify.ts addPassVResult)가 PassVTally의 같은 이름 칸에 더한다. 미기재 = 0
 * (다른 검증기 바이트 불변).
 */
export type VerifyItemKind = "same" | "different" | "unsure" | "unread";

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
  /** (옵셔널) 묶음 대상의 항목 단위 판정 수(VerifyItemKind 도크) — 인용 검증기만 싣는다. */
  items?: Partial<Record<VerifyItemKind, number>>;
  /** (옵셔널) 성공 착지지만 답이 아직 없다 — 러너가 그 대상을 잠시 억제한다(실패 착지와 같은 단위 억제, 단위 상태는 ok).
   *  출처 검증기의 venueRetry만 싣는다(미기재 = 억제 없음 — 다른 검증기 바이트 불변). */
  retryLater?: boolean;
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
  /** 그 대상이 부르는 호출 종류(위 표 `kindOf`) — 러너가 호출마다 종류로 부르고, 그 종류의 도구 선언(allowedToolsFor)이 `--allowedTools`가 된다. 로그 훅 3종과 같은 무던짐 계약. */
  kindOf(target: T): CallKindId;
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
  /** 대상의 단위 수(카드/논문 — 벤치마크는 인박스 카드 그룹, 저자는 서재 논문 수) — 진행 로그
   *  "카드 N장" 재료(targetNote 훅이 없을 때). */
  cardCount(target: T): number;
  /** 결과 로그 뒤에 이어 붙는 검증기별 확장 조각(요약 키 밖 관측 — 벤치마크의 droppedLinks류).
   *  러너는 자기 검증기의 apply가 돌려준 결과를 그대로 넘긴다(구체 타입은 메서드 이변성으로 좁힌다). */
  resultLogParts(result: VerifyOutcome): string[];
  /** (옵셔널 — 저자 스펙 §4.8) 진행 로그의 대상 설명. 있으면 "Pass V: <ref> — <targetNote>"(저자:
   *  "initial · 서재 8편 · 겹침 8/8"), 없으면 러너가 "카드 N장"(cardCount)을 쓴다 — 벤치마크 미구현 =
   *  로그 바이트 불변. 로그 훅 3종과 같은 무던짐 계약(러너 try 안에서 호출). */
  targetNote?(target: T): string;
  /** (옵셔널 — 저자 스펙 §4.7) 재시도 기록 훅. 러너가 **두 경로**에서 부른다: 파서 빈손(cause
   *  "unparsed")·종 단위 예외(cause "failed" — callLlm·buildPrompt·apply 던짐). 시도 수는 "unparsed"만
   *  올린다(countsAsAttempt — src/verify/attempt.ts: 호출 실패는 대상 탓이 아니다 · 네 검증기 공용). 저자 구현은 롤백된
   *  트랜잭션 밖 단일 문장 `UPDATE authors SET verify_attempts = verify_attempts + 1`(select 술어
   *  `< 3`이 기아를 끝낸다). apply의 **던지지 않는** failed 착지(전이 가드 0행 = 사람 우선)에는 부르지
   *  않는다 — 사람이 이긴 것은 실패가 아니다. 훅 자체의 예외는 러너가 삼키고 로그만 남긴다(훅이
   *  회차를 죽이거나 실패를 두 번 세면 안 된다). 미구현 = 무동작. */
  noteAttempt?(db: Db, target: T, cause: "unparsed" | "failed"): Promise<void>;
  /** (옵셔널 — 어려우면 큰 모델로 다시, 2026-11-26) 읽힌 답이 애매해 큰 모델에 한 번 더 물을 답인가. 러너가 잡 정책에 다시 물을 칸이
   *  있을 때만 부르고(못 읽은 답은 이 훅 없이도 다시 묻는다), 큰 모델의 답이 읽히면 그 답을 적용한다. 미구현 = 못 읽은 답만 다시 묻는다. */
  escalate?(verdict: V): boolean;
};

/** 검증기 조립에 주입되는 외부 의존 묶음 — 러너가 실전 기본값(defaultHttpCheck·s2AuthorExists)을 닫아
 *  넘기고, 테스트는 스텁을 꽂는다. 새 의존은 여기 필드로 늘린다(옵셔널·기본값은 러너 몫). */
export type VerifierDeps = {
  /** URL 생사 실측 — true=2xx/3xx. **던지지 않는 계약**(benchmark/apply.ts BenchmarkApplyDeps 도크).
   *  실전 조립은 src/verify/http-check.ts(저자 스펙 §10 — 둘째 소비자가 생겨 공용 승격). */
  httpCheck: (url: string) => Promise<boolean>;
  /** S2 저자 id 실재 확인(저자 검증기 mismatch 후보 사전 확인 (i) — 저자 스펙 §5.1). 러너 기본값은
   *  `s2AuthorDetails(id) != null`(K→C 수입 1건 — §1 경계 등재는 T8). 404 = false. 그 밖의 S2 오류는
   *  httpCheck와 달리 **던진다**(s2Get 계약 통과) — 일시 장애를 "실재 없음"으로 오판해 ambiguous로
   *  영구 착지시키지 않고 종 단위 실패(failedV — 시도 수는 안 태운다)로 재시도에 맡긴다. 옵셔널인
   *  이유: 벤치마크 팩토리(BenchmarkApplyDeps)는 httpCheck만 알고, 러너가 항상 닫아 넘긴다. */
  s2AuthorExists?: (id: string) => Promise<boolean>;
  /** 근거 페이지 본문 받기(저자 검증기 현 소속 출처 확인 — 저자 스펙 §16). 러너 기본값은 src/verify/http-check.ts fetchPageText
   *  (httpCheck와 같은 관문·타임아웃 · **던지지 않는 계약**). 옵셔널인 이유는 s2AuthorExists와 같다(쓰는 검증기만 안다 · 러너가 늘 닫는다). */
  fetchPage?: (url: string) => Promise<PageText>;
};

/** 팩토리 시그니처 — 인스턴스가 아니라 팩토리인 이유: 인스턴스 목록은 조립 시점에 의존이 닫혀
 *  테스트가 스텁을 못 꽂는다(V-Task 5 실측 — 확장 준비 스펙 §4③). */
export type VerifierFactory = (deps: VerifierDeps) => Verifier<unknown, unknown>;

/**
 * 등록된 검증기 팩토리 목록 — "어떤 검증기가 존재하는가"의 단일 원천이고, 이 대입 자체가 구체
 * 검증기의 계약 적합을 tsc로 잡는 핀이다(위 메서드 이변성 주석의 그 대입). 잡 러너(src/jobs/runners/verify.ts
 * createVerifyRunners)가 이 목록에서 **이름(kind)으로** 자기 검증기 하나를 고른다 — 검증기마다 잡 하나(verify.<kind>)라
 * 목록 순서는 더 이상 예산 우선순위가 아니다(실행 구조 리뉴얼 — 각 잡이 자기 시간당 상한을 갖고 라운드로빈이 교대).
 * 저자 검증기(2026-09)가 둘째로 꽂혔다 — 기관 검증기(2026-09 T4)가 셋째로 꽂혔다 — 같은 한 줄(스펙 §2 확장성 실증 2회).
 * 인용 검증기(2026-10-04 인박스 스펙 §7)가 넷째로 꽂혔다 — 같은 한 줄 + 잡 verify.citation(ARCHITECTURE §2 L1). 출처 검증기가 다섯째.
 */
export const VERIFIER_FACTORIES: readonly VerifierFactory[] = [
  createBenchmarkVerifier,
  createAuthorVerifier, // 저자 사이클 T5 — 벤치마크 뒤(목록 순서 = 예산 우선, 스펙 §4.1)
  createInstitutionVerifier, // 기관 사이클 T4 — 저자 뒤(기관 스펙 §5.1: benchmark → author → institution)
  createCitationVerifier, // 인박스 스펙 §7 — 잡이 갈려 있어 순서는 우선순위가 아니다(라운드로빈)
  createVenueVerifier, // 인박스 스펙 §7 — 다섯째, 같은 한 줄 + 잡 verify.venue
];

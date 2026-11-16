/**
 * V 큐 공용 조각(검증 라인 스펙 §3·§4 — V-Task 5 · E-Task 3 목록 일반화 → 실행 구조 리뉴얼에서 잡 러너로 이사) —
 * 검증 집계(PassVTally)·결과 로그 한 줄(passVTargetLine)·실전 의존 기본값 닫기(closeVerifierDeps).
 *
 * **루프는 여기 없다**(최종 리뷰 M3): 검증기 목록을 예산 순서로 한 회차에 도는 구 루프와 그 대상 셈은 소비처 0으로
 * 은퇴했다. 지금 검증은 검증기 하나가 잡 하나(verify.<kind>)이고 대상 1종이 한 단위다 — 러너는
 * src/jobs/runners/verify.ts(auto 버킷 선처리 → verify 1종: buildPrompt → callLlm → parse → apply)이고, 이 파일은
 * 그 러너와 요약 계약(NoteRunSummary)이 함께 무는 조각만 소유한다:
 *   - 집계 키(outcome→요약 키 매핑 — 정본은 verifier.ts VerifyOutcomeKind 도크)
 *   - 결과 로그 어휘(outcome 라벨은 공통 어휘라 검증기마다 복제하지 않는다 — E-Task 3 일반화의 요점)
 *   - 실전 의존의 기본값을 닫는 자리(httpCheck는 src/verify/http-check.ts, s2AuthorExists는 ingest/semantic-scholar 수입)
 *
 * **순차가 계약이다**(종전과 같다): 검증기 buildPrompt는 어휘를 **호출 직전에** 재독하므로(benchmark/prompt.ts
 * 헤더), 앞 단위의 apply가 커밋된 뒤 다음 단위의 buildPrompt가 불리는 데몬의 직렬 걸음 자체가 "생성 즉시 어휘
 * 반영"의 구현이다.
 */
import type { VerifierDeps, VerifyItemKind, VerifyOutcome, VerifyOutcomeKind } from "@/verify/verifier";
import { defaultHttpCheck, fetchPageText, type PageText } from "@/verify/http-check";
import { s2AuthorDetails } from "@/ingest/semantic-scholar";

/** 실전 의존 덮어쓰기(테스트 스텁 자리) — 미지정 칸은 closeVerifierDeps가 실전 기본값으로 닫는다. */
export type VerifierDepsOverrides = {
  /** URL 생사 실측 — 미지정이면 defaultHttpCheck(실전 조립·src/verify/http-check.ts). 테스트 스텁 자리. */
  httpCheck?: (url: string) => Promise<boolean>;
  /** S2 저자 id 실재 확인 — 미지정이면 s2AuthorDetails(id) != null(verifier.ts VerifierDeps 도크 — 404만
   *  false, 그 밖의 S2 오류는 던져 종 단위 실패로). 테스트 스텁 자리(실 네트워크 0). */
  s2AuthorExists?: (id: string) => Promise<boolean>;
  /** 근거 페이지 본문 받기 — 미지정이면 fetchPageText(src/verify/http-check.ts). 테스트 스텁 자리(실 네트워크 0). */
  fetchPage?: (url: string) => Promise<PageText>;
};

/** VerifierDeps.s2AuthorExists의 실전 기본값 — K→C 수입 1건(저자 스펙 §10 §1 경계). s2AuthorDetails는
 *  404를 null로 돌려주고 그 밖의 S2 오류는 던진다(semantic-scholar.ts s2Get) → 그 계약을 통과시킨다. */
function defaultS2AuthorExists(id: string): Promise<boolean> {
  return s2AuthorDetails(id).then((d) => d != null);
}

/** 덮어쓰기 → 검증기 의존 닫기. 잡 러너(src/jobs/runners/verify.ts)의 hasWork·runOne이 **같은 함수**로 닫는다 —
 *  두 자리가 다른 기본값을 닫으면 대기 셈과 본 실행의 조립이 어긋날 수 있다(실전 기본값의 자리는 여기 하나). */
export function closeVerifierDeps(deps: VerifierDepsOverrides): VerifierDeps {
  return {
    httpCheck: deps.httpCheck ?? defaultHttpCheck,
    s2AuthorExists: deps.s2AuthorExists ?? defaultS2AuthorExists,
    fetchPage: deps.fetchPage ?? fetchPageText,
  };
}

/**
 * 단위 합계 — `job_runs.summary`에 그대로 실린다(키 이름이 계약 — `NoteRunSummary`가 잡는다).
 * outcome→키 매핑의 원천은 verifier.ts VerifyOutcomeKind 도크(**autoRejected→vListRejected** 예외
 * 포함 — 요약·로그 어휘는 "명부"). vUnparsed(파싱 실패 — pending 유지·재선정)와 failedV(예외 +
 * apply의 던지지 않는 failed 착지 **합산 한 칸**)는 뜻이 달라 안 섞는다: 깨끗한 단위에서
 * targetsV = doneV + failedV + vUnparsed. 저자 3칸(vProfiled·vCorrected·vAmbiguous — 저자 스펙 §4.6)은
 * doneV에 합산되되 판정 종류가 벤치마크와 달라 칸을 가른다(E3 이월 "공용 합산" 해소); failedV·
 * vUnparsed는 공용 유지(단위 동일 — 로그 ref가 kind를 말한다). 기관 1칸(vPromoted — 기관 스펙 §5.5, 단위 승격
 * 묶음)도 같은 규율. 인용 5칸(인박스 스펙 §7): vCitationBatches(단위 묶음 — doneV에 합산) + 쌍 단위 4칸 vSame·vDifferent·vUnsure·
 * vUnread(VerifyOutcome.items — 단위가 쌍이라 doneV·targetsV에 합산하지 않는다). 출처 3칸(인박스 스펙 §7): vVenueAssigned·
 * vVenueUnpublished·vVenueUnsure(단위 논문 — doneV에 합산, 저자 3칸과 같은 규율) + vVenueRetry(다시 볼 것 — 근거 URL이 아직 안 열려
 * 답을 미룬 논문. 실패가 아니라 성공 착지라 doneV에 합산 — verifier.ts VerifyOutcomeKind 도크).
 */
export type PassVTally = {
  targetsV: number;
  doneV: number;
  failedV: number;
  vCreated: number;
  vFolded: number;
  vOriginPaper: number;
  vRejected: number;
  vAutoApproved: number;
  vListRejected: number;
  vUnparsed: number;
  vProfiled: number;
  vCorrected: number;
  vAmbiguous: number;
  vPromoted: number;
  vCitationBatches: number;
  vSame: number;
  vDifferent: number;
  vUnsure: number;
  vUnread: number;
  vVenueAssigned: number;
  vVenueUnpublished: number;
  vVenueUnsure: number;
  vVenueRetry: number;
};

export function emptyPassVTally(targetsV: number): PassVTally {
  return {
    targetsV, doneV: 0, failedV: 0,
    vCreated: 0, vFolded: 0, vOriginPaper: 0, vRejected: 0,
    vAutoApproved: 0, vListRejected: 0, vUnparsed: 0,
    vProfiled: 0, vCorrected: 0, vAmbiguous: 0, vPromoted: 0,
    vCitationBatches: 0, vSame: 0, vDifferent: 0, vUnsure: 0, vUnread: 0,
    vVenueAssigned: 0, vVenueUnpublished: 0, vVenueUnsure: 0, vVenueRetry: 0,
  };
}

/** outcome→요약 키(verifier.ts VerifyOutcomeKind 도크가 정본). failed는 여기 없다 — addPassVFailure와
 *  같은 칸(합산)이라 addPassVResult가 직접 failedV로 보낸다. */
const OUTCOME_KEY = {
  created: "vCreated", folded: "vFolded", originPaper: "vOriginPaper",
  rejected: "vRejected", autoApproved: "vAutoApproved", autoRejected: "vListRejected",
  profiled: "vProfiled", corrected: "vCorrected", ambiguous: "vAmbiguous", // 저자(저자 스펙 §4.6)
  promoted: "vPromoted", // 기관(기관 스펙 §5.5)
  citationsChecked: "vCitationBatches", // 인용(인박스 스펙 §7)
  venueAssigned: "vVenueAssigned", venueUnpublished: "vVenueUnpublished", venueUnsure: "vVenueUnsure", // 출처(인박스 스펙 §7)
  venueRetry: "vVenueRetry", // 출처 — 다시 볼 것(근거 URL 확인 재시도)
} as const satisfies Record<Exclude<VerifyOutcomeKind, "failed">, keyof PassVTally>;

/** 항목 단위 판정 수 → 요약 키(verifier.ts VerifyItemKind 도크). */
const ITEM_KEY = {
  same: "vSame", different: "vDifferent", unsure: "vUnsure", unread: "vUnread",
} as const satisfies Record<VerifyItemKind, keyof PassVTally>;

export function addPassVResult(t: PassVTally, r: VerifyOutcome): PassVTally {
  // 항목 수는 착지 여부와 무관하게 더한다 — 실패 착지(사람 우선)는 항목이 0이라 바뀌지 않는다.
  const withItems = { ...t };
  for (const [k, n] of Object.entries(r.items ?? {}) as [VerifyItemKind, number | undefined][]) {
    if (typeof n === "number" && n > 0) withItems[ITEM_KEY[k]] += n;
  }
  if (r.outcome === "failed") return addPassVFailure(withItems); // 던지지 않는 실패 착지 — 예외와 한 칸 합산
  const key = OUTCOME_KEY[r.outcome];
  return { ...withItems, doneV: withItems.doneV + 1, [key]: withItems[key] + 1 };
}

/** 한 종이 예외로 끝났다(종 단위 격리 — D의 addEnrichFailure 동형). */
export function addPassVFailure(t: PassVTally): PassVTally {
  return { ...t, failedV: t.failedV + 1 };
}

/** 파싱 실패(파서 빈손) — 실패가 아니라 "판정 없음"이다: 카드 pending 유지·억제 뒤 재선정. */
export function addPassVUnparsed(t: PassVTally): PassVTally {
  return { ...t, vUnparsed: t.vUnparsed + 1 };
}

/**
 * 대상 하나의 결과 로그 — `ref`는 러너가 조립한 `name/targetLabel`(kind 접두 규율), `extras`는 그
 * 검증기의 resultLogParts(요약 키 밖 확장 관측 — 벤치마크의 droppedLinks류는 이 조각이 운영자가 보는
 * **유일한 창**이다). outcome 라벨은 공통 어휘라 여기(러너 쪽) 소유 — 검증기마다 라벨 맵을 복제하지
 * 않는다(E-Task 3 일반화의 요점).
 */
export function passVTargetLine(ref: string, r: VerifyOutcome, extras: readonly string[]): string {
  // failed 착지(apply의 던지지 않는 실패)는 예외 경로(러너 catch의 '실패 <ref>: 사유')와 **한 형식**이다(V-Task 5
  // 리뷰 minor 4 — D의 '실패 kind/slug' 관례): '완료(Pass V) … → 실패'는 접두가 착지 오독을
  // 만든다(완료가 아니다 — 카드 pending 유지·재선정). enrichDoneLine이 성공 전용인 것과
  // 동형 판단이되, 형식 분기를 호출부에 두 번 적지 않으려고 여기서 가른다.
  if (r.outcome === "failed") return `실패 ${ref}: ${r.failReason ?? "사유 미상"}`;
  const label: Record<Exclude<VerifyOutcomeKind, "failed">, string> = {
    created: "생성", folded: "접힘", originPaper: "원논문", rejected: "거절",
    autoApproved: "어휘 일치 승인(호출 0)", autoRejected: "명부 일치 거절(호출 0)",
    profiled: "프로필", corrected: "교정", ambiguous: "모호", // 저자(저자 스펙 §4.6) — kind는 ref가 말한다
    promoted: "승격", // 기관(기관 스펙 §5.5) — slug 자리는 batchId
    citationsChecked: "인용 확인", // 인용(인박스 스펙 §7) — slug 자리는 batchId, 쌍 판정 수는 extras(resultLogParts)
    venueAssigned: "출처 확정", venueUnpublished: "출처 없음", venueUnsure: "출처 못 정함", // 출처(인박스 스펙 §7) — slug 자리는 논문 id
    venueRetry: "다시 볼 것", // 출처 — 근거 URL 확인 재시도(사유·시도 수는 extras)
  };
  return [`완료(Pass V) ${ref} → ${label[r.outcome]}(${r.slug}) — 카드 ${r.cards}장`, ...extras].join("·");
}

// Verifier 계약 적합의 컴파일 타임 핀은 verifier.ts의 VERIFIER_FACTORIES 등록(대입)이 담당한다 —
// 조각의 시그니처가 계약과 어긋나면 그쪽 tsc가 터진다(중복 핀을 여기 두지 않는다).

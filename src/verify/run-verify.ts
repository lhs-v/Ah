/**
 * V 큐 배선(검증 라인 스펙 §3·§4 — V-Task 5 · E-Task 3에서 목록 루프로 일반화) — 검증기 목록
 * (VERIFIER_FACTORIES)을 순서대로: 선별 → auto 버킷 즉시 처리 → verify 순차(프롬프트 → LLM → 파서 →
 * 인입), 그리고 회차 합계. run-enrich.ts 동형의 판단 배치다:
 *
 * **왜 러너(scripts/note-run.ts)가 아니라 여기인가.** 러너는 import하면 main()이 돌고 callProvider(공급자 모듈 경유)가
 * execFileSync 직결이라 테스트가 못 부른다. 그런데 V 큐에서 제일 미묘한 판단들이 전부 이 배선에
 * 산다 — auto 버킷을 LLM 없이 먼저 비우는 순서, **한 회차 안의 순차 처리**(생성 직후 다음 프롬프트
 * 어휘에 반영 — 스펙 §4: 같은 회차의 wmt-14-en-de·wmt-2014-en-de가 병렬이면 파편 2행, 순차면
 * 1생성+1접힘), 파싱 실패의 빈손 착지(카드 pending 유지), 종 단위 실패 격리. 그래서 LLM 호출만
 * 주입받고(callLlm) 루프 전체를 여기 둔다 — 러너에는 callProvider(공급자 모듈 경유)를 닫아 넘기는 한 줄과 로그만 남는다.
 *
 * **순차가 계약이다.** 검증기 buildPrompt는 어휘를 **호출 직전에** 재독하므로(benchmark/prompt.ts
 * 헤더), 앞 대상의 apply가 커밋된 뒤 다음 buildPrompt를 부르는 이 루프의 순서 자체가 "생성 즉시
 * 어휘 반영"의 구현이다. 파서의 화이트리스트도 같은 빌드가 돌려준 어휘를 쓴다(단일 원천 —
 * createBenchmarkVerifier의 클로저 어댑트, benchmark/factory.ts).
 *
 * **이 러너는 검증기를 모른다** — T·V 불문 계약(verifier.ts)의 조각만 잇고, 로그의 kind 접두
 * (`name/targetLabel`)·집계(VerifyOutcome→요약 키)·예산 배분만 소유한다. 벤치마크 구체 조립
 * (createBenchmarkVerifier)은 E-Task 3에서 benchmark/factory.ts로 이사했고, 실전 의존의 기본값을 닫는
 * 자리(closeVerifierDeps — httpCheck는 src/verify/http-check.ts, s2AuthorExists는 ingest/semantic-scholar
 * 수입)만 여기 남는다. 저자 T3(저자 스펙 §4.7·§4.8): 옵셔널 훅 2종(targetNote·noteAttempt)의 호출 자리와
 * 굶김 가시화 로그 2줄(선별 줄의 검증기 이름·예산 소진 시 건너뛴 이름 목록)이 이 파일에 추가됐다.
 */
import type { Db } from "@/db/client";
import {
  VERIFIER_FACTORIES,
  type Verifier, type VerifierDeps, type VerifierFactory, type VerifierSelection,
  type VerifyOutcome, type VerifyOutcomeKind,
} from "@/verify/verifier";
import { defaultHttpCheck } from "@/verify/http-check";
import { s2AuthorDetails } from "@/ingest/semantic-scholar";
import { formatRunError } from "@/ops/job-runs";

export type RunVerifyDeps = {
  /** `claude -p` 호출 — 러너가 model·effort를 닫아 넘긴다(run-enrich EnrichDeps.callLlm 동형).
   *  둘째 인자는 검증기의 allowedTools 선언이 **그대로** 흐른다(V는 ["WebSearch"] — 람다는 통과뿐). */
  callLlm: (prompt: string, allowedTools?: readonly string[]) => string;
  /** 진행 로그. LLM 호출 **전에** 대상을 찍는다(D 동형 — 어느 종에서 멈췄는지 보여야 한다). */
  log?: (msg: string) => void;
  /** URL 생사 실측 — 미지정이면 defaultHttpCheck(실전 조립·src/verify/http-check.ts). 테스트 스텁 자리. */
  httpCheck?: (url: string) => Promise<boolean>;
  /** S2 저자 id 실재 확인 — 미지정이면 s2AuthorDetails(id) != null(verifier.ts VerifierDeps 도크 — 404만
   *  false, 그 밖의 S2 오류는 던져 종 단위 실패로). 테스트 스텁 자리(실 네트워크 0). */
  s2AuthorExists?: (id: string) => Promise<boolean>;
  /**
   * 종료 요청(T9 §7.6) — **종 사이마다** 묻고 true면 남은 종을 건너뛰고 지금까지 집계를 돌려준다.
   * 상주 데몬이 SIGTERM을 받았을 때 "진행 중 호출을 마치고 종료한다(최대 15분)"를 지키기 위한 훅이다:
   * 이게 없으면 예산 5짜리 검증 배치가 안내의 다섯 배를 끈다.
   *
   * 왜 "예산을 1씩 쪼개 여러 번 부르기"가 아닌가(리뷰 R2): 선별은 **순수 읽기**(created_at asc
   * 결정론)라 쪼개 부르면 실패·파싱 실패한 top-1이 매 호출 다시 뽑힌다 — 벤치마크는 noteAttempt가
   * 없어 카드가 pending 그대로이고(같은 대상을 예산만큼 태운다), 저자·기관은 attempts 상한 3이 한
   * 배치 안에서 소진된다. "파싱 실패 → **다음 회차** 재선정"이 이 모듈의 계약이므로, 예산은 한 번에
   * 주고 멈춤만 묻는다.
   *
   * 미지정이면 종전과 완전히 같다(`--once` 경로는 이 인자를 넘기지 않는다).
   */
  shouldStop?: () => boolean;
};

/** VerifierDeps.s2AuthorExists의 실전 기본값 — K→C 수입 1건(저자 스펙 §10 §1 경계). s2AuthorDetails는
 *  404를 null로 돌려주고 그 밖의 S2 오류는 던진다(semantic-scholar.ts s2Get) → 그 계약을 통과시킨다. */
function defaultS2AuthorExists(id: string): Promise<boolean> {
  return s2AuthorDetails(id).then((d) => d != null);
}

/** 러너 의존 → 검증기 의존 닫기. runVerify·countVerifyTargets가 **같은 함수**로 닫는다 — 두 자리가 다른
 *  기본값을 닫으면 "대상 0건" 셈(note-run 게이트)과 본 실행의 조립이 어긋날 수 있다.
 *  잡 러너(src/jobs/runners/verify.ts)도 이 함수로 닫는다(export 이유 — 실전 기본값의 자리는 여기 하나). */
export function closeVerifierDeps(deps: Pick<RunVerifyDeps, "httpCheck" | "s2AuthorExists">): VerifierDeps {
  return {
    httpCheck: deps.httpCheck ?? defaultHttpCheck,
    s2AuthorExists: deps.s2AuthorExists ?? defaultS2AuthorExists,
  };
}

/**
 * 회차 합계 — `job_runs.summary`에 그대로 실린다(키 이름이 계약 — `NoteRunSummary`가 잡는다).
 * outcome→키 매핑의 원천은 verifier.ts VerifyOutcomeKind 도크(**autoRejected→vListRejected** 예외
 * 포함 — 요약·로그 어휘는 "명부"). vUnparsed(파싱 실패 — pending 유지·재선정)와 failedV(예외 +
 * apply의 던지지 않는 failed 착지 **합산 한 칸**)는 뜻이 달라 안 섞는다: 깨끗한 회차에서
 * targetsV = doneV + failedV + vUnparsed. 저자 3칸(vProfiled·vCorrected·vAmbiguous — 저자 스펙 §4.6)은
 * doneV에 합산되되 판정 종류가 벤치마크와 달라 칸을 가른다(E3 이월 "공용 합산" 해소); failedV·
 * vUnparsed는 공용 유지(단위 동일 — 로그 ref가 kind를 말한다). 기관 1칸(vPromoted — 기관 스펙 §5.5, 단위 승격
 * 묶음)도 같은 규율.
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
};

export function emptyPassVTally(targetsV: number): PassVTally {
  return {
    targetsV, doneV: 0, failedV: 0,
    vCreated: 0, vFolded: 0, vOriginPaper: 0, vRejected: 0,
    vAutoApproved: 0, vListRejected: 0, vUnparsed: 0,
    vProfiled: 0, vCorrected: 0, vAmbiguous: 0, vPromoted: 0,
  };
}

/** outcome→요약 키(verifier.ts VerifyOutcomeKind 도크가 정본). failed는 여기 없다 — addPassVFailure와
 *  같은 칸(합산)이라 addPassVResult가 직접 failedV로 보낸다. */
const OUTCOME_KEY = {
  created: "vCreated", folded: "vFolded", originPaper: "vOriginPaper",
  rejected: "vRejected", autoApproved: "vAutoApproved", autoRejected: "vListRejected",
  profiled: "vProfiled", corrected: "vCorrected", ambiguous: "vAmbiguous", // 저자(저자 스펙 §4.6)
  promoted: "vPromoted", // 기관(기관 스펙 §5.5)
} as const satisfies Record<Exclude<VerifyOutcomeKind, "failed">, keyof PassVTally>;

export function addPassVResult(t: PassVTally, r: VerifyOutcome): PassVTally {
  if (r.outcome === "failed") return addPassVFailure(t); // 던지지 않는 실패 착지 — 예외와 한 칸 합산
  const key = OUTCOME_KEY[r.outcome];
  return { ...t, doneV: t.doneV + 1, [key]: t[key] + 1 };
}

/** 한 종이 예외로 끝났다(종 단위 격리 — 다음 종으로. D의 addEnrichFailure 동형). */
export function addPassVFailure(t: PassVTally): PassVTally {
  return { ...t, failedV: t.failedV + 1 };
}

/** 파싱 실패(파서 빈손) — 실패가 아니라 "판정 없음"이다: 카드 pending 유지·다음 회차 재선정. */
export function addPassVUnparsed(t: PassVTally): PassVTally {
  return { ...t, vUnparsed: t.vUnparsed + 1 };
}

/** 회차 로그 1줄(스펙 §3 관측 — 칸 구성은 플랜 V-Task 5 문구가 정본: 스펙의 여섯 칸에 '어휘' 칸을
 *  더한 일곱 칸). 파싱 실패는 있을 때만 잇는다 — 없는데 매번 찍으면 소음이고, 있는데 안 찍으면
 *  재선정 루프(다음 회차 같은 대상 재호출)가 로그에서 안 보인다. 저자 3칸(저자 스펙 §4.6)도 같은
 *  관례(각각 >0일 때만) — 벤치마크만 도는 회차의 로그 바이트를 바꾸지 않는다. */
export function passVDoneLine(t: PassVTally): string {
  let line = `검증 ${t.targetsV}종: 생성 ${t.vCreated}·접힘 ${t.vFolded}·원논문 ${t.vOriginPaper}`
    + `·거절 ${t.vRejected}·어휘 ${t.vAutoApproved}·명부 ${t.vListRejected}·실패 ${t.failedV}`;
  if (t.vUnparsed > 0) line += `·파싱실패 ${t.vUnparsed}`;
  if (t.vProfiled > 0) line += `·프로필 ${t.vProfiled}`;
  if (t.vCorrected > 0) line += `·교정 ${t.vCorrected}`;
  if (t.vAmbiguous > 0) line += `·모호 ${t.vAmbiguous}`;
  if (t.vPromoted > 0) line += `·승격 ${t.vPromoted}`;
  return line;
}

/**
 * 대상 하나의 결과 로그 — `ref`는 러너가 조립한 `name/targetLabel`(kind 접두 규율), `extras`는 그
 * 검증기의 resultLogParts(요약 키 밖 확장 관측 — 벤치마크의 droppedLinks류는 이 조각이 운영자가 보는
 * **유일한 창**이다). outcome 라벨은 공통 어휘라 여기(러너) 소유 — 검증기마다 라벨 맵을 복제하지
 * 않는다(E-Task 3 일반화의 요점).
 */
export function passVTargetLine(ref: string, r: VerifyOutcome, extras: readonly string[]): string {
  // failed 착지(apply의 던지지 않는 실패)는 예외 경로(runVerify catch)와 **한 형식**이다(V-Task 5
  // 리뷰 minor 4 — D의 '실패 kind/slug' 관례): '완료(Pass V) … → 실패'는 접두가 착지 오독을
  // 만든다(완료가 아니다 — 카드 pending 유지·다음 회차 재선정). enrichDoneLine이 성공 전용인 것과
  // 동형 판단이되, 형식 분기를 호출부에 두 번 적지 않으려고 여기서 가른다.
  if (r.outcome === "failed") return `실패 ${ref}: ${r.failReason ?? "사유 미상"}`;
  const label: Record<Exclude<VerifyOutcomeKind, "failed">, string> = {
    created: "생성", folded: "접힘", originPaper: "원논문", rejected: "거절",
    autoApproved: "어휘 일치 승인(호출 0)", autoRejected: "명부 일치 거절(호출 0)",
    profiled: "프로필", corrected: "교정", ambiguous: "모호", // 저자(저자 스펙 §4.6) — kind는 ref가 말한다
    promoted: "승격", // 기관(기관 스펙 §5.5) — slug 자리는 batchId
  };
  return [`완료(Pass V) ${ref} → ${label[r.outcome]}(${r.slug}) — 카드 ${r.cards}장`, ...extras].join("·");
}

/** 회차 예산 판정용 대상 수(전 검증기 3버킷 합) — note-run의 "대상 0건이면 기록 없이 종료" 판정 재료.
 *  select는 순수 읽기라(계약) 본 실행(runVerify)의 재선별과 어긋나지 않는다(단일 러너·결정론 순서).
 *  예산 배분(목록 순서 소진)도 runVerify와 같은 셈이어야 수가 안 어긋난다. 예산 0이면 세지 않는다 —
 *  runVerify와 같은 게이트(0 = V 큐를 아예 돌지 않는다). httpCheck는 조립상 필요할 뿐 select가 안
 *  부른다(순수 읽기 계약 — 실 네트워크 0). `factories`는 테스트 전용 주입(목록 합산의 결정 검증) —
 *  실전 호출(note-run)은 기본값. */
export async function countVerifyTargets(
  db: Db,
  limit: number,
  factories: readonly VerifierFactory[] = VERIFIER_FACTORIES,
): Promise<number> {
  if (limit <= 0) return 0;
  const verifierDeps = closeVerifierDeps({});
  let budget = limit;
  let count = 0;
  for (const factory of factories) {
    if (budget <= 0) break; // runVerify와 같은 소진 게이트 — 앞 검증기가 예산을 다 쓰면 뒤는 안 센다
    const sel = await factory(verifierDeps).select(db, budget);
    count += sel.autoApprove.length + sel.autoReject.length + sel.verify.length;
    budget -= sel.verify.length;
  }
  return count;
}

/**
 * V 큐 한 회차 — 검증기 목록을 순서대로, 검증기마다 같은 순서 계약으로:
 *   1. auto 버킷 먼저(호출 0 — 예산 무소비): autoApprove(어휘 일치) → autoReject(명부 일치).
 *   2. verify 버킷 **순차**: 대상마다 buildPrompt(어휘 재독) → callLlm → parse → apply. 앞 생성이
 *      뒤 프롬프트의 fold 후보에 실리는 것이 이 순서의 전부다(헤더).
 * **예산은 목록 순서대로 소진한다**(확장 준비 스펙 §4⑧ — verifyLimit 단일 수 유지): 검증기의 verify
 * 선별 수만큼 차감하고(선별 수 = LLM 호출 시도 수 — 파싱 실패도 호출은 나갔다) 남은 예산이 다음
 * 검증기의 limit이 된다. 소진되면 뒤 검증기는 **auto 버킷까지 통째로 건너뛴다** — limit 0 게이트와
 * 같은 논리(auto 즉시 처리도 '산출'이라 예산 게이트가 큐를 닫는다). 목록 순서가 곧 우선순위다.
 * 실패 격리는 두 겹: 종 단위 try(한 종의 예외가 회차를 죽이지 않는다 — D 동형 · ref 조립 훅 포함) +
 * 검증기 단위 try(조립·선별 — 한 검증기의 실패가 다음 검증기·이미 쌓인 집계를 죽이지 않는다).
 * 훅·조립을 try 안에 두는 것이 "던지지 않는 계약"의 봉인이다(리뷰 minor 2). 파싱 실패는 vUnparsed로
 * 따로 센다(카드 pending 유지 — 다음 회차 재선정, 회차 예산이 재시도 상한).
 * limit<=0이면 아무것도 안 한다 — auto 버킷 즉시 처리도 '산출'이라(정책 0 = 검수 전 배치 방지·
 * run-budget "0이면 V 큐를 아예 돌지 않는다") 예산 게이트가 큐 전체를 닫는다.
 * `factories`는 테스트 전용 주입(목록 순회·예산 소진·격리의 결정 검증) — 실전(note-run)은 기본값.
 * 예산 소진 break는 남은 검증기 이름을 로그한다(저자 스펙 §4.8 — 목록 순서 기아의 유일한 관측 창).
 * 옵셔널 훅 targetNote·noteAttempt의 호출 자리(둘 다 try 안·noteAttempt 예외는 삼킨다).
 */
export async function runVerify(
  db: Db,
  limit: number,
  deps: RunVerifyDeps,
  factories: readonly VerifierFactory[] = VERIFIER_FACTORIES,
): Promise<PassVTally> {
  if (limit <= 0) return emptyPassVTally(0);
  const verifierDeps = closeVerifierDeps(deps);
  let tally = emptyPassVTally(0);
  let budget = limit;

  // 재시도 기록 훅(저자 스펙 §4.7) — 옵셔널이라 미구현(벤치마크)이면 무동작. 훅의 예외는 **여기서 끝난다**
  // (삼키고 로그만): 훅이 던져 tally를 한 번 더 실패로 세거나 회차를 죽이면 "던지지 않는 계약"의 관통이다.
  // 저자 구현은 롤백된 트랜잭션 밖 단일 문장(verify_attempts + 1)이라 실패해도 다음 회차가 같은 대상을
  // 다시 집을 뿐이다(기아 상한은 그때 센다).
  const noteAttempt = async (
    v: Verifier<unknown, unknown>, target: unknown, cause: "unparsed" | "failed", ref: string,
  ): Promise<void> => {
    try {
      await v.noteAttempt?.(db, target, cause);
    } catch (e) {
      deps.log?.(`재시도 기록 실패 ${ref}: ${formatRunError(e)}`);
    }
  };

  for (let i = 0; i < factories.length; i++) {
    const factory = factories[i];
    // 종료 요청은 **선별보다 먼저** 본다 — 멈출 참인데 새 대상을 뽑으면 그 종은 이 회차 집계에만
    // 실리고 처리되지 않는다(targetsV가 거짓말한다). 여기서 끊으면 아예 보지 않은 것이 된다.
    if (deps.shouldStop?.()) { deps.log?.("종료 요청 — 남은 검증은 다음 회차가 잇는다"); break; }
    if (budget <= 0) {
      // 예산 소진 — 뒤 검증기는 auto 버킷까지 건너뛴다(헤더의 게이트 논리). 굶김을 로그가 말한다(저자 스펙
      // §4.8 — 목록 순서 기아의 관측 창; /status 대기 카드는 T8). 이름은 조립(팩토리 호출)로만 얻는다 —
      // 조립은 값싼 클로저이고 select는 부르지 않는다(순수·예산 무소비). 조립이 던지는 검증기는 '?'
      // (식별 불가여도 건너뜀 사실은 남는다 — 선별 실패 로그의 폴백과 같은 규율).
      const skipped = factories.slice(i).map((f) => {
        try { return f(verifierDeps).name; } catch { return "?"; }
      });
      deps.log?.(`예산 소진 — ${skipped.join("·")} 건너뜀`);
      break;
    }
    // 검증기 단위 격리(V-Task 5 리뷰 minor 1 → E-Task 3 리뷰 minor 1·2 확장) — 조립(factory)·선별은
    // 종 단위 try 밖이던 던짐 지점이다: 여기서 던지면 러너의 recordRun이 회차 summary를 {error}로
    // 대체해 **이미 끝난 A·B 집계가 이력에서 사라진다**. 격리를 러너(scripts/ — 테스트가 못 닿는다)가
    // 아니라 여기 두는 이유는 D와 달리 V의 루프 전체가 이 파일에 살기 때문이다: 이 try로 runVerify는
    // **던지지 않는 계약**이 되고(아래 종 단위 try와 합쳐서), 러너는 반환 tally를 요약에 싣기만 한다.
    // 목록화 후 격리 단위는 검증기다 — 한 검증기의 조립·선별 실패는 **그 검증기만** 스킵(뒤 검증기
    // 진행·이미 쌓인 tally 보존 — 로그가 검증기 이름을 말한다). A·B 요약 보존·D 진행은 러너 구조상
    // 자동이다. '?'는 조립 자체가 던져 이름조차 없는 경우의 폴백(식별 불가여도 실패는 로그에 남는다).
    let verifier: Verifier<unknown, unknown> | undefined;
    let sel: VerifierSelection<unknown>;
    try {
      verifier = factory(verifierDeps);
      sel = await verifier.select(db, budget);
    } catch (e) {
      deps.log?.(`실패 V 큐 선별(${verifier?.name ?? "?"}): ${formatRunError(e)} — 이 검증기만 스킵(뒤 검증기·A·B·D 집계 보존)`);
      continue;
    }
    tally = {
      ...tally,
      targetsV: tally.targetsV + sel.autoApprove.length + sel.autoReject.length + sel.verify.length,
    };
    // 선별 줄에 검증기 이름(저자 스펙 §4.8 — 둘째 검증기부터 어느 선별인지 식별). 예산 칸은 그 시점 잔여.
    deps.log?.(
      `V 큐 선별(${verifier.name}) — 어휘 ${sel.autoApprove.length}·명부 ${sel.autoReject.length}·검증 ${sel.verify.length}종(예산 ${budget})`,
    );

    // 1. auto 버킷 — LLM 없이 끝나는 대상부터 비운다(스펙 §4 선별 갈래 1·2의 *실행* — select는 순수
    //    읽기). 실행은 계약 멤버(applyAutoApprove/applyAutoReject — E-Task 3 승격)로: 러너는 검증기
    //    구체 함수를 모른다. 람다로 감싸 메서드 추출의 this 유실을 원천 차단한다.
    const autoJobs: { target: unknown; run: (d: Db, t: unknown) => Promise<VerifyOutcome> }[] = [
      ...sel.autoApprove.map((target) => ({ target, run: (d: Db, t: unknown) => verifier.applyAutoApprove(d, t) })),
      ...sel.autoReject.map((target) => ({ target, run: (d: Db, t: unknown) => verifier.applyAutoReject(d, t) })),
    ];
    for (const { target, run } of autoJobs) {
      // ref 조립(targetLabel 훅)도 try 안이다 — 훅이 던지면(무던짐 계약 위반 검증기) 그 대상만 실패
      // 착지시킨다(E-Task 3 리뷰 minor 2: try 밖 훅 호출은 "던지지 않는 계약"의 관통 구멍 —
      // recordRun의 {error} 대체로 A·B 집계가 소실된다). '?'는 라벨 불명 폴백 — 식별 불가여도 실패는
      // 로그에 남는다.
      let ref = `${verifier.name}/?`;
      try {
        ref = `${verifier.name}/${verifier.targetLabel(target)}`;
        const r = await run(db, target);
        tally = addPassVResult(tally, r);
        deps.log?.(passVTargetLine(ref, r, verifier.resultLogParts(r)));
      } catch (e) {
        tally = addPassVFailure(tally);
        deps.log?.(`실패 ${ref}: ${formatRunError(e)}`);
      }
    }

    // 2. verify 버킷 — 순차(헤더의 계약). await가 대상 사이의 순서를 강제한다.
    let stopped = false;
    for (let v = 0; v < sel.verify.length; v++) {
      const target = sel.verify[v];
      // 종 사이 종료 요청 — 진행 중인 한 종은 마치고, 남은 종은 손대지 않는다(카드 pending 유지 =
      // 다음 회차 재선정. 이 회차의 targetsV는 선별 수 그대로라 "본 종 > 처리한 종"이 그 표시다).
      if (deps.shouldStop?.()) {
        deps.log?.(`종료 요청 — ${verifier.name} 남은 ${sel.verify.length - v}종은 다음 회차가 잇는다`);
        stopped = true;
        break;
      }
      let ref = `${verifier.name}/?`; // 라벨 훅 실패 폴백 — 위 auto 루프와 동일 근거(리뷰 minor 2)
      try {
        ref = `${verifier.name}/${verifier.targetLabel(target)}`;
        // 진행 로그 — targetNote 훅이 있으면 그 설명(저자: "initial · 서재 8편 · 겹침 8/8"), 없으면
        // "카드 N장"(벤치마크 — 로그 바이트 불변). 훅 호출은 try 안(무던짐 계약의 봉인 — 위와 같은 근거).
        const note = verifier.targetNote ? verifier.targetNote(target) : `카드 ${verifier.cardCount(target)}장`;
        deps.log?.(`Pass V: ${ref} — ${note}`);
        const prompt = await verifier.buildPrompt(db, target);
        const raw = deps.callLlm(prompt, verifier.allowedTools);
        const verdict = verifier.parse(raw);
        if (verdict == null) {
          tally = addPassVUnparsed(tally);
          deps.log?.(`파싱 실패 ${ref} — 카드 pending 유지(다음 회차 재선정)`);
          await noteAttempt(verifier, target, "unparsed", ref); // 재시도 경로 1(저자 스펙 §4.7)
          continue;
        }
        const r = await verifier.apply(db, target, verdict);
        tally = addPassVResult(tally, r); // failed 착지(가드 0행 = 사람 우선)는 재시도로 세지 않는다
        deps.log?.(passVTargetLine(ref, r, verifier.resultLogParts(r)));
      } catch (e) {
        tally = addPassVFailure(tally);
        deps.log?.(`실패 ${ref}: ${formatRunError(e)}`);
        await noteAttempt(verifier, target, "failed", ref); // 재시도 경로 2 — 예외도 센다(영구 실패 저자의 예산 점유 차단)
      }
    }

    // 종료 요청으로 끊었으면 뒤 검증기도 보지 않는다(같은 요청이 그쪽에도 유효하다).
    if (stopped) break;
    // 예산 차감 — 선별 수 기준(파싱 실패·예외도 호출·시도는 나갔다). select가 budget으로 잘라 오므로
    // 음수가 되지 않는다.
    budget -= sel.verify.length;
  }
  return tally;
}

// Verifier 계약 적합의 컴파일 타임 핀은 verifier.ts의 VERIFIER_FACTORIES 등록(대입)이 담당한다 —
// 조각의 시그니처가 계약과 어긋나면 그쪽 tsc가 터진다(중복 핀을 여기 두지 않는다).

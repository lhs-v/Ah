/**
 * V 큐 배선(검증 라인 스펙 §3·§4 — V-Task 5 · E-Task 3에서 목록 루프로 일반화) — 검증기 목록
 * (VERIFIER_FACTORIES)을 순서대로: 선별 → auto 버킷 즉시 처리 → verify 순차(프롬프트 → LLM → 파서 →
 * 인입), 그리고 회차 합계. run-pass-d.ts 동형의 판단 배치다:
 *
 * **왜 러너(scripts/note-run.ts)가 아니라 여기인가.** 러너는 import하면 main()이 돌고 claudeP가
 * execFileSync 직결이라 테스트가 못 부른다. 그런데 V 큐에서 제일 미묘한 판단들이 전부 이 배선에
 * 산다 — auto 버킷을 LLM 없이 먼저 비우는 순서, **한 회차 안의 순차 처리**(생성 직후 다음 프롬프트
 * 어휘에 반영 — 스펙 §4: 같은 회차의 wmt-14-en-de·wmt-2014-en-de가 병렬이면 파편 2행, 순차면
 * 1생성+1접힘), 파싱 실패의 빈손 착지(카드 pending 유지), 종 단위 실패 격리. 그래서 LLM 호출만
 * 주입받고(callLlm) 루프 전체를 여기 둔다 — 러너에는 claudeP를 닫아 넘기는 한 줄과 로그만 남는다.
 *
 * **순차가 계약이다.** 검증기 buildPrompt는 어휘를 **호출 직전에** 재독하므로(benchmark/prompt.ts
 * 헤더), 앞 대상의 apply가 커밋된 뒤 다음 buildPrompt를 부르는 이 루프의 순서 자체가 "생성 즉시
 * 어휘 반영"의 구현이다. 파서의 화이트리스트도 같은 빌드가 돌려준 어휘를 쓴다(단일 원천 —
 * createBenchmarkVerifier의 클로저 어댑트, benchmark/factory.ts).
 *
 * **이 러너는 검증기를 모른다** — T·V 불문 계약(verifier.ts)의 조각만 잇고, 로그의 kind 접두
 * (`name/targetLabel`)·집계(VerifyOutcome→요약 키)·예산 배분만 소유한다. 벤치마크 구체 조립
 * (createBenchmarkVerifier·defaultHttpCheck)은 E-Task 3에서 benchmark/factory.ts로 이사했고, 실전
 * 의존의 기본값을 닫는 자리(deps.httpCheck ?? defaultHttpCheck)만 여기 남는다.
 */
import type { Db } from "@/db/client";
import {
  VERIFIER_FACTORIES,
  type Verifier, type VerifierDeps, type VerifierFactory, type VerifierSelection,
  type VerifyOutcome, type VerifyOutcomeKind,
} from "@/verify/verifier";
import { defaultHttpCheck } from "@/verify/benchmark/factory";
import { formatRunError } from "@/ops/job-runs";

export type RunVerifyDeps = {
  /** `claude -p` 호출 — 러너가 model·effort를 닫아 넘긴다(run-pass-d PassDDeps.callLlm 동형).
   *  둘째 인자는 검증기의 allowedTools 선언이 **그대로** 흐른다(V는 ["WebSearch"] — 람다는 통과뿐). */
  callLlm: (prompt: string, allowedTools?: readonly string[]) => string;
  /** 진행 로그. LLM 호출 **전에** 대상을 찍는다(D 동형 — 어느 종에서 멈췄는지 보여야 한다). */
  log?: (msg: string) => void;
  /** URL 생사 실측 — 미지정이면 defaultHttpCheck(실전 조립·benchmark/factory.ts). 테스트 스텁 자리. */
  httpCheck?: (url: string) => Promise<boolean>;
};

/**
 * 회차 합계 — `job_runs.summary`에 그대로 실린다(키 이름이 계약 — `NoteRunSummary`가 잡는다).
 * outcome→키 매핑의 원천은 verifier.ts VerifyOutcomeKind 도크(**autoRejected→vListRejected** 예외
 * 포함 — 요약·로그 어휘는 "명부"). vUnparsed(파싱 실패 — pending 유지·재선정)와 failedV(예외 +
 * apply의 던지지 않는 failed 착지 **합산 한 칸**)는 뜻이 달라 안 섞는다: 깨끗한 회차에서
 * targetsV = doneV + failedV + vUnparsed. **키 집합은 전 검증기 공용**(확장 준비 스펙 §4⑦ —
 * 검증기별 칸 분리는 둘째 검증기 스펙으로 명시 이월).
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
};

export function emptyPassVTally(targetsV: number): PassVTally {
  return {
    targetsV, doneV: 0, failedV: 0,
    vCreated: 0, vFolded: 0, vOriginPaper: 0, vRejected: 0,
    vAutoApproved: 0, vListRejected: 0, vUnparsed: 0,
  };
}

/** outcome→요약 키(verifier.ts VerifyOutcomeKind 도크가 정본). failed는 여기 없다 — addPassVFailure와
 *  같은 칸(합산)이라 addPassVResult가 직접 failedV로 보낸다. */
const OUTCOME_KEY = {
  created: "vCreated", folded: "vFolded", originPaper: "vOriginPaper",
  rejected: "vRejected", autoApproved: "vAutoApproved", autoRejected: "vListRejected",
} as const satisfies Record<Exclude<VerifyOutcomeKind, "failed">, keyof PassVTally>;

export function addPassVResult(t: PassVTally, r: VerifyOutcome): PassVTally {
  if (r.outcome === "failed") return addPassVFailure(t); // 던지지 않는 실패 착지 — 예외와 한 칸 합산
  const key = OUTCOME_KEY[r.outcome];
  return { ...t, doneV: t.doneV + 1, [key]: t[key] + 1 };
}

/** 한 종이 예외로 끝났다(종 단위 격리 — 다음 종으로. D의 addPassDFailure 동형). */
export function addPassVFailure(t: PassVTally): PassVTally {
  return { ...t, failedV: t.failedV + 1 };
}

/** 파싱 실패(파서 빈손) — 실패가 아니라 "판정 없음"이다: 카드 pending 유지·다음 회차 재선정. */
export function addPassVUnparsed(t: PassVTally): PassVTally {
  return { ...t, vUnparsed: t.vUnparsed + 1 };
}

/** 회차 로그 1줄(스펙 §3 관측 — 칸 구성은 플랜 V-Task 5 문구가 정본: 스펙의 여섯 칸에 '어휘' 칸을
 *  더한 일곱 칸). 파싱 실패는 있을 때만 잇는다 — 없는데 매번 찍으면 소음이고, 있는데 안 찍으면
 *  재선정 루프(다음 회차 같은 대상 재호출)가 로그에서 안 보인다. */
export function passVDoneLine(t: PassVTally): string {
  const base = `검증 ${t.targetsV}종: 생성 ${t.vCreated}·접힘 ${t.vFolded}·원논문 ${t.vOriginPaper}`
    + `·거절 ${t.vRejected}·어휘 ${t.vAutoApproved}·명부 ${t.vListRejected}·실패 ${t.failedV}`;
  return t.vUnparsed > 0 ? `${base}·파싱실패 ${t.vUnparsed}` : base;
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
  // 만든다(완료가 아니다 — 카드 pending 유지·다음 회차 재선정). passDDoneLine이 성공 전용인 것과
  // 동형 판단이되, 형식 분기를 호출부에 두 번 적지 않으려고 여기서 가른다.
  if (r.outcome === "failed") return `실패 ${ref}: ${r.failReason ?? "사유 미상"}`;
  const label: Record<Exclude<VerifyOutcomeKind, "failed">, string> = {
    created: "생성", folded: "접힘", originPaper: "원논문", rejected: "거절",
    autoApproved: "어휘 일치 승인(호출 0)", autoRejected: "명부 일치 거절(호출 0)",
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
  const verifierDeps: VerifierDeps = { httpCheck: defaultHttpCheck };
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
 */
export async function runVerify(
  db: Db,
  limit: number,
  deps: RunVerifyDeps,
  factories: readonly VerifierFactory[] = VERIFIER_FACTORIES,
): Promise<PassVTally> {
  if (limit <= 0) return emptyPassVTally(0);
  const verifierDeps: VerifierDeps = { httpCheck: deps.httpCheck ?? defaultHttpCheck };
  let tally = emptyPassVTally(0);
  let budget = limit;

  for (const factory of factories) {
    if (budget <= 0) break; // 예산 소진 — 뒤 검증기는 auto 버킷까지 건너뛴다(헤더의 게이트 논리)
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
    deps.log?.(
      `V 큐 선별 — 어휘 ${sel.autoApprove.length}·명부 ${sel.autoReject.length}·검증 ${sel.verify.length}종(예산 ${budget})`,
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
    for (const target of sel.verify) {
      let ref = `${verifier.name}/?`; // 라벨 훅 실패 폴백 — 위 auto 루프와 동일 근거(리뷰 minor 2)
      try {
        ref = `${verifier.name}/${verifier.targetLabel(target)}`;
        deps.log?.(`Pass V: ${ref} — 카드 ${verifier.cardCount(target)}장`);
        const prompt = await verifier.buildPrompt(db, target);
        const raw = deps.callLlm(prompt, verifier.allowedTools);
        const verdict = verifier.parse(raw);
        if (verdict == null) {
          tally = addPassVUnparsed(tally);
          deps.log?.(`파싱 실패 ${ref} — 카드 pending 유지(다음 회차 재선정)`);
          continue;
        }
        const r = await verifier.apply(db, target, verdict);
        tally = addPassVResult(tally, r);
        deps.log?.(passVTargetLine(ref, r, verifier.resultLogParts(r)));
      } catch (e) {
        tally = addPassVFailure(tally);
        deps.log?.(`실패 ${ref}: ${formatRunError(e)}`);
      }
    }

    // 예산 차감 — 선별 수 기준(파싱 실패·예외도 호출·시도는 나갔다). select가 budget으로 잘라 오므로
    // 음수가 되지 않는다.
    budget -= sel.verify.length;
  }
  return tally;
}

// Verifier 계약 적합의 컴파일 타임 핀은 verifier.ts의 VERIFIER_FACTORIES 등록(대입)이 담당한다 —
// 조각의 시그니처가 계약과 어긋나면 그쪽 tsc가 터진다(중복 핀을 여기 두지 않는다).

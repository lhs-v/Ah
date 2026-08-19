/**
 * V 큐 배선(검증 라인 스펙 §3·§4 — V-Task 5) — 선별 → auto 버킷 즉시 처리 → verify 순차(프롬프트 →
 * LLM → 파서 → 인입), 그리고 회차 합계. run-pass-d.ts 동형의 판단 배치다:
 *
 * **왜 러너(scripts/note-run.ts)가 아니라 여기인가.** 러너는 import하면 main()이 돌고 claudeP가
 * execFileSync 직결이라 테스트가 못 부른다. 그런데 V 큐에서 제일 미묘한 판단들이 전부 이 배선에
 * 산다 — auto 버킷을 LLM 없이 먼저 비우는 순서, **한 회차 안의 순차 처리**(생성 직후 다음 프롬프트
 * 어휘에 반영 — 스펙 §4: 같은 회차의 wmt-14-en-de·wmt-2014-en-de가 병렬이면 파편 2행, 순차면
 * 1생성+1접힘), 파싱 실패의 빈손 착지(카드 pending 유지), 종 단위 실패 격리. 그래서 LLM 호출만
 * 주입받고(callLlm) 루프 전체를 여기 둔다 — 러너에는 claudeP를 닫아 넘기는 한 줄과 로그만 남는다.
 *
 * **순차가 계약이다.** buildBenchmarkVerifyPrompt는 어휘(active 벤치마크 전체)를 **호출 직전에**
 * 재독하므로(prompt.ts 헤더), 앞 대상의 apply가 커밋된 뒤 다음 buildPrompt를 부르는 이 루프의
 * 순서 자체가 "생성 즉시 어휘 반영"의 구현이다. 파서의 foldInto 화이트리스트도 같은 빌드가 돌려준
 * vocabSlugs를 쓴다(단일 원천 — createBenchmarkVerifier의 클로저 어댑트).
 *
 * **httpCheck 실전 조립도 여기다**(apply.ts가 주입만 받는 그 의존): defaultHttpCheck —
 * GET·리다이렉트 추적·8초 타임아웃·2xx/3xx만 true, **던지지 않는 계약**(타임아웃·네트워크 오류는
 * false). apply는 이 계약을 전제로 예외를 안 잡는다(실측 오류가 대상 전체를 죽이면 안 된다 — 스펙
 * §4 "실패한 항목만 버린다"). 테스트는 스텁을 꽂는다(실 네트워크 0).
 */
import type { Db } from "@/db/client";
import type { VerifierSelection } from "@/verify/verifier";
import { formatRunError } from "@/ops/job-runs";
import { selectBenchmarkTargets, type BenchmarkTarget } from "./benchmark/select";
import { buildBenchmarkVerifyPrompt } from "./benchmark/prompt";
import { parseBenchmarkVerdict, type BenchmarkVerdict, type ParseBenchmarkVerdictCtx } from "./benchmark/parse";
import {
  applyBenchmarkVerdict, applyBenchmarkAutoApprove, applyBenchmarkAutoReject,
  type BenchmarkApplyDeps, type BenchmarkApplyOutcome, type BenchmarkApplyResult,
} from "./benchmark/apply";

/** URL 실측 타임아웃(스펙 §4 "짧은 타임아웃" — 1종 실보강의 수동 curl 검수 감각·플랜 8초 확정). */
export const HTTP_CHECK_TIMEOUT_MS = 8_000;

/**
 * URL 생사 실측의 실전 조립(BenchmarkApplyDeps.httpCheck의 기본값). Node 전역 fetch +
 * AbortSignal.timeout. redirect:"follow"라 최종 응답이 2xx면 true — 3xx가 최종으로 남는 경우
 * (Location 없는 3xx)도 통과다(스펙 §4 "2xx/3xx만 통과"). body는 즉시 닫는다(판독은 생사뿐 —
 * 응답 본문에 연결을 잡아 두지 않는다).
 */
export async function defaultHttpCheck(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(HTTP_CHECK_TIMEOUT_MS),
    });
    res.body?.cancel().catch(() => {});
    return res.status >= 200 && res.status < 400;
  } catch {
    return false; // 던지지 않는 계약 — 타임아웃(TimeoutError)·DNS·연결 거부 전부 "죽은 URL"로 착지
  }
}

/**
 * 벤치마크 검증기의 구체 타입 — `Verifier<BenchmarkTarget, BenchmarkVerdict>`와 네 조각이 같고
 * apply 반환만 구체(BenchmarkApplyResult — 집계 재료)로 좁다. 계약 적합은 verifier.ts의 VERIFIERS
 * 등록(Verifier<unknown, unknown> 목록에의 대입 — 메서드 이변성)이 tsc로 잡는다.
 */
export type BenchmarkVerifier = {
  name: string;
  allowedTools: readonly string[] | undefined;
  select(db: Db, limit: number): Promise<VerifierSelection<BenchmarkTarget>>;
  buildPrompt(db: Db, target: BenchmarkTarget): Promise<string>;
  parse(raw: string): BenchmarkVerdict | null;
  apply(db: Db, target: BenchmarkTarget, verdict: BenchmarkVerdict): Promise<BenchmarkApplyResult>;
};

/**
 * 조립(어댑트) — 계약 시그니처(parse(raw))에 없는 ctx(originalSlug·vocabSlugs)를 **클로저로 닫는다**:
 * buildPrompt가 프롬프트에 실은 바로 그 vocabSlugs를 기억해 두고 parse가 화이트리스트로 쓴다
 * (parse.ts 헤더 — 두 벌이면 어휘 드리프트). 순차 배선(buildPrompt → callLlm → parse가 대상마다
 * 이 순서)이 전제라, 직전 빌드의 ctx가 곧 이번 판독의 ctx다. 외부 의존(httpCheck)도 여기서 닫는다
 * (verifier.ts 인입 행: "외부 의존은 검증기 조립 시점에" — 계약 시그니처에 안 실린다).
 */
export function createBenchmarkVerifier(deps: BenchmarkApplyDeps): BenchmarkVerifier {
  let ctx: ParseBenchmarkVerdictCtx | null = null;
  return {
    name: "benchmark",
    allowedTools: ["WebSearch"], // links·hfId의 웹 확인이 이 프롬프트의 요구(passDAllowedTools 관례)
    select: (db, limit) => selectBenchmarkTargets(db, limit),
    async buildPrompt(db, target) {
      const built = await buildBenchmarkVerifyPrompt(db, target);
      ctx = { originalSlug: target.slug, vocabSlugs: built.vocabSlugs };
      return built.prompt;
    },
    parse(raw) {
      if (ctx == null) return null; // buildPrompt 선행 계약 밖의 호출 — 판독 근거(어휘)가 없으니 빈손
      return parseBenchmarkVerdict(raw, ctx);
    },
    apply: (db, target, verdict) => applyBenchmarkVerdict(db, target, verdict, deps),
  };
}

export type RunVerifyDeps = {
  /** `claude -p` 호출 — 러너가 model·effort를 닫아 넘긴다(run-pass-d PassDDeps.callLlm 동형).
   *  둘째 인자는 검증기의 allowedTools 선언이 **그대로** 흐른다(V는 ["WebSearch"] — 람다는 통과뿐). */
  callLlm: (prompt: string, allowedTools?: readonly string[]) => string;
  /** 진행 로그. LLM 호출 **전에** 대상을 찍는다(D 동형 — 어느 종에서 멈췄는지 보여야 한다). */
  log?: (msg: string) => void;
  /** URL 생사 실측 — 미지정이면 defaultHttpCheck(실전 조립). 테스트가 스텁을 꽂는 자리. */
  httpCheck?: (url: string) => Promise<boolean>;
};

/**
 * 회차 합계 — `job_runs.summary`에 그대로 실린다(키 이름이 계약 — `NoteRunSummary`가 잡는다).
 * outcome→키 매핑의 원천은 apply.ts BenchmarkApplyOutcome 도크(**autoRejected→vListRejected** 예외
 * 포함 — 요약·로그 어휘는 "명부"). vUnparsed(파싱 실패 — pending 유지·재선정)와 failedV(예외 +
 * apply의 던지지 않는 failed 착지 **합산 한 칸**)는 뜻이 달라 안 섞는다: 깨끗한 회차에서
 * targetsV = doneV + failedV + vUnparsed.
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

/** outcome→요약 키(apply.ts 도크가 정본). failed는 여기 없다 — addPassVFailure와 같은 칸(합산)이라
 *  addPassVResult가 직접 failedV로 보낸다. */
const OUTCOME_KEY = {
  created: "vCreated", folded: "vFolded", originPaper: "vOriginPaper",
  rejected: "vRejected", autoApproved: "vAutoApproved", autoRejected: "vListRejected",
} as const satisfies Record<Exclude<BenchmarkApplyOutcome, "failed">, keyof PassVTally>;

export function addPassVResult(t: PassVTally, r: BenchmarkApplyResult): PassVTally {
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

/** 대상 하나의 결과 로그 — droppedLinks·hfIdConflict는 요약 키(PassVTally)에 안 올라가므로
 *  (플랜 키 집합이 정본) 이 한 줄이 운영자가 죽은 링크·hfId 선점을 보는 **유일한 창**이다
 *  (passDDoneLine benchmark 갈래와 같은 로그 진실성 계약 — "hfId 충돌로 포기"는 스펙 §9 grep 재료). */
export function passVTargetLine(target: Pick<BenchmarkTarget, "slug">, r: BenchmarkApplyResult): string {
  // failed 착지(apply의 던지지 않는 실패)는 예외 경로(runVerify catch)와 **한 형식**이다(V-Task 5
  // 리뷰 minor 4 — D의 '실패 kind/slug' 관례): '완료(Pass V) … → 실패'는 접두가 착지 오독을
  // 만든다(완료가 아니다 — 카드 pending 유지·다음 회차 재선정). passDDoneLine이 성공 전용인 것과
  // 동형 판단이되, 형식 분기를 호출부에 두 번 적지 않으려고 여기서 가른다.
  if (r.outcome === "failed") return `실패 benchmark/${target.slug}: ${r.failReason ?? "사유 미상"}`;
  const label: Record<Exclude<BenchmarkApplyOutcome, "failed">, string> = {
    created: "생성", folded: "접힘", originPaper: "원논문", rejected: "거절",
    autoApproved: "어휘 일치 승인(호출 0)", autoRejected: "명부 일치 거절(호출 0)",
  };
  const parts = [`완료(Pass V) benchmark/${target.slug} → ${label[r.outcome]}(${r.slug}) — 카드 ${r.cards}장`];
  if (r.links > 0) parts.push(`links ${r.links}`);
  if (r.droppedLinks > 0) parts.push(`죽은 링크 ${r.droppedLinks} 버림`);
  if (r.hfIdConflict) parts.push("hfId 충돌로 포기");
  return parts.join("·");
}

/** 회차 예산 판정용 대상 수(3버킷 합) — note-run의 "대상 0건이면 기록 없이 종료" 판정 재료.
 *  select는 순수 읽기라(select.ts 계약) 본 실행(runVerify)의 재선별과 어긋나지 않는다(단일 러너·
 *  결정론 순서). 예산 0이면 세지 않는다 — runVerify와 같은 게이트(0 = V 큐를 아예 돌지 않는다). */
export async function countVerifyTargets(db: Db, limit: number): Promise<number> {
  if (limit <= 0) return 0;
  const sel = await selectBenchmarkTargets(db, limit);
  return sel.autoApprove.length + sel.autoReject.length + sel.verify.length;
}

/**
 * V 큐 한 회차. 순서가 계약이다:
 *   1. auto 버킷 먼저(호출 0 — 예산 무소비): autoApprove(어휘 일치) → autoReject(명부 일치).
 *   2. verify 버킷 **순차**: 대상마다 buildPrompt(어휘 재독) → callLlm(WebSearch) → parse →
 *      apply. 앞 생성이 뒤 프롬프트의 foldInto 후보에 실리는 것이 이 순서의 전부다(헤더).
 * 실패 격리는 D 동형(종 단위 try — 한 종의 예외가 회차를 죽이지 않는다). 파싱 실패는 vUnparsed로
 * 따로 센다(카드 pending 유지 — 다음 회차 재선정, 회차 예산이 재시도 상한).
 * limit<=0이면 아무것도 안 한다 — auto 버킷 즉시 처리도 '산출'이라(정책 0 = 검수 전 배치 방지·
 * run-budget "0이면 V 큐를 아예 돌지 않는다") 예산 게이트가 큐 전체를 닫는다.
 */
export async function runVerify(db: Db, limit: number, deps: RunVerifyDeps): Promise<PassVTally> {
  if (limit <= 0) return emptyPassVTally(0);
  const verifier = createBenchmarkVerifier({ httpCheck: deps.httpCheck ?? defaultHttpCheck });
  // 선별 격리(V-Task 5 리뷰 minor 1) — 선별은 recordRun 안에서 유일하게 종 단위 try 밖이던 던짐
  // 지점이다: 여기서 던지면 러너의 recordRun이 회차 summary를 {error}로 대체해 **이미 끝난 A·B
  // 집계가 이력에서 사라진다**. 격리를 러너(scripts/ — 테스트가 못 닿는다)가 아니라 여기 두는
  // 이유는 D와 달리 V의 루프 전체가 이 파일에 살기 때문이다: 이 try로 runVerify는 **던지지 않는
  // 계약**이 되고(아래 종 단위 try와 합쳐서), 러너는 반환 tally를 요약에 싣기만 한다. 실패 시
  // V만 스킵(빈 tally — 로그가 말한다)·A·B 요약 보존·D 진행은 러너 구조상 자동이다.
  let sel: VerifierSelection<BenchmarkTarget>;
  try {
    sel = await verifier.select(db, limit);
  } catch (e) {
    deps.log?.(`실패 V 큐 선별: ${formatRunError(e)} — 이 회차 V 큐 스킵(A·B·D 집계 보존)`);
    return emptyPassVTally(0);
  }
  let tally = emptyPassVTally(sel.autoApprove.length + sel.autoReject.length + sel.verify.length);
  deps.log?.(
    `V 큐 선별 — 어휘 ${sel.autoApprove.length}·명부 ${sel.autoReject.length}·검증 ${sel.verify.length}종(예산 ${limit})`,
  );

  // 1. auto 버킷 — LLM 없이 끝나는 대상부터 비운다(스펙 §4 선별 갈래 1·2의 *실행* — select는 순수 읽기).
  const autoJobs: { target: BenchmarkTarget; run: (db: Db, t: BenchmarkTarget) => Promise<BenchmarkApplyResult> }[] = [
    ...sel.autoApprove.map((target) => ({ target, run: applyBenchmarkAutoApprove })),
    ...sel.autoReject.map((target) => ({ target, run: applyBenchmarkAutoReject })),
  ];
  for (const { target, run } of autoJobs) {
    try {
      const r = await run(db, target);
      tally = addPassVResult(tally, r);
      deps.log?.(passVTargetLine(target, r));
    } catch (e) {
      tally = addPassVFailure(tally);
      deps.log?.(`실패 benchmark/${target.slug}: ${formatRunError(e)}`);
    }
  }

  // 2. verify 버킷 — 순차(헤더의 계약). await가 대상 사이의 순서를 강제한다.
  for (const target of sel.verify) {
    try {
      deps.log?.(`Pass V: benchmark/${target.slug} — 카드 ${target.cards.length}장`);
      const prompt = await verifier.buildPrompt(db, target);
      const raw = deps.callLlm(prompt, verifier.allowedTools);
      const verdict = verifier.parse(raw);
      if (verdict == null) {
        tally = addPassVUnparsed(tally);
        deps.log?.(`파싱 실패 benchmark/${target.slug} — 카드 pending 유지(다음 회차 재선정)`);
        continue;
      }
      const r = await verifier.apply(db, target, verdict);
      tally = addPassVResult(tally, r);
      deps.log?.(passVTargetLine(target, r));
    } catch (e) {
      tally = addPassVFailure(tally);
      deps.log?.(`실패 benchmark/${target.slug}: ${formatRunError(e)}`);
    }
  }
  return tally;
}

// Verifier 계약 적합의 컴파일 타임 핀은 verifier.ts의 VERIFIERS 등록(대입)이 담당한다 — 네 조각의
// 시그니처가 계약과 어긋나면 그쪽 tsc가 터진다(중복 핀을 여기 두지 않는다).

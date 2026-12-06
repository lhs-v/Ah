/**
 * verify.<kind> 잡 러너(실행 구조 리뉴얼) — 검증기 **하나가 잡 하나**, 대상 1종이 한 단위(호출 1회).
 *
 * 왜 갈랐나(설계 §1·§2): 구 V 큐 회차 루프(verify/run-verify.ts — 최종 리뷰 M3에서 은퇴)는 verify 예산 하나를
 * 목록 순서(벤치마크 → 저자 → 기관)대로 소진해 뒤 검증기가 굶었다(저자 113명 검증 0/113). 잡을 나누면 각자
 * 시간당 상한을 갖고 라운드로빈이 교대시킨다.
 *
 * 무엇을 옮겼나: 구 루프의 검증기 1개 몸통 — auto 버킷 선처리(호출 0 · 예산 무소비) → verify 순차 1종
 * (buildPrompt → callLlm → parse → apply) · 로그 어휘(passVTargetLine·"Pass V: ref — 카드 N장") ·
 * noteAttempt 두 경로(unparsed·failed, 훅 예외는 삼킴) · 검증기 격리(조립·선별 실패는 이 잡만).
 * 달라진 것 둘:
 *   ① 한도: 구 루프는 종 단위 try가 LimitError까지 삼켜 "verify만 도는 회차"가 한도를 못 봤다(구 drainBatch
 *      말미의 알려진 한계). 여기서는 asLimitError → blocked다(noteAttempt·억제 없음 — 대상 탓이 아니다).
 *   ② 억제: 구 루프는 "파싱 실패 → **다음 회차** 재선정"을 예산 일괄 지급으로 지켰다(R2). 한 단위씩 도는
 *      러너엔 회차가 없으니, 파싱 실패·예외·던지지 않는 failed 착지 모두 그 대상을 잠시 억제한다(키 `name/label`). 성공 착지라도
 *      답을 미룬 결과(VerifyOutcome.retryLater — 출처 근거 URL 재시도)는 같이 억제한다(단위 상태는 ok — 실패 경보를 켜지 않는다).
 *      벤치마크는 noteAttempt가 없어 카드가 pending 그대로라, 억제가 없으면 같은 카드가 매 판정 top-1이다.
 * 구 루프와 그 대상 셈은 은퇴했다 — verify/run-verify.ts에는 이 러너와 요약 계약이 함께 무는 조각(집계·결과 로그·
 * 의존 닫기)만 남았다.
 */
import {
  VERIFIER_FACTORIES,
  type Verifier, type VerifierFactory, type VerifierSelection, type VerifyOutcome,
} from "@/verify/verifier";
import {
  closeVerifierDeps, emptyPassVTally, addPassVResult, addPassVFailure, addPassVUnparsed, passVTargetLine,
  type PassVTally, type VerifierDepsOverrides,
} from "@/verify/run-verify";
import type { JobId } from "@/jobs/ids";
import { allowedToolsFor } from "@/jobs/call-kinds";
import { asLimitError } from "@/notes/llm-limit";
import { formatRunError } from "@/ops/job-runs";
import { noteUnitFailure, noteUnitSuccess, unitCooldown, unitSkipIds } from "./cooldown";
import { trackLlm, blockedUnit, emptyUnit, kindOutcomeOf } from "./common";
import type { JobCtx, JobRunners, UnitResult } from "./types";

export type VerifyKind = "benchmark" | "author" | "institution" | "citation" | "venue";

/** hasWork가 보는 verify 버킷 상한 — 선별은 순수 읽기 SQL 3~4문장(네트워크 0)이라 크게 둔다(표시 "백로그 N"의 재료).
 *  verify.*는 cheapBacklog 잡이다 — 웹 상태 표가 렌더마다 이 hasWork를 부르므로 select에 네트워크·LLM을 넣으면 안 된다. */
export const VERIFY_COUNT_PEEK = 500;

export type VerifyRunnerOpts = VerifierDepsOverrides & {
  /** 테스트 전용 주입(스텁 팩토리) — 실전은 VERIFIER_FACTORIES. */
  factories?: readonly VerifierFactory[];
};

type AnyVerifier = Verifier<unknown, unknown>;

/** 대상 참조 `name/label` — 라벨 훅이 던지면 `name/?`(무던짐 계약 위반 검증기도 로그·억제 키는 남는다). */
function refOf(v: AnyVerifier, target: unknown): string {
  try { return `${v.name}/${v.targetLabel(target)}`; } catch { return `${v.name}/?`; }
}

/** 재시도 기록 훅 — 예외는 여기서 끝난다(훅이 단위를 죽이거나 실패를 두 번 세면 안 된다 · 구 V 큐 루프와 같은 규율). */
async function noteAttemptSafe(
  ctx: JobCtx, v: AnyVerifier, target: unknown, cause: "unparsed" | "failed", ref: string,
): Promise<void> {
  try {
    await v.noteAttempt?.(ctx.db, target, cause);
  } catch (e) {
    ctx.log(`재시도 기록 실패 ${ref}: ${formatRunError(e)}`);
  }
}

async function runVerifyUnit(
  ctx: JobCtx, job: JobId, kind: VerifyKind, build: () => AnyVerifier,
): Promise<UnitResult> {
  const cd = unitCooldown(job);
  // 억제 중 ∪ 포기된 대상을 뺀다(수동 회차는 빈 목록 — cooldown.ts).
  const skip = new Set(await unitSkipIds(ctx.db, job, new Date(), { manual: ctx.manual, log: ctx.log }));
  /** 실패·파싱 실패 — 억제하고 연속 실패 수를 올린다(재시작 뒤에도 기억, 상한에 닿으면 포기). */
  const failedUnit = (ref: string, error: string) => noteUnitFailure(ctx.db, job, ref, error, new Date(), ctx.log);

  let v: AnyVerifier;
  let sel: VerifierSelection<unknown>;
  try {
    v = build();
    // 억제 중 k종을 빼도 1종을 찾으려면 verify 버킷 top-(k+1)이면 충분하다(auto 버킷은 limit 무관).
    sel = await v.select(ctx.db, skip.size + 1);
  } catch (e) {
    const error = formatRunError(e);
    ctx.log(`실패 V 큐 선별(${kind}): ${error} — 이 검증기만 건너뛴다`);
    return { status: "failed", unitId: `${kind}/?`, counters: addPassVFailure(emptyPassVTally(0)), error };
  }
  const verifier = v;

  // 1. auto 버킷 — 호출 0이라 이 단위에서 전부 비운다(select는 순수 읽기라 실행은 여기서).
  let tally: PassVTally = emptyPassVTally(sel.autoApprove.length + sel.autoReject.length);
  const autos: { target: unknown; run: () => Promise<VerifyOutcome> }[] = [
    ...sel.autoApprove.map((target) => ({ target, run: () => verifier.applyAutoApprove(ctx.db, target) })),
    ...sel.autoReject.map((target) => ({ target, run: () => verifier.applyAutoReject(ctx.db, target) })),
  ];
  for (const { target, run } of autos) {
    const ref = refOf(verifier, target);
    try {
      const r = await run();
      tally = addPassVResult(tally, r);
      ctx.log(passVTargetLine(ref, r, verifier.resultLogParts(r)));
    } catch (e) {
      tally = addPassVFailure(tally);
      ctx.log(`실패 ${ref}: ${formatRunError(e)}`);
    }
  }

  // auto 버킷 일부 실패 — 단위(verify 1종)의 성패와 별개라 ok를 partial로만 낮춘다(failed·blocked는 그대로).
  const autoFailed = tally.failedV > 0;
  const okOrPartial = (): UnitResult["status"] => (autoFailed ? "partial" : "ok");

  // 2. verify 1종 — 억제 중이 아닌 첫 대상.
  const target = sel.verify.find((t) => !skip.has(refOf(verifier, t)));
  if (target === undefined) {
    if (autos.length === 0) return emptyUnit();
    return { status: okOrPartial(), unitId: `${kind}/auto`, counters: tally };
  }
  tally = { ...tally, targetsV: tally.targetsV + 1 };
  const ref = refOf(verifier, target);
  const llm = trackLlm(ctx);
  const finish = (status: UnitResult["status"], error?: string): UnitResult => ({
    status, unitId: ref, counters: { ...tally, ...llm.counters() }, ...llm.stamp(),
    kinds: llm.kinds(kindOutcomeOf(status)), // 이 단위가 물은 종류 — 대상이 정한 종류 하나(호출 전에 던졌으면 비어 있다)
    ...(error === undefined ? {} : { error }),
  });
  try {
    // 호출 종류 — 대상이 정한다(저자: 신원 | 지금 소속, 기관: 표기 묶기 | 프로필, 출처: 실린 곳 | 실린 해). 모델·폴백·큰 모델로 다시도, 도구(웹 검색)도 그 종류가 가진다(call-kinds.ts) —
    // 검증기는 도구를 따로 선언하지 않는다.
    const kind = verifier.kindOf(target);
    const tools = allowedToolsFor(kind);
    const note = verifier.targetNote ? verifier.targetNote(target) : `카드 ${verifier.cardCount(target)}장`;
    ctx.log(`Pass V: ${ref} — ${note}`);
    const prompt = await verifier.buildPrompt(ctx.db, target);
    let verdict = verifier.parse((await llm.call(kind, prompt, tools)).text);
    // 어려우면 큰 모델로 다시(2026-11-26) — 못 읽은 답·검증기가 애매하다고 본 답(escalate)이면 같은 프롬프트를 그 종류의 다시 물을 칸으로 한 번 더.
    // 큰 모델의 답도 못 읽으면 앞 답(있으면)을 쓴다 — 없으면 종전처럼 파싱 실패.
    if (llm.canEscalate(kind) && (verdict == null || verifier.escalate?.(verdict) === true)) {
      ctx.log(`큰 모델로 다시 ${ref} — ${verdict == null ? "못 읽은 답" : "애매한 답"}`);
      verdict = verifier.parse((await llm.callStrong(kind, prompt, tools)).text) ?? verdict;
    }
    if (verdict == null) {
      llm.markUnreadable(kind); // 큰 모델로 다시 물을 수 있었으면 그 뒤에도 못 읽은 답 — 종류별 기록의 못 읽은 답(vUnparsed와 같은 뜻 · 단위 상태는 ok라 unitsFailed는 아니다)
      tally = addPassVUnparsed(tally);
      ctx.log(`파싱 실패 ${ref} — 대상 유지 · 잠시 건너뛴다`);
      await noteAttemptSafe(ctx, verifier, target, "unparsed", ref);
      await failedUnit(ref, "파싱 실패");
      return finish(okOrPartial()); // 판정 없음 ≠ 실패(vUnparsed 칸이 말한다)
    }
    const r = await verifier.apply(ctx.db, target, verdict);
    tally = addPassVResult(tally, r);
    ctx.log(passVTargetLine(ref, r, verifier.resultLogParts(r)));
    if (r.outcome === "failed") { // 던지지 않는 착지(전이 가드 0행 = 사람 우선) — noteAttempt는 부르지 않는다
      await failedUnit(ref, r.failReason ?? "사유 미상");
      return finish("failed", r.failReason ?? "사유 미상");
    }
    // 성공 착지지만 답을 미뤘다(다음에 다시 — 예: 출처 근거 URL이 아직 안 열림) — 실패가 아니니 단위는 ok, 억제만 실패와 같이
    // (메모리 책만 — 연속 실패 수에는 넣지 않는다: 미룸은 실패가 아니라 포기 상한을 태우면 안 된다).
    if (r.retryLater === true) cd.add(ref, new Date());
    else await noteUnitSuccess(ctx.db, job, ref, ctx.log);
    return finish(okOrPartial());
  } catch (e) {
    const limit = asLimitError(e);
    if (limit) return blockedUnit(ref, limit, { ...tally, ...llm.counters() }, llm.kinds("blocked"));
    tally = addPassVFailure(tally);
    const error = formatRunError(e);
    ctx.log(`실패 ${ref}: ${error}`);
    await noteAttemptSafe(ctx, verifier, target, "failed", ref);
    await failedUnit(ref, error);
    return finish("failed", error);
  }
}

export function createVerifyRunners(kind: VerifyKind, opts: VerifyRunnerOpts = {}): JobRunners {
  const job: JobId = `verify.${kind}`;
  const factories = opts.factories ?? VERIFIER_FACTORIES;
  const build = (): AnyVerifier => {
    const deps = closeVerifierDeps(opts);
    for (const factory of factories) {
      const v = factory(deps);
      if (v.name === kind) return v;
    }
    throw new Error(`검증기 없음: ${kind}(VERIFIER_FACTORIES에 그 이름이 없다)`);
  };
  return {
    async hasWork(ctx) {
      try {
        const v = build();
        const skip = new Set(await unitSkipIds(ctx.db, job, new Date(), { log: ctx.log }));
        const sel = await v.select(ctx.db, VERIFY_COUNT_PEEK);
        // 단위 수로 센다(최종 리뷰 m9 — JobRunners.hasWork 계약 "지금 처리 가능한 단위 수"): auto 버킷은 대상이 몇이든
        // runOne 한 번이 전부 비우므로 있으면 1, verify 버킷은 대상 1종 = 1단위. 대상 수로 세면 화면 "백로그 N"과 판정
        // 입력이 실제로 돌 걸음 수보다 크게 읽힌다(auto 100건 = 걸음 1). auto 단위와 첫 verify 단위는 같은 runOne에
        // 겹치기도 하지만(auto를 비운 뒤 verify 1종) 상한으로는 이 셈이 맞다 — 링 1칸도 그 한 단위다.
        const autos = sel.autoApprove.length + sel.autoReject.length > 0 ? 1 : 0;
        return autos + sel.verify.filter((t) => !skip.has(refOf(v, t))).length;
      } catch (e) {
        // 검증기 격리 — 한 검증기의 조립·선별 고장이 스케줄러 판정 전체를 죽이지 않는다.
        ctx.log(`검증(${kind}) 대기 집계 실패: ${formatRunError(e)} — 이 잡은 0으로 본다`);
        return 0;
      }
    },
    runOne: (ctx) => runVerifyUnit(ctx, job, kind, build),
  };
}

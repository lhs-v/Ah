/**
 * 벤치마크 검증기 조립(팩토리) — E-Task 3 이사분(스펙 §4 이사): run-verify.ts에 동거하던 벤치마크
 * 구체물(createBenchmarkVerifier·BenchmarkVerifier 타입·defaultHttpCheck)을 benchmark/ 아래로.
 * 러너(run-verify)는 이제 T·V 불문 VERIFIER_FACTORIES 목록 루프만 갖고, 구체 조립은 전부 여기 산다.
 * 계약 적합의 컴파일 타임 핀은 verifier.ts의 VERIFIER_FACTORIES 등록(대입 — 메서드 이변성)이다.
 */
import type { Db } from "@/db/client";
// 순환 없음: 이 파일은 verifier.ts에서 **타입만** 가져간다(import type — 런타임에 지워진다).
// verifier.ts → 이 파일(값 import)이 유일한 런타임 방향이다.
import type { VerifierSelection } from "@/verify/verifier";
import { selectBenchmarkTargets, type BenchmarkTarget } from "./select";
import { buildBenchmarkVerifyPrompt } from "./prompt";
import { parseBenchmarkVerdict, type BenchmarkVerdict, type ParseBenchmarkVerdictCtx } from "./parse";
import {
  applyBenchmarkVerdict, applyBenchmarkAutoApprove, applyBenchmarkAutoReject,
  type BenchmarkApplyDeps, type BenchmarkApplyResult,
} from "./apply";

/** URL 실측 타임아웃(스펙 §4 "짧은 타임아웃" — 1종 실보강의 수동 curl 검수 감각·플랜 8초 확정). */
export const HTTP_CHECK_TIMEOUT_MS = 8_000;

/**
 * URL 생사 실측의 실전 조립(BenchmarkApplyDeps.httpCheck의 기본값 — 러너가 VerifierDeps로 닫아
 * 넘긴다). Node 전역 fetch + AbortSignal.timeout. redirect:"follow"라 최종 응답이 2xx면 true —
 * 3xx가 최종으로 남는 경우(Location 없는 3xx)도 통과다(스펙 §4 "2xx/3xx만 통과"). body는 즉시
 * 닫는다(판독은 생사뿐 — 응답 본문에 연결을 잡아 두지 않는다). **던지지 않는 계약**(타임아웃·네트워크
 * 오류는 false) — apply는 이 계약을 전제로 예외를 안 잡는다(스펙 §4 "실패한 항목만 버린다").
 * URL 생사라는 판독 자체는 벤치마크 무관(범용)이지만, 태어난 자리(벤치마크 links 실측)와 함께 여기
 * 둔다 — 둘째 검증기가 실제로 쓰게 되면 그때 공용 자리로 올리는 것이 의식적 결정이다(E5 재료).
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
 * 벤치마크 검증기의 구체 타입 — `Verifier<BenchmarkTarget, BenchmarkVerdict>`와 조각이 같고
 * apply 계열 반환만 구체(BenchmarkApplyResult — VerifyOutcome + 벤치마크 확장 필드)로 좁다.
 * 계약 적합은 verifier.ts의 VERIFIER_FACTORIES 등록(팩토리 대입 — 메서드 이변성)이 tsc로 잡는다.
 */
export type BenchmarkVerifier = {
  name: string;
  allowedTools: readonly string[] | undefined;
  select(db: Db, limit: number): Promise<VerifierSelection<BenchmarkTarget>>;
  buildPrompt(db: Db, target: BenchmarkTarget): Promise<string>;
  parse(raw: string): BenchmarkVerdict | null;
  apply(db: Db, target: BenchmarkTarget, verdict: BenchmarkVerdict): Promise<BenchmarkApplyResult>;
  applyAutoApprove(db: Db, target: BenchmarkTarget): Promise<BenchmarkApplyResult>;
  applyAutoReject(db: Db, target: BenchmarkTarget): Promise<BenchmarkApplyResult>;
  targetLabel(target: BenchmarkTarget): string;
  cardCount(target: BenchmarkTarget): number;
  resultLogParts(result: BenchmarkApplyResult): string[];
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
    applyAutoApprove: (db, target) => applyBenchmarkAutoApprove(db, target),
    applyAutoReject: (db, target) => applyBenchmarkAutoReject(db, target),
    targetLabel: (target) => target.slug,
    cardCount: (target) => target.cards.length,
    // 요약 키(PassVTally) 밖 관측의 훅(계약의 "로그 문자열 생성 훅") — droppedLinks·hfIdConflict는
    // 이 조각들이 운영자가 죽은 링크·hfId 선점을 보는 **유일한 창**이다("hfId 충돌로 포기"는 스펙 §9
    // grep 재료 — passDDoneLine benchmark 갈래와 같은 로그 진실성 계약). 순서가 로그 바이트다.
    resultLogParts(r) {
      const parts: string[] = [];
      if (r.links > 0) parts.push(`links ${r.links}`);
      if (r.droppedLinks > 0) parts.push(`죽은 링크 ${r.droppedLinks} 버림`);
      if (r.hfIdConflict) parts.push("hfId 충돌로 포기");
      return parts;
    },
  };
}

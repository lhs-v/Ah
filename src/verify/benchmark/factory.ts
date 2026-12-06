/**
 * 벤치마크 검증기 조립(팩토리) — E-Task 3 이사분(스펙 §4 이사): run-verify.ts에 동거하던 벤치마크
 * 구체물(createBenchmarkVerifier·BenchmarkVerifier 타입·defaultHttpCheck)을 benchmark/ 아래로
 * (defaultHttpCheck는 저자 T3에서 src/verify/http-check.ts로 재이사 — 재수출).
 * 러너(src/jobs/runners/verify.ts — kind별 잡)는 T·V 불문 VERIFIER_FACTORIES에서 꺼내 쓰기만 하고, 구체 조립은 전부 여기 산다.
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
import { allowedToolsFor } from "@/jobs/call-kinds";

// URL 실측은 공용 조각으로 이사(src/verify/http-check.ts — 저자 스펙 §10 E3 이월 해소). 이 재수출은 옛
// 경로(tests/verify/run-verify.test.ts의 계약 테스트)를 살리는 호환층이다 — 새 소비자는 http-check를 직접
// import한다(검증 러너의 의존 닫기 — src/verify/run-verify.ts closeVerifierDeps가 그 첫째).
export { defaultHttpCheck, HTTP_CHECK_TIMEOUT_MS } from "@/verify/http-check";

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
    allowedTools: allowedToolsFor("benchmark-verify"), // links·hfId의 웹 확인이 이 프롬프트의 요구 — 도구 정책은 종류 선언이 가진다(call-kinds.ts)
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
    // grep 재료 — enrichDoneLine benchmark 갈래와 같은 로그 진실성 계약). 순서가 로그 바이트다.
    resultLogParts(r) {
      const parts: string[] = [];
      if (r.links > 0) parts.push(`links ${r.links}`);
      if (r.droppedLinks > 0) parts.push(`죽은 링크 ${r.droppedLinks} 버림`);
      if (r.hfIdConflict) parts.push("hfId 충돌로 포기");
      return parts;
    },
  };
}

/**
 * Pass D 한 종의 오케스트레이션 — 상한 → 발췌 → 프롬프트 → LLM → 인입.
 *
 * **러너에서 떼어낸 이유는 테스트다.** `scripts/note-run.ts`는 import하면 `main()`이 돌고
 * `claudeP`가 `execFileSync` 직결이라 테스트가 못 부른다. 그런데 이 배선에는 이 작업에서 제일
 * 미묘한 판단이 산다 — **상한을 걸 때 기준선(`allPaperIds`)도 함께 잘라야 한다.** 그 계산은
 * `enrich-cap.ts`가 순수 함수로 지키지만, **계산을 실제로 쓰는지는 아무도 안 봤다**: 상한을
 * 계산만 하고 원본 `target`을 그대로 발췌·프롬프트·인입에 넘기도록 되돌려도 전 스위트가 초록이었다.
 *
 * 그래서 LLM 호출만 주입받고 나머지 배선을 여기 둔다(claude-args.ts·note-run-guard.ts·
 * run-budget.ts와 같은 관례의 연장 — 러너에는 `claudeP`를 넘기는 한 줄만 남는다).
 *
 * ⚠ `capEnrichTarget`이 돌려준 `target`을 **그대로** 아래 셋에 넘겨야 한다. 하나라도 원본
 * `target`으로 되돌리면 그 회차는 조용히 틀린다:
 *   - 발췌 수집 → 안 보여주기로 한 논문의 발췌가 프롬프트에 실린다(상한이 무의미)
 *   - 프롬프트   → 같은 이유
 *   - 인입      → 기준선에 전량이 적혀 **LLM이 본 적 없는 논문이 "검토됨"으로 굳는다**
 */
import type { Db } from "@/db/client";
import type { EnrichTarget } from "@/classify/enrich-targets";
import { collectEnrichExcerpts } from "@/classify/enrich-excerpts";
import { capEnrichTarget, ENRICH_MAX_PAPERS, type CappedEnrichTarget } from "./enrich-cap";
import { buildPassDPrompt } from "./prompts";
import { ingestPassD, type IngestPassDResult } from "./ingest-pass-d";

export type PassDDeps = {
  /** `claude -p` 호출. 러너가 모델·effort를 이미 닫아 넘긴다(여기는 프롬프트만 안다). */
  callLlm: (prompt: string) => string;
  /** 진행 로그. LLM 호출 **전에** 찍는다 — 회차가 길어 어느 종에서 멈췄는지 보여야 한다. */
  log?: (msg: string) => void;
  /** 프롬프트 크기 상한(논문 수). 테스트가 작은 값으로 상한 경로를 태운다. */
  maxPapers?: number;
};

/**
 * 진행 로그 한 줄(순수). 이월 두 칸을 **각각 다른 문장으로** 말한다 — 새 논문은 다음 회차에 다시
 * 오지만 이미 검토된 논문은 오지 않기 때문이다(enrich-cap.ts의 "상한 × 엔티티 단위 버전 조건").
 * 한 문장으로 뭉개면 로그가 오지 않을 회차를 기다리게 만든다.
 */
export function passDStartLine(
  target: { kind: string; slug: string },
  capped: Pick<CappedEnrichTarget, "shownPaperIds" | "deferredNew" | "deferredSeen">,
  excerptCount: number,
): string {
  const parts = [`Pass D: ${target.kind}/${target.slug} — 논문 ${capped.shownPaperIds.length}편·발췌 ${excerptCount}건`];
  if (capped.deferredNew > 0) parts.push(`상한으로 새 논문 ${capped.deferredNew}편은 다음 회차로`);
  if (capped.deferredSeen > 0)
    parts.push(`이미 검토된 ${capped.deferredSeen}편은 이번에 안 보임(현행 버전으로는 다시 검토되지 않는다)`);
  return parts.join(" · ");
}

export async function runPassD(db: Db, target: EnrichTarget, deps: PassDDeps): Promise<IngestPassDResult> {
  const capped = capEnrichTarget(target, deps.maxPapers ?? ENRICH_MAX_PAPERS);
  const excerpts = await collectEnrichExcerpts(db, capped.target, capped.shownPaperIds);
  deps.log?.(passDStartLine(target, capped, excerpts.length));
  const raw = deps.callLlm(buildPassDPrompt({ target: capped.target, excerpts }));
  return ingestPassD(db, capped.target, raw);
}

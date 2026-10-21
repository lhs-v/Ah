/**
 * recommend 잡 러너(2026-10-21 추천 스펙 §5 · 브리프 E) — 한 회차 = runRound(주기 잡 · 7일). LLM 0 · S2 ≤ 100호출 · 로컬 임베딩.
 *
 *   ① 관심 모델 — 캐시(interest_profile)를 읽는다. 없거나 하루 넘게 낡았거나 모델이 바뀌었으면 다시 계산해 저장(평소엔 스포트라이트 회차가 매일 쓴다)
 *   ② 후보 풀 보충(refreshCandidatePool — 빈틈·피인용·S2 추천, 상위 80 상세·임베딩)
 *   ③ 처리 안 된 묶음(최신 묶음에 action null 행)이 있으면 **새 묶음을 만들지 않는다**(스펙 §0 "위에 쌓지 않는다") — counters.skippedUnconsumed.
 *      수동 회차([새로 뽑기]·[지금 실행] — ctx.manual)는 그래도 만든다.
 *   ④ 순위(rankCandidates 3 + 1 + 1) → 묶음 + 편 5행(trigger: 수동이면 manual, 아니면 weekly). 뽑을 편이 0이면 묶음을 만들지 않는다(빈 묶음은 화면을 속인다).
 *
 * 실패 규율(수확 러너와 같은 결): S2·임베딩의 건별 실패는 풀 보충이 격리해 ok + lastError(마지막 실패) — partial로 닫으면 주기 잡이 한 시간마다
 * S2 100호출 회차를 다시 연다. 회차 전체가 던지면 failed(잡 백오프). runRound는 던지지 않는다.
 * counters: candidates(순위에 든 후보) · added(새 후보) · embedded · s2Calls · picks · slotFallbacks · skippedUnconsumed · fetched · s2Failed ·
 * embedFailed · budgetHit(0/1) · profileRebuilt(0/1) — 요약 표(summary.ts RECOMMEND)가 이 이름을 읽는다.
 */
import { embedModelName } from "@/embeddings/model";
import { s2PaperForRecommend, s2RecommendForPaper } from "@/ingest/semantic-scholar";
import { formatRunError } from "@/ops/job-runs";
import { loadInterestProfile, refreshInterestProfile } from "@/recommend/profile";
import { refreshCandidatePool, type PoolDeps } from "@/recommend/pool";
import { rankCandidates } from "@/recommend/rank";
import { hasUnconsumedBatch, loadRankCandidates, saveBatch } from "@/recommend/store";
import type { JobRunners } from "./types";

/** 캐시 신선도 — 스포트라이트 회차가 매일 쓰므로 하루를 넘기면 그 회차가 멈춰 있는 것이다(잡이 직접 다시 계산한다). */
export const PROFILE_MAX_AGE_MS = 24 * 3_600_000;

export type RecommendRunnerDeps = Pick<PoolDeps, "s2Get" | "s2Recommend"> & { now: () => Date };
const REAL_DEPS: RecommendRunnerDeps = { s2Get: s2PaperForRecommend, s2Recommend: s2RecommendForPaper, now: () => new Date() };

export function createRecommendRunners(deps: RecommendRunnerDeps = REAL_DEPS): JobRunners {
  return {
    // 주기만 본다(cwc·rebuild와 같은 결 — 일감은 늘 있다: 후보 풀 보충).
    hasWork: async () => 1,

    async runRound(ctx) {
      try {
        const now = deps.now();
        let profile = await loadInterestProfile(ctx.db);
        let profileRebuilt = 0;
        if (!profile || now.getTime() - Date.parse(profile.computedAt) > PROFILE_MAX_AGE_MS || profile.model !== embedModelName()) {
          profile = await refreshInterestProfile(ctx.db, now, { embed: ctx.embed });
          profileRebuilt = 1;
        }
        const pool = await refreshCandidatePool(ctx.db, profile, { s2Get: deps.s2Get, s2Recommend: deps.s2Recommend, embed: ctx.embed, now, log: ctx.log });
        const counters: Record<string, number> = {
          candidates: pool.poolSize, added: pool.added, embedded: pool.embedded, s2Calls: pool.s2Calls, picks: 0, slotFallbacks: 0,
          skippedUnconsumed: 0, fetched: pool.fetched, s2Failed: pool.s2Failed, embedFailed: pool.embedFailed,
          budgetHit: pool.budgetHit ? 1 : 0, profileRebuilt,
        };
        const lastError = pool.lastError ? { lastError: pool.lastError } : {};

        if (!ctx.manual && (await hasUnconsumedBatch(ctx.db))) {
          counters.skippedUnconsumed = 1;
          ctx.log(`추천 — 처리 안 된 묶음이 있어 새로 뽑지 않음(풀만 보충: 새 후보 ${pool.added}·임베딩 ${pool.embedded}·S2 ${pool.s2Calls})`);
          return { status: "ok", unitCount: 1, counters, ...lastError };
        }
        const empty = profile.centroids.length === 0;
        const candidates = await loadRankCandidates(ctx.db, { withUnembedded: empty });
        const picks = rankCandidates(profile, candidates, { now });
        counters.candidates = candidates.length;
        if (picks.length > 0) {
          await saveBatch(ctx.db, { trigger: ctx.manual ? "manual" : "weekly", profile, poolSize: candidates.length, picks, now });
        }
        counters.picks = picks.length;
        counters.slotFallbacks = picks.filter((p) => p.components.slotFallback).length;
        ctx.log(`추천 완료 — 후보 ${candidates.length}·묶음 ${picks.length}편(대체 ${counters.slotFallbacks})·새 후보 ${pool.added}·임베딩 ${pool.embedded}·S2 ${pool.s2Calls}`
          + (pool.budgetHit ? "·예산 소진" : ""));
        return { status: "ok", unitCount: 1, counters, ...lastError };
      } catch (e) {
        const error = formatRunError(e);
        ctx.log(`실패 추천: ${error}`);
        return { status: "failed", unitCount: 0, counters: {}, error };
      }
    },
  };
}

export const recommendRunners: JobRunners = createRecommendRunners();

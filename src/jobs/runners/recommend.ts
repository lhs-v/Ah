/**
 * recommend 잡 러너(2026-10-21 추천 스펙 §5·§5b · 1묶음 브리프 E · 2묶음 A) — 한 회차 = runRound. S2 ≤ 100호출 · 로컬 임베딩 · LLM ≤ 6호출.
 *
 * 왜 batch 모드의 회차 잡인가(2묶음 — spotlight와 같은 결): 도는 때를 주기가 아니라 **데이터 조건(hasWork)**이 정한다 — 지금은 "마지막 전체 회차
 * (후보 풀 보충)에서 RECOMMEND_INTERVAL_DAYS(7일)"이고, 소비·새 주제 조건이 같은 자리에 붙는다(스펙 §0·§5 — 잡 정의는 의존을 선언하지 않는다).
 * LLM 가점이 들어와 공급자 잡(usesProvider)이 됐다 — 정책 공급자·폴백·한도 정지·회로 차단·일일 총량을 다른 LLM 잡과 같은 틀로 탄다.
 *
 *   ① 관심 모델 — 캐시(interest_profile)를 읽는다. 없거나 하루 넘게 낡았거나 모델이 바뀌었으면 다시 계산해 저장(평소엔 스포트라이트 회차가 매일 쓴다)
 *   ② 후보 풀 보충(refreshCandidatePool — 빈틈·피인용·S2 추천·검색, 상위 80 초록·임베딩)
 *   ③ LLM 가점(refreshLlmHints — 과제 중심마다 1회, ≤ 6). 한도면 blocked(데몬이 공급자를 정지 — 묶음은 다음 회차가), 그 밖의 실패는 가점 없이 진행.
 *   ④ 처리 안 된 묶음(최신 묶음에 action null 행)이 있으면 **새 묶음을 만들지 않는다**(스펙 §0 "위에 쌓지 않는다") — counters.skippedUnconsumed.
 *      수동 회차([새로 뽑기]·[지금 실행] — ctx.manual)는 그래도 만든다.
 *   ⑤ 순위(rankCandidates 3 + 1 + 1) → 묶음 + 편 5행(trigger: 수동이면 manual, 아니면 weekly). 뽑을 편이 0이면 묶음을 만들지 않는다(빈 묶음은 화면을 속인다).
 *
 * 실패 규율(수확 러너와 같은 결): S2·임베딩의 건별 실패는 풀 보충이 격리해 ok + lastError(마지막 실패). 회차 전체가 던지면 failed(잡 백오프). runRound는 던지지 않는다.
 * counters: candidates(순위에 든 후보) · added(새 후보) · embedded · s2Calls · searchCalls · searched · picks · slotFallbacks · skippedUnconsumed · fetched ·
 * s2Failed · embedFailed · budgetHit(0/1) · profileRebuilt(0/1) · poolRefreshed(0/1 — 전체 회차 표지, hasWork의 7일 시계) · hintCalls · hinted(다른 접근 답) ·
 * hintFailed(파싱 실패·호출 실패 중심) · llmClaude·llmCodex·llmFallbacks(trackLlm) — 요약 표(summary.ts RECOMMEND)가 이 이름을 읽는다.
 */
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { jobRuns } from "@/db/schema";
import { embedModelName } from "@/embeddings/model";
import { s2PaperForRecommend, s2RecommendForPaper, s2SearchRecent } from "@/ingest/semantic-scholar";
import { asLimitError } from "@/notes/llm-limit";
import { formatRunError } from "@/ops/job-runs";
import { loadInterestProfile, refreshInterestProfile } from "@/recommend/profile";
import { refreshCandidatePool, type PoolDeps } from "@/recommend/pool";
import { refreshLlmHints } from "@/recommend/llm-hint";
import { rankCandidates } from "@/recommend/rank";
import { hasUnconsumedBatch, loadRankCandidates, saveBatch } from "@/recommend/store";
import { limitReason, trackLlm } from "./common";
import type { JobRunners } from "./types";

/** 캐시 신선도 — 스포트라이트 회차가 매일 쓰므로 하루를 넘기면 그 회차가 멈춰 있는 것이다(잡이 직접 다시 계산한다). */
export const PROFILE_MAX_AGE_MS = 24 * 3_600_000;
/** 전체 회차(후보 풀 보충 + LLM 가점 + 묶음)의 주기(스펙 §0 "기본 주기 7일 — 마지막 회차 +7일, 요일 고정 아님"). */
export const RECOMMEND_INTERVAL_DAYS = 7;
const DAY_MS = 86_400_000;

/**
 * 마지막 전체 회차의 시작 시각 — job_runs의 recommend ok 행 중 poolRefreshed가 1인(또는 그 칸이 생기기 전 — 1묶음 행은 전부 전체 회차) 최신 행.
 * 진행 중 행(finished_at null)은 세지 않는다(state.ts isOkRun과 같은 술어).
 */
export async function lastFullRoundAt(db: Db): Promise<Date | null> {
  const [row] = await db.select({ startedAt: jobRuns.startedAt }).from(jobRuns)
    .where(and(eq(jobRuns.job, "recommend"), eq(jobRuns.status, "ok"), isNotNull(jobRuns.finishedAt),
      sql`coalesce(${jobRuns.summary} ->> 'poolRefreshed', '1') = '1'`))
    .orderBy(desc(jobRuns.startedAt)).limit(1);
  return row?.startedAt ?? null;
}

/** 전체 회차가 도래했나 — 한 번도 없었거나 마지막 전체 회차 + 7일 ≤ now(경계 포함 — scheduler periodicDue와 같은 결). */
export async function fullRoundDue(db: Db, now: Date): Promise<boolean> {
  const last = await lastFullRoundAt(db);
  return last == null || last.getTime() + RECOMMEND_INTERVAL_DAYS * DAY_MS <= now.getTime();
}

export type RecommendRunnerDeps = Pick<PoolDeps, "s2Get" | "s2Recommend" | "s2Search"> & { now: () => Date };
const REAL_DEPS: RecommendRunnerDeps = {
  s2Get: s2PaperForRecommend, s2Recommend: s2RecommendForPaper, s2Search: s2SearchRecent, now: () => new Date(),
};

export function createRecommendRunners(deps: RecommendRunnerDeps = REAL_DEPS): JobRunners {
  return {
    hasWork: async (ctx) => ((await fullRoundDue(ctx.db, deps.now())) ? 1 : 0),

    async runRound(ctx) {
      const llm = trackLlm(ctx);
      try {
        const now = deps.now();
        let profile = await loadInterestProfile(ctx.db);
        let profileRebuilt = 0;
        if (!profile || now.getTime() - Date.parse(profile.computedAt) > PROFILE_MAX_AGE_MS || profile.model !== embedModelName()) {
          profile = await refreshInterestProfile(ctx.db, now, { embed: ctx.embed });
          profileRebuilt = 1;
        }
        const pool = await refreshCandidatePool(ctx.db, profile, {
          s2Get: deps.s2Get, s2Recommend: deps.s2Recommend, s2Search: deps.s2Search, embed: ctx.embed, now, log: ctx.log,
        });
        const counters: Record<string, number> = {
          candidates: pool.poolSize, added: pool.added, embedded: pool.embedded, s2Calls: pool.s2Calls, searchCalls: pool.searchCalls,
          searched: pool.searched, picks: 0, slotFallbacks: 0, skippedUnconsumed: 0, fetched: pool.fetched, s2Failed: pool.s2Failed,
          embedFailed: pool.embedFailed, budgetHit: pool.budgetHit ? 1 : 0, profileRebuilt, poolRefreshed: 1, hintCalls: 0, hinted: 0, hintFailed: 0,
        };
        let lastError = pool.lastError;

        // ③ LLM 가점 — 한도는 blocked(묶음은 공급자가 풀린 뒤 회차가 낸다), 그 밖의 실패는 가점 없이 진행.
        try {
          const hints = await refreshLlmHints(ctx.db, profile, { call: (p) => llm.text(p), now, log: ctx.log });
          counters.hintCalls = hints.calls;
          counters.hinted = hints.other;
          counters.hintFailed = hints.unparsed + hints.failed;
          lastError = hints.lastError ?? lastError;
        } catch (e) {
          const limit = asLimitError(e);
          if (!limit) throw e;
          ctx.log(`추천 — LLM 한도로 멈춤(풀 보충은 끝남: 새 후보 ${pool.added}·임베딩 ${pool.embedded}·S2 ${pool.s2Calls})`);
          return {
            status: "blocked", unitCount: 0, counters: { ...counters, poolRefreshed: 0, ...llm.counters() },
            provider: limit.provider, resetAt: limit.resetAt, error: limitReason(limit),
          };
        }
        const tail = { ...(lastError ? { lastError } : {}), ...llm.stamp() };

        if (!ctx.manual && (await hasUnconsumedBatch(ctx.db))) {
          counters.skippedUnconsumed = 1;
          ctx.log(`추천 — 처리 안 된 묶음이 있어 새로 뽑지 않음(풀만 보충: 새 후보 ${pool.added}·임베딩 ${pool.embedded}·S2 ${pool.s2Calls})`);
          return { status: "ok", unitCount: 1, counters: { ...counters, ...llm.counters() }, ...tail };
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
        ctx.log(`추천 완료 — 후보 ${candidates.length}·묶음 ${picks.length}편(대체 ${counters.slotFallbacks})·새 후보 ${pool.added}·임베딩 ${pool.embedded}`
          + `·S2 ${pool.s2Calls}(검색 ${pool.searchCalls})·LLM ${counters.hintCalls}` + (pool.budgetHit ? "·예산 소진" : ""));
        return { status: "ok", unitCount: 1, counters: { ...counters, ...llm.counters() }, ...tail };
      } catch (e) {
        const error = formatRunError(e);
        ctx.log(`실패 추천: ${error}`);
        return { status: "failed", unitCount: 0, counters: llm.counters(), ...llm.stamp(), error };
      }
    },
  };
}

export const recommendRunners: JobRunners = createRecommendRunners();

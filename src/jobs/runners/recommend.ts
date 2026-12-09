/**
 * recommend 잡 러너(2026-10-21 추천 스펙 §0·§5·§5b · 1묶음 브리프 E · 2묶음 A·B) — 한 회차 = runRound. S2 ≤ 100호출 · 로컬 임베딩 · LLM ≤ 6호출.
 *
 * 왜 batch 모드의 회차 잡인가(2묶음 — spotlight와 같은 결): 도는 때를 주기가 아니라 **데이터 조건(hasWork)**이 정한다(스펙 §5 "의존은 선언하지 않는다 —
 * hasWork가 데이터 조건으로 대체"). LLM 가점이 들어와 공급자 잡(usesProvider)이 됐다 — 정책 공급자·폴백·한도 정지·회로 차단·일일 총량을 다른 LLM 잡과
 * 같은 틀로 탄다. hasWork = planRound가 회차 하나를 낸다 = 아래 셋 중 하나(먼저 걸린 것):
 *   전체(weekly)  마지막 전체 회차(job_runs ok ∧ poolRefreshed 1 — 1묶음 행은 칸이 없어 전체)에서 RECOMMEND_INTERVAL_DAYS(7일)
 *   주제(topic)   관심 모델 캐시의 newTopics(profile.ts — 72시간 안 3편 ∧ 기존 중심 전부와 cos ≤ 0.2)가 있고, 최근 7일 주제 회차가 없고, 미처리 묶음이 없다
 *   소비(consumed) 최신 묶음의 모든 행이 처리됐고(action 있음), 최근 7일 소비 묶음이 CONSUMED_MAX_PER_WEEK(2)개 미만이고, 그 묶음 뒤에 소비 회차를 돈 적이 없다
 *                 (뽑을 편이 0이라 묶음이 안 생겨도 같은 묶음에 다시 돌지 않게)
 * 수동([새로 뽑기]·[지금 실행] — ctx.manual)은 조건과 무관하게 전체 회차(manual)다.
 *
 * 회차 셋:
 *   전체  ① 관심 모델(캐시 — 없거나 하루 넘게 낡았거나 모델이 바뀌었으면 다시 계산) ② 후보 풀 보충(빈틈·피인용·S2 추천·검색, 상위 80 초록·임베딩)
 *         ③ LLM 가점(과제 중심마다 1회, ≤ 6 — 한도면 blocked, 그 밖의 실패는 가점 없이) ④ 처리 안 된 묶음이 있으면 새 묶음을 만들지 않는다(스펙 §0
 *         "위에 쌓지 않는다" — 수동은 만든다) ⑤ 순위(3 + 1 + 1) → 묶음(weekly|manual). counters.poolRefreshed 1.
 *   소비  풀 재사용 — S2·검색·LLM 0회. 제외 사유만 다시 맞추고(syncExclusions — 방금 수집·무시한 편) 순위(3 + 1 + 1) → 묶음(consumed). counters.consumedRound 1.
 *   주제  그 주제 중심 하나만 검색 1회(searchOnly — 상세·S2 추천 0) + 로컬 임베딩 → 그 중심만으로 순위(활용 3, 같은 중심 3편 허용) → 묶음(topic, focus).
 *         counters.topicRound 1.
 * 뽑을 편이 0이면 묶음을 만들지 않는다(빈 묶음은 화면을 속인다).
 *
 * 실패 규율(수확 러너와 같은 결): S2·임베딩의 건별 실패는 풀 보충이 격리해 ok + lastError(마지막 실패). 회차 전체가 던지면 failed(잡 백오프). runRound는 던지지 않는다.
 * counters: candidates(순위에 든 후보) · added(새 후보) · embedded · s2Calls · searchCalls · searched · recounted(인용 수 묶음으로 새로 적은 후보 — 2묶음 D) · picks · slotFallbacks · skippedUnconsumed · fetched ·
 * s2Failed · embedFailed · budgetHit(0/1) · profileRebuilt(0/1) · poolRefreshed(0/1 — 전체 회차 표지, hasWork의 7일 시계) · consumedRound(0/1) · topicRound(0/1) ·
 * hintCalls · hinted(다른 접근 답) · hintFailed(파싱 실패·호출 실패 중심) · llmClaude·llmCodex·llmAgy·llmFallbacks(trackLlm) — 요약 표(summary.ts RECOMMEND)가 이 이름을 읽는다.
 */
import { and, desc, eq, gte, isNotNull, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { interestProfile, jobRuns } from "@/db/schema";
import { embedModelName } from "@/embeddings/model";
import { s2CitationCountsBatch, s2PaperForRecommend, s2RecommendForPaper, s2SearchRecent } from "@/ingest/semantic-scholar";
import { asLimitError } from "@/notes/llm-limit";
import { formatRunError } from "@/ops/job-runs";
import { loadInterestProfile, refreshInterestProfile } from "@/recommend/profile";
import { refreshCandidatePool, syncExclusions, type PoolDeps } from "@/recommend/pool";
import { refreshLlmHints } from "@/recommend/llm-hint";
import { rankCandidates } from "@/recommend/rank";
import { countBatchesSince, hasUnconsumedBatch, latestBatchState, loadRankCandidates, saveBatch } from "@/recommend/store";
import type { InterestProfile } from "@/recommend/types";
import { blockedFields, trackLlm } from "./common";
import type { JobCtx, JobRunners, RoundResult } from "./types";

/** 캐시 신선도 — 스포트라이트 회차가 매일 쓰므로 하루를 넘기면 그 회차가 멈춰 있는 것이다(잡이 직접 다시 계산한다). */
export const PROFILE_MAX_AGE_MS = 24 * 3_600_000;
/** 전체 회차(후보 풀 보충 + LLM 가점 + 묶음)의 주기(스펙 §0 "기본 주기 7일 — 마지막 회차 +7일, 요일 고정 아님"). */
export const RECOMMEND_INTERVAL_DAYS = 7;
/** 소비 트리거 상한 — 최근 7일 소비 묶음 수(스펙 §0·§8 ④ "주 2회"). */
export const CONSUMED_MAX_PER_WEEK = 2;
/** 주제 트리거 상한 — 최근 7일 주제 회차 수(스펙 §0 "그 주에 1회 보강 묶음"). */
export const TOPIC_MAX_PER_WEEK = 1;
/** 주제 회차의 묶음 크기(스펙 §0 "이 묶음은 그 주제 중심만으로 뽑는다, 3편"). */
export const TOPIC_PICKS = 3;
/** 관심 캐시의 newTopics를 믿는 나이 — 72시간 창으로 판정한 값이라 그보다 낡은 캐시의 판정은 쓰지 않는다. */
const TOPIC_FLAG_MAX_AGE_MS = 72 * 3_600_000;
const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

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

/** since 이후 시작한 recommend 회차 중 그 표지(consumedRound·topicRound)가 1인 행이 있나 — 시도 기록(묶음이 안 생긴 회차도 센다). */
async function roundSince(db: Db, marker: "consumedRound" | "topicRound", since: Date): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(jobRuns)
    .where(and(eq(jobRuns.job, "recommend"), gte(jobRuns.startedAt, since), sql`${jobRuns.summary} ->> ${marker} = '1'`));
  return Number(r?.n ?? 0);
}

export type RoundPlan =
  | { kind: "full"; trigger: "weekly" | "manual" }
  | { kind: "consumed" }
  | { kind: "topic"; centroidId: string };

/** 소비 조건(머리주석) — 최신 묶음이 다 처리됐고 · 7일 상한 안이고 · 그 묶음 뒤에 소비 회차를 돈 적이 없다. */
async function consumedReady(db: Db, now: Date): Promise<boolean> {
  const latest = await latestBatchState(db);
  if (!latest?.consumed) return false;
  if ((await countBatchesSince(db, "consumed", new Date(now.getTime() - WEEK_MS))) >= CONSUMED_MAX_PER_WEEK) return false;
  return (await roundSince(db, "consumedRound", latest.createdAt)) === 0;
}

/** 주제 조건(머리주석) — 반환 = 그 주제 중심 id(관심 모델 순서의 첫 새 주제) 또는 null. 캐시의 벡터는 읽지 않는다(newTopics·computedAt 두 칸만). */
async function topicReady(db: Db, now: Date): Promise<string | null> {
  const [row] = await db.select({ newTopics: sql<string[] | null>`${interestProfile.profile} -> 'newTopics'`, computedAt: interestProfile.computedAt })
    .from(interestProfile).where(eq(interestProfile.id, "default"));
  const ids = Array.isArray(row?.newTopics) ? row.newTopics.filter((x): x is string => typeof x === "string") : [];
  if (ids.length === 0 || !row || now.getTime() - row.computedAt.getTime() > TOPIC_FLAG_MAX_AGE_MS) return null;
  if (await hasUnconsumedBatch(db)) return null; // 손도 안 댄 묶음 위에 쌓지 않는다(1묶음 규칙)
  if ((await roundSince(db, "topicRound", new Date(now.getTime() - WEEK_MS))) >= TOPIC_MAX_PER_WEEK) return null;
  return ids[0];
}

/** 이번 회차가 무엇인가 — 수동 → 전체 도래 → 새 주제 → 소비. 아무 조건도 없으면 null(hasWork 0). */
export async function planRound(db: Db, now: Date, manual: boolean): Promise<RoundPlan | null> {
  if (manual) return { kind: "full", trigger: "manual" };
  if (await fullRoundDue(db, now)) return { kind: "full", trigger: "weekly" };
  const topic = await topicReady(db, now);
  if (topic) return { kind: "topic", centroidId: topic };
  if (await consumedReady(db, now)) return { kind: "consumed" };
  return null;
}

export type RecommendRunnerDeps = Pick<PoolDeps, "s2Get" | "s2Recommend" | "s2Search" | "s2Batch"> & { now: () => Date };
const REAL_DEPS: RecommendRunnerDeps = {
  s2Get: s2PaperForRecommend, s2Recommend: s2RecommendForPaper, s2Search: s2SearchRecent, s2Batch: s2CitationCountsBatch, now: () => new Date(),
};

/** 관심 모델 — 캐시가 없거나 하루 넘게 낡았거나 모델이 바뀌었으면 다시 계산해 저장. */
async function profileFor(ctx: JobCtx, now: Date): Promise<{ profile: InterestProfile; rebuilt: number }> {
  const cached = await loadInterestProfile(ctx.db);
  if (cached && now.getTime() - Date.parse(cached.computedAt) <= PROFILE_MAX_AGE_MS && cached.model === embedModelName()) return { profile: cached, rebuilt: 0 };
  return { profile: await refreshInterestProfile(ctx.db, now, { embed: ctx.embed }), rebuilt: 1 };
}

const ZERO = {
  candidates: 0, added: 0, embedded: 0, s2Calls: 0, searchCalls: 0, searched: 0, recounted: 0, picks: 0, slotFallbacks: 0, skippedUnconsumed: 0, fetched: 0,
  s2Failed: 0, embedFailed: 0, budgetHit: 0, profileRebuilt: 0, poolRefreshed: 0, consumedRound: 0, topicRound: 0, hintCalls: 0, hinted: 0, hintFailed: 0,
};

export function createRecommendRunners(deps: RecommendRunnerDeps = REAL_DEPS): JobRunners {
  const poolDeps = (ctx: JobCtx, now: Date): PoolDeps => ({
    s2Get: deps.s2Get, s2Recommend: deps.s2Recommend, s2Search: deps.s2Search, s2Batch: deps.s2Batch, embed: ctx.embed, now, log: ctx.log,
  });

  /** 전체 회차 — 풀 보충 + LLM 가점 + 묶음(weekly|manual). */
  async function fullRound(ctx: JobCtx, now: Date, trigger: "weekly" | "manual", llm: ReturnType<typeof trackLlm>): Promise<RoundResult> {
    const { profile, rebuilt } = await profileFor(ctx, now);
    const pool = await refreshCandidatePool(ctx.db, profile, poolDeps(ctx, now));
    const counters: Record<string, number> = {
      ...ZERO, candidates: pool.poolSize, added: pool.added, embedded: pool.embedded, s2Calls: pool.s2Calls, searchCalls: pool.searchCalls,
      searched: pool.searched, recounted: pool.recounted, fetched: pool.fetched, s2Failed: pool.s2Failed, embedFailed: pool.embedFailed,
      budgetHit: pool.budgetHit ? 1 : 0, profileRebuilt: rebuilt, poolRefreshed: 1,
    };
    let lastError = pool.lastError;
    // LLM 가점 — 한도는 blocked(묶음은 공급자가 풀린 뒤 회차가 낸다), 그 밖의 실패는 가점 없이 진행.
    try {
      const hints = await refreshLlmHints(ctx.db, profile, { call: (p) => llm.text("recommend-approach", p), now, log: ctx.log });
      counters.hintCalls = hints.calls;
      counters.hinted = hints.other;
      counters.hintFailed = hints.unparsed + hints.failed;
      llm.markUnreadable("recommend-approach", hints.unparsed); // 파서가 못 읽은 가점 답 — 다시 물을 칸이 없는 종류라 첫 답이 최종 답이다(호출 실패는 답이 없으니 아니다)
      lastError = hints.lastError ?? lastError;
    } catch (e) {
      const limit = asLimitError(e);
      if (!limit) throw e;
      ctx.log(`추천 — LLM 한도로 멈춤(풀 보충은 끝남: 새 후보 ${pool.added}·임베딩 ${pool.embedded}·S2 ${pool.s2Calls})`);
      return {
        status: "blocked", unitCount: 0, counters: { ...counters, poolRefreshed: 0, ...llm.counters() }, kinds: llm.kinds("blocked"),
        ...blockedFields(limit),
      };
    }
    const tail = { ...(lastError ? { lastError } : {}), ...llm.stamp() };
    if (trigger !== "manual" && (await hasUnconsumedBatch(ctx.db))) {
      counters.skippedUnconsumed = 1;
      ctx.log(`추천 — 처리 안 된 묶음이 있어 새로 뽑지 않음(풀만 보충: 새 후보 ${pool.added}·임베딩 ${pool.embedded}·S2 ${pool.s2Calls})`);
      return { status: "ok", unitCount: 1, counters: { ...counters, ...llm.counters() }, kinds: llm.kinds("ok"), ...tail };
    }
    const picked = await rankAndSave(ctx.db, profile, now, trigger, counters);
    ctx.log(`추천 완료 — 후보 ${counters.candidates}·묶음 ${picked}편(대체 ${counters.slotFallbacks})·새 후보 ${pool.added}·임베딩 ${pool.embedded}`
      + `·S2 ${pool.s2Calls}(검색 ${pool.searchCalls})·LLM ${counters.hintCalls}` + (pool.budgetHit ? "·예산 소진" : ""));
    return { status: "ok", unitCount: 1, counters: { ...counters, ...llm.counters() }, kinds: llm.kinds("ok"), ...tail };
  }

  /** 소비 회차 — 풀 재사용(S2·검색·LLM 0). */
  async function consumedRound(ctx: JobCtx, now: Date): Promise<RoundResult> {
    const { profile, rebuilt } = await profileFor(ctx, now);
    const synced = await syncExclusions(ctx.db);
    const counters: Record<string, number> = { ...ZERO, profileRebuilt: rebuilt, consumedRound: 1 };
    const picked = await rankAndSave(ctx.db, profile, now, "consumed", counters);
    ctx.log(`추천 소비 회차 — 풀 재사용(제외 갱신 ${synced})·후보 ${counters.candidates}·묶음 ${picked}편`);
    return { status: "ok", unitCount: 1, counters };
  }

  /** 주제 회차 — 그 주제 중심만 검색 1회 + 그 중심만으로 3편. */
  async function topicRound(ctx: JobCtx, now: Date, centroidId: string): Promise<RoundResult> {
    const { profile, rebuilt } = await profileFor(ctx, now);
    const counters: Record<string, number> = { ...ZERO, profileRebuilt: rebuilt, topicRound: 1 };
    const centroid = profile.centroids.find((c) => c.id === centroidId);
    if (!centroid) { // 판정 뒤 관심 모델이 다시 계산돼 그 주제가 사라졌다 — 시도는 기록한다(같은 판정으로 되돌아오지 않게)
      ctx.log(`추천 주제 회차 — 중심 ${centroidId}가 관심 모델에 없어 건너뜀`);
      return { status: "ok", unitCount: 1, counters };
    }
    const pool = await refreshCandidatePool(ctx.db, profile, { ...poolDeps(ctx, now), searchOnly: [centroid] });
    Object.assign(counters, {
      added: pool.added, embedded: pool.embedded, s2Calls: pool.s2Calls, searchCalls: pool.searchCalls, searched: pool.searched,
      s2Failed: pool.s2Failed, embedFailed: pool.embedFailed,
    });
    const focus: InterestProfile = { ...profile, centroids: [centroid] };
    const picked = await rankAndSave(ctx.db, focus, now, "topic", counters, { snapshot: profile, focus: centroid.id });
    ctx.log(`추천 주제 회차 — '${centroid.label}'·검색 후보 ${pool.searched}·후보 ${counters.candidates}·묶음 ${picked}편`);
    return { status: "ok", unitCount: 1, counters, ...(pool.lastError ? { lastError: pool.lastError } : {}) };
  }

  return {
    hasWork: async (ctx) => ((await planRound(ctx.db, deps.now(), false)) ? 1 : 0),

    async runRound(ctx) {
      const llm = trackLlm(ctx);
      try {
        const now = deps.now();
        const plan = await planRound(ctx.db, now, ctx.manual);
        if (!plan) { // 판정과 실행 사이에 조건이 풀렸다(다른 경로가 묶음을 처리·생성) — 빈 회차, 7일 시계는 그대로
          ctx.log("추천 — 지금 회차를 낼 조건이 없음(건너뜀)");
          return { status: "ok", unitCount: 0, counters: { ...ZERO } };
        }
        if (plan.kind === "consumed") return await consumedRound(ctx, now);
        if (plan.kind === "topic") return await topicRound(ctx, now, plan.centroidId);
        return await fullRound(ctx, now, plan.trigger, llm);
      } catch (e) {
        const error = formatRunError(e);
        ctx.log(`실패 추천: ${error}`);
        return { status: "failed", unitCount: 0, counters: llm.counters(), ...llm.stamp(), kinds: llm.kinds("failed"), error };
      }
    },
  };
}

/** 순위 → 묶음 저장(편이 0이면 묶음 없음). counters의 candidates·picks·slotFallbacks를 채우고 뽑은 편 수를 돌려준다.
 *  주제 회차는 그 중심 하나로 활용 TOPIC_PICKS편(같은 중심 상한을 그만큼 연다)이고, 스냅숏은 전체 프로필 + focus. */
async function rankAndSave(
  db: Db, profile: InterestProfile, now: Date, trigger: "weekly" | "manual" | "consumed" | "topic", counters: Record<string, number>,
  topic?: { snapshot: InterestProfile; focus: string },
): Promise<number> {
  const empty = profile.centroids.length === 0;
  const candidates = await loadRankCandidates(db, { withUnembedded: empty });
  const picks = rankCandidates(profile, candidates, topic
    ? { now, slots: { exploit: TOPIC_PICKS, otherMethod: 0, momentum: 0 }, maxPerCentroid: TOPIC_PICKS }
    : { now });
  counters.candidates = candidates.length;
  if (picks.length > 0) {
    await saveBatch(db, { trigger, profile: topic?.snapshot ?? profile, poolSize: candidates.length, picks, now, focus: topic?.focus });
  }
  counters.picks = picks.length;
  counters.slotFallbacks = picks.filter((p) => p.components.slotFallback).length;
  return picks.length;
}

export const recommendRunners: JobRunners = createRecommendRunners();

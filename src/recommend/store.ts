/**
 * 추천 묶음·원장 입구(2026-10-21 추천 스펙 §3·§4·§6) — 묶음 쓰기(recommend 잡)·행동 쓰기(수집·무시 API)·읽기(홈 블록·/recommend) 한 곳.
 * 표: recommendation_candidates(읽기만 — 쓰기는 pool.ts) · recommendation_batches · recommendations. ARCHITECTURE §2 소유권 표.
 */
import { and, desc, eq, gte, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { recommendationBatches, recommendationCandidates, recommendations } from "@/db/schema";
import { embedModelName } from "@/embeddings/model";
import { collectPaper, type CollectInput, type CollectResult } from "@/ingest/collect";
import { profileSnapshot } from "./profile";
import type { RankCandidate, RankedPick } from "./rank";
import type { InterestProfile } from "./types";
import type { RecommendTrigger } from "./vocab";

/** 순위 재료 — 제외 아님 ∧ (현재 모델 임베딩 있음 | withUnembedded면 임베딩 없는 것도 — 빈 프로필은 구조 점수만 쓴다). */
export async function loadRankCandidates(db: Db, opts: { withUnembedded?: boolean } = {}): Promise<RankCandidate[]> {
  const model = embedModelName();
  const cond = opts.withUnembedded
    ? isNull(recommendationCandidates.excludedReason)
    : and(isNull(recommendationCandidates.excludedReason), isNotNull(recommendationCandidates.embedding), eq(recommendationCandidates.embeddingModel, model));
  const rows = await db.select({
    s2Id: recommendationCandidates.s2Id, arxivId: recommendationCandidates.arxivId, title: recommendationCandidates.title,
    year: recommendationCandidates.year, citationCount: recommendationCandidates.citationCount,
    prevCitationCount: recommendationCandidates.prevCitationCount, countedAt: recommendationCandidates.countedAt,
    prevCountedAt: recommendationCandidates.prevCountedAt, sources: recommendationCandidates.sources,
    structural: recommendationCandidates.structural, embedding: recommendationCandidates.embedding,
    embeddingModel: recommendationCandidates.embeddingModel, titleOnly: recommendationCandidates.titleOnly,
    firstAuthor: recommendationCandidates.firstAuthor, llmHint: recommendationCandidates.llmHint,
    openAccessPdfUrl: recommendationCandidates.openAccessPdfUrl,
  }).from(recommendationCandidates).where(cond);
  return rows.map(({ embeddingModel, ...r }) => ({ ...r, embedding: embeddingModel === model ? r.embedding : null }));
}

/** 최신 묶음에 아직 처리하지 않은 편(action null)이 있나 — 스펙 §0 "손도 안 댄 묶음 위에 쌓지 않는다". */
export async function hasUnconsumedBatch(db: Db): Promise<boolean> {
  const [latest] = await db.select({ id: recommendationBatches.id }).from(recommendationBatches)
    .orderBy(desc(recommendationBatches.createdAt)).limit(1);
  if (!latest) return false;
  const [open] = await db.select({ id: recommendations.id }).from(recommendations)
    .where(and(eq(recommendations.batchId, latest.id), isNull(recommendations.action))).limit(1);
  return open != null;
}

/** 최신 묶음의 머리와 "다 처리됐나"(행이 있고 action null 행이 없다) — 소비 트리거(2묶음 B)의 재료. 묶음이 없으면 null. */
export async function latestBatchState(db: Db): Promise<{ id: string; createdAt: Date; consumed: boolean } | null> {
  const [latest] = await db.select({ id: recommendationBatches.id, createdAt: recommendationBatches.createdAt }).from(recommendationBatches)
    .orderBy(desc(recommendationBatches.createdAt)).limit(1);
  if (!latest) return null;
  const [c] = await db.select({
    total: sql<number>`count(*)::int`, open: sql<number>`count(*) filter (where ${recommendations.action} is null)::int`,
  }).from(recommendations).where(eq(recommendations.batchId, latest.id));
  return { ...latest, consumed: Number(c?.total ?? 0) > 0 && Number(c?.open ?? 0) === 0 };
}

/** since 이후 만든 그 트리거의 묶음 수(소비 트리거 상한 — 2묶음 B). */
export async function countBatchesSince(db: Db, trigger: RecommendTrigger, since: Date): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(recommendationBatches)
    .where(and(eq(recommendationBatches.trigger, trigger), gte(recommendationBatches.createdAt, since)));
  return Number(r?.n ?? 0);
}

/** 묶음 한 벌(머리 + 편) — 한 트랜잭션. 반환 = 묶음 id. */
export async function saveBatch(
  db: Db,
  input: { trigger: RecommendTrigger; profile: InterestProfile; poolSize: number; picks: readonly RankedPick[]; now: Date; focus?: string },
): Promise<string> {
  return db.transaction(async (tx) => {
    const [b] = await tx.insert(recommendationBatches).values({
      createdAt: input.now, trigger: input.trigger, profile: profileSnapshot(input.profile, input.focus), poolSize: input.poolSize,
    }).returning({ id: recommendationBatches.id });
    if (input.picks.length > 0) {
      await tx.insert(recommendations).values(input.picks.map((p) => ({
        batchId: b.id, position: p.position, s2Id: p.candidate.s2Id, arxivId: p.candidate.arxivId,
        openAccessPdfUrl: p.candidate.openAccessPdfUrl ?? null, // 홈·/recommend가 원장만 읽는다 — 수집 경로를 행에 싣는다(0071)
        title: p.candidate.title ?? p.candidate.s2Id,
        year: p.candidate.year, citationCount: p.candidate.citationCount, slot: p.slot, score: p.score, components: p.components, reason: p.reason,
      })));
    }
    return b.id;
  });
}

// ─── 행동 ─────────────────────────────────────────────────────────────────────────────────────────

export type ActResult = "ok" | "not_found" | "already";

/**
 * 추천 한 편의 [+ 수집] — 논문 생성(collectPaper, 입장 경로 recommend/user)과 원장 기록(action collected·paper_id)을 **한 트랜잭션**에.
 * 이미 서재에 있으면(exists) 그 논문을 가리키며 collected로 적는다(그 편은 처리됐다). arXiv·공개 PDF가 없는 편은 서지만 있는 논문으로 들어온다
 * (2026-11-25 — collectPaper). not_collectable(신원이 하나도 없다 — 추천 후보는 늘 S2 id가 있어 사실상 없다)이면 원장을 건드리지 않는다(행이 그대로
 * 남아 [관심 없음]을 고를 수 있다). 이미 처리된 행은 덮지 않는다(action null인 행만).
 */
export async function collectRecommended(db: Db, recommendationId: string, input: Omit<CollectInput, "entry">, now: Date): Promise<CollectResult> {
  return db.transaction(async (tx) => {
    const r = await collectPaper(tx as Db, { ...input, entry: { via: "recommend", by: "user" } });
    if (r.result !== "not_collectable" && r.paperId) {
      await tx.update(recommendations).set({ action: "collected", actedAt: now, paperId: r.paperId })
        .where(and(eq(recommendations.id, recommendationId), isNull(recommendations.action)));
    }
    return r;
  });
}

/** [관심 없음] — 미처리 행에만 한 번(되돌리기 없음 — 2묶음 후보). */
export async function dismissRecommendation(db: Db, id: string, now: Date): Promise<ActResult> {
  const [row] = await db.select({ action: recommendations.action }).from(recommendations).where(eq(recommendations.id, id));
  if (!row) return "not_found";
  if (row.action != null) return "already";
  const done = await db.update(recommendations).set({ action: "dismissed", actedAt: now })
    .where(and(eq(recommendations.id, id), isNull(recommendations.action))).returning({ id: recommendations.id });
  return done.length > 0 ? "ok" : "already";
}

// ─── 읽기(홈 블록·/recommend) ─────────────────────────────────────────────────────────────────────

export type PickRow = typeof recommendations.$inferSelect;
export type BatchRow = typeof recommendationBatches.$inferSelect;

/** 최신 묶음과 그 전 행(position 순). 묶음이 없으면 null. 홈 블록(app/home/home-data.ts loadHomePicks)·/recommend 표 1이 읽는다. */
export async function loadLatestBatch(db: Db): Promise<{ batch: BatchRow; rows: PickRow[] } | null> {
  const [batch] = await db.select().from(recommendationBatches).orderBy(desc(recommendationBatches.createdAt)).limit(1);
  if (!batch) return null;
  return { batch, rows: await loadBatchPicks(db, batch.id) };
}

export type BatchSummary = { batch: BatchRow; total: number; collected: number; dismissed: number; open: number };

/** /recommend — 최근 묶음 n개와 각 묶음의 수집·무시·미처리 수(최신 먼저). */
export async function loadBatchSummaries(db: Db, n: number): Promise<BatchSummary[]> {
  const batches = await db.select().from(recommendationBatches).orderBy(desc(recommendationBatches.createdAt)).limit(n);
  if (batches.length === 0) return [];
  const counts = await db.select({
    batchId: recommendations.batchId, action: recommendations.action, n: sql<number>`count(*)::int`,
  }).from(recommendations).where(inArray(recommendations.batchId, batches.map((b) => b.id))).groupBy(recommendations.batchId, recommendations.action);
  return batches.map((batch) => {
    const of = (a: "collected" | "dismissed" | null) => Number(counts.find((c) => c.batchId === batch.id && c.action === a)?.n ?? 0);
    const collected = of("collected");
    const dismissed = of("dismissed");
    const open = of(null);
    return { batch, total: collected + dismissed + open, collected, dismissed, open };
  });
}

/** /recommend 표 1·3 — 한 묶음의 전 행(position 순). */
export async function loadBatchPicks(db: Db, batchId: string): Promise<PickRow[]> {
  return db.select().from(recommendations).where(eq(recommendations.batchId, batchId)).orderBy(recommendations.position);
}

/** /recommend "원천별 보기"(2묶음 C — 옛 /gaps 흡수)의 한 행 — 후보 풀의 그 원천 후보. approach = LLM이 "다른 접근"이라 답한 한 줄(없으면 null). */
export type SourceRow = {
  s2Id: string; arxivId: string | null; openAccessPdfUrl: string | null; title: string | null; year: number | null; citationCount: number | null;
  citedBy: number; approach: string | null;
};

/** 후보 풀에서 그 원천(피인용·검색)의 후보 — 제외 아님 ∧ 제목 있음. 피인용은 서재를 인용한 편수 → 인용 수, 검색은 인용 수 순(동률 s2Id).
 *  빈틈 절은 이 함수가 아니라 citationGaps(옛 /gaps 본표 규칙 그대로 — S2 id 없는 참고문헌·OA PDF까지)를 읽는다. */
export async function loadSourceRows(db: Db, source: "reception" | "search", limit: number): Promise<SourceRow[]> {
  const c = recommendationCandidates;
  const rows = await db.select({
    s2Id: c.s2Id, arxivId: c.arxivId, openAccessPdfUrl: c.openAccessPdfUrl, title: c.title, year: c.year, citationCount: c.citationCount,
    sources: c.sources, llmHint: c.llmHint,
  }).from(c)
    .where(and(isNull(c.excludedReason), isNotNull(c.title), sql`(${c.sources} -> 'kinds') @> ${JSON.stringify([source])}::jsonb`))
    .orderBy(...(source === "reception" ? [sql`(${c.sources} ->> 'citedBy')::int desc`] : []), sql`${c.citationCount} desc nulls last`, c.s2Id)
    .limit(limit);
  return rows.map((r) => ({
    s2Id: r.s2Id, arxivId: r.arxivId, openAccessPdfUrl: r.openAccessPdfUrl, title: r.title, year: r.year, citationCount: r.citationCount,
    citedBy: r.sources.citedBy,
    approach: r.llmHint?.otherApproach ? r.llmHint.approach : null,
  }));
}

/** /recommend 측정 — 최근 n묶음의 행 전부(자리별 수집률 재료). */
export async function loadRecentPickRows(db: Db, batchIds: readonly string[]): Promise<Pick<PickRow, "batchId" | "slot" | "action">[]> {
  if (batchIds.length === 0) return [];
  return db.select({ batchId: recommendations.batchId, slot: recommendations.slot, action: recommendations.action })
    .from(recommendations).where(inArray(recommendations.batchId, [...batchIds]));
}

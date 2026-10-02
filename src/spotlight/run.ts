/**
 * 잡 spotlight 한 회차(홈 스포트라이트 스펙 §2 "잡 spotlight") — collect → filter → score → store.
 *
 *   collect  종류별 수집기(collectors/index.ts COLLECTORS). 수집기 하나가 던지면 **그 수집기만** 건너뛰고 이름을 남긴다 —
 *            그 수집기의 kinds는 이번 회차에 판정하지 않았으므로 만료 범위에서도 뺀다(curate 임베딩 격리와 같은 규율:
 *            한 갈래의 고장이 다른 갈래 카드를 지우지도, 자기 카드를 거짓 만료시키지도 않는다).
 *            ctx는 회차에 **한 번** 만들어 같은 객체를 모든 수집기에 넘긴다 — internalCites(ctx.ts)가 ctx 객체를 키로
 *            메모하므로 사본(`{ ...ctx }`)을 넘기면 citations 전 행 스캔이 수집기마다 다시 돈다.
 *   filter   신선도가 만료 문턱(EXPIRE_FRESHNESS) 아래인 일을 먼저 떨군다(스펙 §3 "반감기의 5.6배면 잡이 만료") →
 *            filters.ts(사람이 한 변경·목적지 없는 대상·키 중복) → 사용자가 숨긴(dismissed) 카드의 키(R43 — 드묾·중앙값은
 *            활성 카드 기준이라 점수 전에 뺀다. 숨긴 행은 upsert·expire 어느 쪽에도 닿지 않고 그대로 남는다).
 *   score    기본 점수(종류·크기·드묾·거리·확인 가치). 거리 재료(앵커 엔티티·방문·핀/나중에/메모·하이라이트)는 여기서 한 번 읽는다.
 *   store    upsert(노출 칸·dismissed는 store가 지킨다) → 이번에 안 나온 active 카드(성공한 수집기의 종류만)를 expired로.
 *
 * 멱등: 같은 원천이면 같은 키 집합이라 두 번 돌려도 행이 늘지 않는다(키 = 종류:대상:판별자 — 수집기 계약).
 * now는 주입이다 — 러너가 new Date()를 넘기고 테스트가 고정한다.
 */
import { and, desc, eq, gt, inArray, isNotNull, ne, notInArray, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  authorIdentityRevisions, entityRevisions, highlights, institutionAliasRevisions, jobRuns, methodRevisions, paperEvents, papers,
} from "@/db/schema";
import { COLLECTORS } from "@/spotlight/collectors";
import { buildCollectCtx, type CollectCtx, type Collector } from "@/spotlight/collectors/ctx";
import { filterDrafts } from "@/spotlight/filters";
import type { KindId } from "@/spotlight/kinds";
import { isExpired, scoreDrafts } from "@/spotlight/score";
import { expireMissing, listCards, upsertCards, visitKey } from "@/spotlight/store";
import type { CardDraft } from "@/spotlight/types";

/** 회차 요약 — kept는 거르기(만료 문턱·filters·숨긴 키)를 다 지나 점수·저장으로 간 초안 수다. */
export type SpotlightRunSummary = {
  collected: number; kept: number; inserted: number; updated: number; expired: number; failedCollectors: string[];
};

/** 새 행이 없어도 이만큼 지나면 다시 돈다 — 발견 갈래(서재 재료로 계산)·내 기록(방문·메모)은 원천 표 다섯 밖에서 바뀐다. */
export const SPOTLIGHT_STALE_MS = 24 * 60 * 60_000;

/** 거리 요인 재료(스펙 §3 "거리") — 회차당 한 번 읽고, 카드마다 연결 논문으로 판정한다. */
async function distanceSignals(db: Db, ctx: CollectCtx) {
  const anchorEntities = new Set(ctx.anchors.inputs.map((a) => `${a.kind}:${a.entityId}`));
  const flagged = new Set((await db.select({ id: papers.id }).from(papers)
    .where(or(isNotNull(papers.queueState), isNotNull(papers.whyNote)))).map((r) => r.id));
  const highlighted = new Set((await db.selectDistinct({ id: highlights.paperId }).from(highlights)).map((r) => r.id));
  return (d: CardDraft) => ({
    isAnchorEntity: (d.subjectKind === "method" || d.subjectKind === "task") && d.subjectId != null
      && anchorEntities.has(`${d.subjectKind}:${d.subjectId}`),
    visits: d.subjectId == null ? 0 : ctx.visits.get(visitKey(d.subjectKind, d.subjectId)) ?? 0,
    flaggedPaper: d.paperIds.some((p) => flagged.has(p)),
    hasHighlight: d.paperIds.some((p) => highlighted.has(p)),
  });
}

export async function runSpotlight(
  db: Db,
  deps: { now: Date; collectors?: Collector[]; onCollectorFailure?: (name: string, e: unknown) => void },
): Promise<SpotlightRunSummary> {
  const { now } = deps;
  const collectors = deps.collectors ?? COLLECTORS;
  const ctx = await buildCollectCtx(db, now);

  const drafts: CardDraft[] = [];
  const judged = new Set<KindId>(); // 이번 회차에 실제로 판정한 종류 — 만료 범위
  const failedCollectors: string[] = [];
  for (const c of collectors) {
    try {
      drafts.push(...(await c.collect(ctx)));
      for (const k of c.kinds) judged.add(k);
    } catch (e) {
      failedCollectors.push(c.name);
      deps.onCollectorFailure?.(c.name, e);
    }
  }

  const live = drafts.filter((d) => !isExpired(d.kind, d.occurredAt, now));
  const { kept } = filterDrafts(live);
  const hidden = new Set((await listCards(db, { statuses: ["dismissed"] })).map((c) => c.key));
  const shown = kept.filter((d) => !hidden.has(d.key));
  const scored = scoreDrafts(shown, await distanceSignals(db, ctx));
  const { inserted, updated } = await upsertCards(db, scored, now);
  const expired = await expireMissing(db, scored.map((d) => d.key), [...judged], now);
  return { collected: drafts.length, kept: scored.length, inserted, updated, expired, failedCollectors };
}

/**
 * 돌 일이 있나 — 성공 회차가 없다 ∨ 마지막 성공 회차 **시작**에서 24시간이 지났다 ∨ 그 시작 뒤 원천 표 다섯에
 * **카드를 바꿀 수 있는** 새 행이 있다(R34·R45 — 각 수집기가 카드로 읽는 행과 그 행을 되돌리는 행):
 *   method_revisions 전부 · entity_revisions update·user_edit(사람이 그날 마지막으로 고치면 그날 카드가 빠진다 — library.ts afterLastHuman) ·
 *   author_identity_revisions correct·revert · institution_alias_revisions 결정이 바뀐 행(승격·재지정 중 before ≠ after,
 *   첫 결정·같은 기관 재선택·건너뜀은 아니다)과 revert · paper_events 중 absorbed_duplicate(홈 흡수 알림 — 카드 아님) 밖 전부.
 * no_change·verify·skip 같은 행에 반응하면 enrich·verify가 도는 동안 시간당 상한까지 헛돈다.
 * 기준이 끝이 아니라 시작인 이유: 회차가 원천을 읽는 동안 들어온 행(created_at이 시작과 끝 사이)을 끝 기준으로 재면
 * 영영 놓친다. 셈은 표마다 `limit 1` 존재 질의라 싸다 — cheapBacklog 잡이라 데몬이 판정 조립마다(30초 안전망마다)
 * 부르고, 웹 잡 표도 행마다 부른다. 캐시하지 않는다(스펙 §2 "별도 신호 배선 없음").
 */
export async function spotlightHasWork(db: Db, now: Date): Promise<boolean> {
  const [last] = await db.select({ startedAt: jobRuns.startedAt }).from(jobRuns)
    .where(and(eq(jobRuns.job, "spotlight"), eq(jobRuns.status, "ok"), isNotNull(jobRuns.finishedAt))) // isOkRun과 같은 술어
    .orderBy(desc(jobRuns.startedAt))
    .limit(1);
  if (!last) return true;
  const since = last.startedAt;
  if (now.getTime() - since.getTime() >= SPOTLIGHT_STALE_MS) return true;
  const iar = institutionAliasRevisions;
  const probes = await Promise.all([
    db.select({ id: methodRevisions.id }).from(methodRevisions).where(gt(methodRevisions.createdAt, since)).limit(1),
    db.select({ id: entityRevisions.id }).from(entityRevisions)
      .where(and(gt(entityRevisions.createdAt, since), inArray(entityRevisions.action, ["update", "user_edit"]))).limit(1),
    db.select({ id: authorIdentityRevisions.id }).from(authorIdentityRevisions)
      .where(and(gt(authorIdentityRevisions.createdAt, since), inArray(authorIdentityRevisions.action, ["correct", "revert"]))).limit(1),
    // 결정이 바뀐 행 = library.ts institution_change가 읽는 술어(R45)와 같은 모양 + 그 행을 되돌리는 revert.
    db.select({ id: iar.id }).from(iar).where(and(gt(iar.createdAt, since), or(
      and(inArray(iar.action, ["promote", "reassign"]), isNotNull(iar.beforeId), isNotNull(iar.afterId), ne(iar.beforeId, iar.afterId)),
      eq(iar.action, "revert"),
    ))).limit(1),
    db.select({ id: paperEvents.id }).from(paperEvents)
      .where(and(gt(paperEvents.createdAt, since), notInArray(paperEvents.kind, ["absorbed_duplicate"]))).limit(1),
  ]);
  return probes.some((rows) => rows.length > 0);
}

/**
 * 잡 spotlight 한 회차(홈 스포트라이트 스펙 §2 "잡 spotlight") — collect → filter → score → store.
 *
 *   collect  종류별 수집기(collectors/index.ts COLLECTORS). 수집기 하나가 던지면 **그 수집기만** 건너뛰고 이름을 남긴다 —
 *            그 수집기의 kinds는 이번 회차에 판정하지 않았으므로 만료 범위에서도 뺀다(curate 임베딩 격리와 같은 규율:
 *            한 갈래의 고장이 다른 갈래 카드를 지우지도, 자기 카드를 거짓 만료시키지도 않는다).
 *            ctx는 회차에 **한 번** 만들어 같은 객체를 모든 수집기에 넘긴다 — internalCites(ctx.ts)가 ctx 객체를 키로
 *            메모하므로 사본(`{ ...ctx }`)을 넘기면 citations 전 행 스캔이 수집기마다 다시 돈다.
 *            수집기가 **선언한 kinds 밖**의 종류를 내면 그 초안은 버린다 — 만료 범위(judged)는 선언한 kinds로 정하므로 남기면
 *            어느 회차도 닫지 못하는 카드가 된다. 수집기 실패는 아니라(나머지 초안은 반영) onCollectorFailure로 한 줄만 알린다.
 *   filter   신선도가 만료 문턱(EXPIRE_FRESHNESS) 아래인 일을 먼저 떨군다(스펙 §3 "반감기의 5.6배면 잡이 만료") →
 *            filters.ts(사람이 한 변경·목적지 없는 대상·키 중복) → 사용자가 숨긴(dismissed) 카드의 키(R43 — 드묾·중앙값은
 *            활성 카드 기준이라 점수 전에 뺀다. 숨긴 행은 upsert에 닿지 않는다 — 사실이 이번 회차에 없으면 아래 store가 닫는다).
 *   score    기본 점수(종류·크기·드묾·거리·확인 가치). 거리 재료(앵커 엔티티·방문·핀/나중에/메모·하이라이트)는 여기서 한 번 읽는다.
 *            내 기록 갈래(why_note·highlight)는 핀·메모·하이라이트를 세지 않는다(distanceSignals).
 *   store    upsert(노출 칸·dismissed는 store가 지킨다) → 이번에 안 나온 active·숨긴 카드(성공한 수집기의 종류만)를 expired로 →
 *            등록된 종류(KIND_IDS) 밖의 active 행(은퇴한 종류)도 expired로(expireUnknownKinds — 10-07 2차) →
 *            EXPIRED_KEEP_DAYS 넘게 닫혀 있던 행을 지운다(purgeExpired — 로그 한 줄).
 *
 * 멱등: 같은 원천이면 같은 키 집합이라 두 번 돌려도 행이 늘지 않는다(키 = 종류:대상:판별자 — 수집기 계약).
 * now는 주입이다 — 러너가 new Date()를 넘기고 테스트가 고정한다.
 */
import { and, desc, eq, gt, inArray, isNotNull, ne, notInArray, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  authorIdentityRevisions, authors, citations, entityRevisions, highlights, institutionAliasRevisions, jobRuns, methodRevisions, paperCaptures,
  paperEvents, papers, recommendationBatches, recommendations,
} from "@/db/schema";
import { CITATION_LLM_DECIDED } from "@/citations/awaiting";
import { COLLECTORS } from "@/spotlight/collectors";
import { buildCollectCtx, type CollectCtx, type Collector } from "@/spotlight/collectors/ctx";
import { definitionRevisionRows } from "@/spotlight/collectors/library";
import { filterDrafts } from "@/spotlight/filters";
import type { KindId } from "@/spotlight/kinds";
import { halfLifeOf, isExpired, scoreDrafts } from "@/spotlight/score";
import { expireCards, expireMissing, expireUnknownKinds, listCards, purgeExpired, upsertCards, visitKey } from "@/spotlight/store";
import type { CardDraft } from "@/spotlight/types";

/** 회차 요약 — kept는 거르기(만료 문턱·filters·숨긴 키)를 다 지나 점수·저장으로 간 초안 수다. */
export type SpotlightRunSummary = {
  collected: number; kept: number; inserted: number; updated: number; expired: number; failedCollectors: string[];
};

/** 새 행이 없어도 이만큼 지나면 다시 돈다 — 발견 갈래(서재 재료로 계산)·내 기록(방문·메모)은 원천 표 일곱 밖에서 바뀐다. */
export const SPOTLIGHT_STALE_MS = 24 * 60 * 60_000;
/** 닫힌(expired) 카드를 남겨 두는 날수 — 그 안에 같은 키가 다시 나오면 노출 기록을 이어 되살리고(store 불변식 ③), 넘으면
 *  회차 끝에 지운다(purgeExpired). 가장 긴 반감기(5일)의 만료 문턱(×5.6 ≈ 28일)보다 길게 — 감쇠로 닫힌 카드가 다시 나올 창. */
export const EXPIRED_KEEP_DAYS = 30;
const DAY_MS = 24 * 60 * 60_000;

/**
 * 내 기록 갈래 — 거리의 핀·메모·하이라이트 신호를 세지 않는 종류. 메모 카드의 논문에는 늘 메모가, 하이라이트 카드의 논문에는
 * 늘 하이라이트가 있다(카드가 생긴 이유 자체). 그것을 "가까움"으로 세면 거리가 종류마다 상수만큼 올라 종류 기본값을 몰래
 * 올린 것과 같다. 앵커 엔티티·방문은 카드 자신과 무관한 신호라 그대로 센다.
 */
const SELF_EVIDENT_KINDS: ReadonlySet<KindId> = new Set<KindId>(["why_note", "highlight"]);

/** 거리 요인 재료(스펙 §3 "거리") — 회차당 한 번 읽고, 카드마다 연결 논문으로 판정한다. */
async function distanceSignals(db: Db, ctx: CollectCtx) {
  const anchorEntities = new Set(ctx.anchors.inputs.map((a) => `${a.kind}:${a.entityId}`));
  const flagged = new Set((await db.select({ id: papers.id }).from(papers)
    .where(or(isNotNull(papers.queueState), isNotNull(papers.whyNote)))).map((r) => r.id));
  const highlighted = new Set((await db.selectDistinct({ id: highlights.paperId }).from(highlights)).map((r) => r.id));
  return (d: CardDraft) => {
    const counts = !SELF_EVIDENT_KINDS.has(d.kind); // false = 내 기록 갈래 — 핀·메모·하이라이트를 근거로 쓰지 않는다
    return {
      isAnchorEntity: (d.subjectKind === "method" || d.subjectKind === "task") && d.subjectId != null
        && anchorEntities.has(`${d.subjectKind}:${d.subjectId}`),
      visits: d.subjectId == null ? 0 : ctx.visits.get(visitKey(d.subjectKind, d.subjectId)) ?? 0,
      flaggedPaper: counts && d.paperIds.some((p) => flagged.has(p)),
      hasHighlight: counts && d.paperIds.some((p) => highlighted.has(p)),
    };
  };
}

export async function runSpotlight(
  db: Db,
  deps: {
    now: Date; collectors?: Collector[]; onCollectorFailure?: (name: string, e: unknown) => void;
    /** 회차 로그 한 줄(러너가 ctx.log를 넘긴다) — 요약 counters에 싣지 않는 일(오래된 만료 행 정리)을 알린다. */
    log?: (line: string) => void;
  },
): Promise<SpotlightRunSummary> {
  const { now } = deps;
  const collectors = deps.collectors ?? COLLECTORS;
  const ctx = await buildCollectCtx(db, now);

  const drafts: CardDraft[] = [];
  const judged = new Set<KindId>(); // 이번 회차에 실제로 판정한 종류 — 만료 범위
  const failedCollectors: string[] = [];
  for (const c of collectors) {
    let out: CardDraft[];
    try {
      out = await c.collect(ctx);
    } catch (e) {
      failedCollectors.push(c.name);
      deps.onCollectorFailure?.(c.name, e);
      continue;
    }
    for (const k of c.kinds) judged.add(k);
    const declared = new Set<KindId>(c.kinds);
    const stray = out.filter((d) => !declared.has(d.kind));
    if (stray.length > 0) {
      const kinds = [...new Set(stray.map((d) => d.kind))].join(", ");
      deps.onCollectorFailure?.(c.name, new Error(`선언 밖 종류(${kinds}) 초안 ${stray.length}장을 버림 — 나머지는 반영`));
    }
    drafts.push(...(stray.length > 0 ? out.filter((d) => declared.has(d.kind)) : out));
  }

  const live = drafts.filter((d) => !isExpired(d.kind, d.occurredAt, now));
  const { kept } = filterDrafts(live);
  const dismissed = await listCards(db, { statuses: ["dismissed"] });
  const hidden = new Set(dismissed.map((c) => c.key));
  const shown = kept.filter((d) => !hidden.has(d.key));
  const scored = scoreDrafts(shown, await distanceSignals(db, ctx));
  const { inserted, updated } = await upsertCards(db, scored, now);
  // active 카드는 이번 회차에 안 나오면 닫는다(판정한 종류만). 숨긴 키는 active 행이 아니라 여기서 닿지 않는다.
  const keepKeys = new Set(kept.map((d) => d.key)); // 숨김을 빼기 **전** 거르기 통과 키
  const closedActive = await expireMissing(db, scored.map((d) => d.key), [...judged], now);
  // 숨긴 카드는 "이번 회차에 없음"만으로 닫지 않는다 — 닫았다가 같은 키가 다시 나오면 upsert가 active로 되살려 "그만 보기"가
  // 풀린다(발견 갈래 상위 N의 경계, 주마다 흔들리는 저자 지표). **저장된 시각 기준으로 만료 문턱을 넘긴 사건**만 닫는다:
  // 그 뒤로는 같은 키가 다시 나와도 신선도 거르기(live)가 먼저 빼므로 되살아날 길이 없다. 감쇠 없는 종류는 숨긴 채 남는다.
  const stale = dismissed.filter((c) =>
    judged.has(c.kind) && !keepKeys.has(c.key) && halfLifeOf(c.kind) !== null && isExpired(c.kind, c.occurredAt, now));
  // 등록된 종류 밖의 활성 카드(은퇴한 종류의 옛 행 — 어느 수집기도 선언하지 않아 expireMissing이 영영 못 닫는다)는 회차마다 닫는다.
  const expired = closedActive + await expireCards(db, stale.map((c) => c.id), now) + await expireUnknownKinds(db, now);
  const purged = await purgeExpired(db, new Date(now.getTime() - EXPIRED_KEEP_DAYS * DAY_MS));
  if (purged > 0) deps.log?.(`스포트라이트 만료 카드 ${purged}장 정리(${EXPIRED_KEEP_DAYS}일 경과)`);
  return { collected: drafts.length, kept: scored.length, inserted, updated, expired, failedCollectors };
}

/**
 * 돌 일이 있나 — 성공 회차가 없다 ∨ 마지막 성공 회차 **시작**에서 24시간이 지났다 ∨ 그 시작 뒤 원천 표 열(아래 일곱 + 2026-10-19
 * 대화 포착 원장 paper_captures 중 논문에 이어진 행 + 2026-10-21 추천 묶음 recommendation_batches 새 행·recommendations 처리 행)에
 * **카드를 바꿀 수 있는** 새 행이 있다(R34·R45 — 각 수집기가 카드로 읽는 행과 그 행을 되돌리는 행):
 *   method_revisions 전부 · entity_revisions 중 definition_change가 읽는 행 = 개념·태스크의 정의 절 update·user_edit
 *   (술어는 library.ts definitionRevisionRows 한 벌 — 사람이 그날 마지막으로 고치면 그날 카드가 빠진다, afterLastHuman) ·
 *   author_identity_revisions correct·revert · institution_alias_revisions 결정이 바뀐 행(승격·재지정 중 before ≠ after,
 *   첫 결정·같은 기관 재선택·건너뜀은 아니다)과 revert · paper_events 중 absorbed_duplicate(홈 흡수 알림 — 카드 아님) 밖 전부 ·
 *   authors 중 author_fetched_at이 그 뒤인 행(authors 수확이 profile_snapshot을 바꿨다 — author_profile이 읽는다. 24시간을
 *   기다리지 않게. 행 단위 판정은 하지 않는다: 수확은 하루 한 회차라 헛도는 회차가 하루 한 번까지다) ·
 *   citations 중 decided_at이 그 뒤인 LLM 판정(CITATION_LLM_DECIDED — citation_verified가 읽는 술어. 사람의 되돌리기는 decided_at을
 *   지워 흔적이 없으므로 24시간 쪽으로 반영된다).
 * no_change·verify·skip이나 정의가 아닌 절·저자/기관/벤치마크의 절 행에 반응하면 enrich·verify가 단위 하나를 끝낼
 * 때마다 시간당 상한까지 헛돌고, 이력 화면이 spotlight 행으로 덮인다.
 * 기준이 끝이 아니라 시작인 이유: 회차가 원천을 읽는 동안 들어온 행(created_at이 시작과 끝 사이)을 끝 기준으로 재면
 * 영영 놓친다. 셈은 표마다 `limit 1` 존재 질의라 싸다 — cheapBacklog 잡이라 데몬이 판정 조립마다(30초 안전망마다)
 * 부르고, 웹 잡 표(/status/jobs, 30초 새로고침)도 행마다 부른다. 그래서 탐침은 **직렬·단락**이다: 동시에 쏘면 연결 일곱을
 * 한꺼번에 잡아 웹 풀(max 8)을 먹는다(jobs/view.ts "병렬로 풀지 않는다"와 같은 규율) — 하나씩 묻고 참이 나오면 멈춘다.
 * 캐시하지 않는다(스펙 §2 "별도 신호 배선 없음").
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
  const probes: (() => Promise<unknown[]>)[] = [
    () => db.select({ id: methodRevisions.id }).from(methodRevisions).where(gt(methodRevisions.createdAt, since)).limit(1),
    () => db.select({ id: entityRevisions.id }).from(entityRevisions)
      .where(and(gt(entityRevisions.createdAt, since), definitionRevisionRows())).limit(1),
    () => db.select({ id: authorIdentityRevisions.id }).from(authorIdentityRevisions)
      .where(and(gt(authorIdentityRevisions.createdAt, since), inArray(authorIdentityRevisions.action, ["correct", "revert"]))).limit(1),
    // 결정이 바뀐 행 = library.ts institution_change가 읽는 술어(R45)와 같은 모양 + 그 행을 되돌리는 revert.
    () => db.select({ id: iar.id }).from(iar).where(and(gt(iar.createdAt, since), or(
      and(inArray(iar.action, ["promote", "reassign"]), isNotNull(iar.beforeId), isNotNull(iar.afterId), ne(iar.beforeId, iar.afterId)),
      eq(iar.action, "revert"),
    ))).limit(1),
    () => db.select({ id: paperEvents.id }).from(paperEvents)
      .where(and(gt(paperEvents.createdAt, since), notInArray(paperEvents.kind, ["absorbed_duplicate"]))).limit(1),
    () => db.select({ id: authors.id }).from(authors).where(gt(authors.authorFetchedAt, since)).limit(1),
    // LLM 인용 판정(citation_verified가 읽는 술어 한 벌 — CITATION_LLM_DECIDED). 되돌리기는 decided_at을 지워 흔적이 없다 — 24시간 쪽.
    () => db.select({ id: citations.citedId }).from(citations)
      .where(and(gt(citations.decidedAt, since), CITATION_LLM_DECIDED)).limit(1),
    // 대화 포착(captured_from_chat — 2026-10-19) 중 논문에 이어진 새 행. unresolved(paper_id null)는 카드가 아니다(인박스 몫) ·
    // 되돌리기는 카드를 그 자리에서 닫는다(src/capture/actions.ts) · 인박스 재시도가 이은 행은 captured_at이 옛 시각이라 24시간 쪽.
    () => db.select({ id: paperCaptures.id }).from(paperCaptures)
      .where(and(gt(paperCaptures.capturedAt, since), isNotNull(paperCaptures.paperId))).limit(1),
    // 이번 주 추천(weekly_pick — 2026-10-21 추천 2묶음 C): 새 묶음(카드가 생긴다) · 편 처리(남은 편 수가 바뀌고, 다 처리하면 카드가 닫힌다).
    () => db.select({ id: recommendationBatches.id }).from(recommendationBatches).where(gt(recommendationBatches.createdAt, since)).limit(1),
    () => db.select({ id: recommendations.id }).from(recommendations).where(gt(recommendations.actedAt, since)).limit(1),
  ];
  for (const probe of probes) if ((await probe()).length > 0) return true;
  return false;
}

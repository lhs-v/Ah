/**
 * 홈 데이터 로더(G-2c → G-3 G 슬림화 → 3라운드 큐 행 메타 강화 → 인박스 여정 §6.3 → 2026-10-02 홈 재설계) —
 *   홈 서버 페이지(page.tsx) 단독 소비. 정리 블록 재료(여정 큐 + 첫 논문 카드) + 읽기 큐(queue) + 다음 읽기 후보 +
 *   상태 한 줄 수치(total·weekNew) + 이어읽기 재료(titles·recentFallback).
 *   2026-10-02(스펙 §1 중복 읽기 정리): 페이지가 논문 전량을 따로 한 번 더 읽던 것을 여기 한 번으로 합쳤다 — 상태 줄 수치와
 *   이어읽기 제목 맵은 큐 정렬과 같은 행에서 나온다. 회고 인용 1건(구 회고 블록 재료·일자 시드)은 블록과 함께 내렸다
 *   (SP12 — "내 기록" 카드 종류가 흡수).
 *   (구 pendingEntry(도착 라운지)·inbox.classify 집계는 여정 큐가 흡수했다 — D8: New 절 폐지.
 *    구 pendingEntryList가 살던 src/onboarding/readiness.ts는 소비 0으로 09-25 감사 B1에서 제거.)
 *   이어읽기 선택(localStorage 클라)·배경 별밭(/api/sky)은 별도 소스라 여기 없음.
 */
import { and, desc, eq, count, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, highlights, paperAuthors, authors, venues } from "@/db/schema";
import { venueLabel } from "@/app/display-helpers";
import { orderQueue, type QueueStateValue } from "@/insights/reading-queue";
import { loadNextReadCandidates, type NextReadItem } from "@/insights/next-read";
import { loadJourneyQueue, type JourneyQueue } from "@/journey/queue";
import { loadJourneyCardData, type JourneyCardData } from "@/journey/card-data";
import { loadLatestBatch } from "@/recommend/store";

// 읽기 큐(G-2c §4) 행 — Pinned·Later. 진행률은 클라(reading-store)가 결합.
//   G-3 3라운드(홈 큐 체감 개선): 서재 행과 같은 데이터 소스의 메타를 동봉 —
//   1저자·인원수·연도·정본 출처 라벨·하이라이트 수. 조인은 큐 논문만(inArray 투영, 전량 로드 금지).
export type HomeQueueItem = {
  id: string;
  title: string;
  first: string | null;
  authorCount: number;
  year: string | null; // publicationDate YYYY-MM(서재 행과 동형)
  venue: string | null; // venueLabel(정본 약칭+연도+note, 폴백 원문)
  highlights: number;
};
export type HomePayload = {
  // 정리 칩(TriageChip, 인박스 여정 §6.3): 여정 큐 전체(흡수 알림·남은 수 포함) + 첫 논문의 카드 데이터 1장.
  //   구 pendingEntry(도착 라운지)·inbox.classify(하단 신호)를 함께 대체한다 — 도착도 분류도
  //   "아직 안 끝난 논문"의 한 단계라 큐 하나로 말한다(D1·D8).
  journey: JourneyQueue;
  journeyFirstCard: JourneyCardData | null;
  // 다음 읽기(E-4 §5) 서버 후보 상위 5 — 클라(Next Read 블록)가 reading-store로 미착수 1편을 고른다.
  nextRead: NextReadItem[];
  // 읽기 큐(G-2c §4): 사람이 고른 Pinned·Later(papers.queueState) — orderQueue 결정적 정렬.
  queue: { pinned: HomeQueueItem[]; later: HomeQueueItem[] };
  /** 상태 한 줄 "논문 N편 · 이번 주 +M" — 전 논문 수와 최근 7일 추가 수. */
  total: number;
  weekNew: number;
  /** 이어읽기용 전 논문 제목 맵(클라가 localStorage paperId를 해석) + 최근 추가 1편 폴백. */
  titles: Record<string, string>;
  recentFallback: { id: string; title: string } | null;
};

/**
 * 홈 읽기 블록 아래 절 "밖에서 이번 주"(2026-10-21 추천 스펙 §4) — 최신 추천 묶음의 **미처리 행**(position 순, 최대 HOME_PICKS_MAX).
 * 묶음이 없으면 null(절을 통째로 생략 — 블록 전체가 아니라 절만). remaining = 그 묶음의 미처리 수 전부(5편 밖으로 넘칠 일은 없지만 사실대로).
 * 페이지(page.tsx)가 emptyOnFail로 감싼다 — 0069 적용 전이면 표가 없어 던지고, 절만 비어야 한다.
 */
export const HOME_PICKS_MAX = 5;
export type HomePicks = {
  batchCreatedAt: string;
  remaining: number;
  rows: { id: string; s2Id: string; arxivId: string | null; openAccessPdfUrl: string | null; title: string; year: number | null; reason: string }[];
};
export async function loadHomePicks(db: Db): Promise<HomePicks | null> {
  const latest = await loadLatestBatch(db);
  if (!latest) return null;
  const open = latest.rows.filter((r) => r.action == null);
  return {
    batchCreatedAt: latest.batch.createdAt.toISOString(),
    remaining: open.length,
    rows: open.slice(0, HOME_PICKS_MAX).map((r) => ({
      id: r.id, s2Id: r.s2Id, arxivId: r.arxivId, openAccessPdfUrl: r.openAccessPdfUrl, title: r.title, year: r.year, reason: r.reason,
    })),
  };
}

const UNTITLED = "(제목 인식 중)";
const WEEK_MS = 7 * 86_400_000;

export async function loadHomeData(db: Db, now: Date = new Date()): Promise<HomePayload> {
  // 논문 전량 한 번(createdAt 내림 = 최근 추가) — 큐 정렬·제목 맵·상태 줄 수치가 모두 이 행에서 나온다.
  const paperRows = await db
    .select({ id: papers.id, title: papers.title, createdAt: papers.createdAt, queueState: papers.queueState })
    .from(papers)
    .orderBy(desc(papers.createdAt));
  const titles: Record<string, string> = {};
  for (const p of paperRows) titles[p.id] = p.title ?? UNTITLED;
  const recentFallback = paperRows[0] ? { id: paperRows[0].id, title: titles[paperRows[0].id] } : null;
  const weekNew = paperRows.filter((p) => now.getTime() - p.createdAt.getTime() <= WEEK_MS).length;

  // 읽기 큐(G-2c §4): queueState 있는 행만 orderQueue로 결정적 정렬.
  const queued = orderQueue(
    paperRows.map((p) => ({
      id: p.id,
      queueState: (p.queueState ?? null) as QueueStateValue,
      createdAtMs: p.createdAt.getTime(),
    })),
  );

  // 큐 행 메타(G-3 3라운드): 서재 행과 같은 소스(1저자·인원수·연도·정본 출처·하이라이트 수)를 큐 논문만 조인.
  //   전량 로드 금지 — inArray 컬럼 투영(큐는 통상 소수). venues 정본 테이블은 소규모 전량(서재와 동형).
  //   하이라이트도 큐 논문만 센다(회고 인용이 내려가 하이라이트의 쓰임은 이 건수뿐이다) — 큐가 비면 읽지 않는다.
  const queuedIds = [...queued.pinned, ...queued.later].map((r) => r.id);
  const metaOf = new Map<string, Omit<HomeQueueItem, "id" | "title">>();
  if (queuedIds.length > 0) {
    const [metaRows, firstRows, countRows, venueRows, hlRows] = await Promise.all([
      db
        .select({
          id: papers.id,
          publicationDate: papers.publicationDate,
          venueId: papers.venueId,
          venueYear: papers.venueYear,
          venueNote: papers.venueNote,
          venue: papers.venue,
        })
        .from(papers)
        .where(inArray(papers.id, queuedIds)),
      db
        .select({ paperId: paperAuthors.paperId, name: authors.name })
        .from(paperAuthors)
        .innerJoin(authors, eq(paperAuthors.authorId, authors.id))
        .where(and(eq(paperAuthors.position, 0), inArray(paperAuthors.paperId, queuedIds))),
      db
        .select({ paperId: paperAuthors.paperId, n: count() })
        .from(paperAuthors)
        .where(inArray(paperAuthors.paperId, queuedIds))
        .groupBy(paperAuthors.paperId),
      db.select({ id: venues.id, shortName: venues.shortName }).from(venues),
      db
        .select({ paperId: highlights.paperId, n: count() })
        .from(highlights)
        .where(inArray(highlights.paperId, queuedIds))
        .groupBy(highlights.paperId),
    ]);
    const hlCountOf = new Map(hlRows.map((r) => [r.paperId, Number(r.n)]));
    const firstOf = new Map(firstRows.map((r) => [r.paperId, r.name]));
    const authorCountOf = new Map(countRows.map((r) => [r.paperId, Number(r.n)]));
    const venueShortOf = new Map(venueRows.map((v) => [v.id, v.shortName]));
    for (const m of metaRows) {
      metaOf.set(m.id, {
        first: firstOf.get(m.id) ?? null,
        authorCount: authorCountOf.get(m.id) ?? 0,
        year: m.publicationDate?.slice(0, 7) ?? null,
        venue: venueLabel({
          shortName: m.venueId ? venueShortOf.get(m.venueId) ?? null : null,
          venueYear: m.venueYear,
          venueNote: m.venueNote,
          fallbackVenue: m.venue,
        }),
        highlights: hlCountOf.get(m.id) ?? 0,
      });
    }
  }
  const toQueueItem = (r: { id: string }): HomeQueueItem => ({
    id: r.id,
    title: titles[r.id],
    ...(metaOf.get(r.id) ?? { first: null, authorCount: 0, year: null, venue: null, highlights: 0 }),
  });
  const queue = { pinned: queued.pinned.map(toQueueItem), later: queued.later.map(toQueueItem) };

  // 다음 읽기 후보(무저장 — 요청 시 계산). 클라 필터로 일부가 빠지므로 5편 여유.
  const nextRead = await loadNextReadCandidates(db, 5);

  // 여정 큐(§6.1 로더 재사용 — 규칙 이중 기술 금지). 요청 단위 cache()라 loadInboxCounts와 한 번을 나눠 쓴다.
  //   첫 논문만 카드 데이터를 마저 읽는다: 홈은 한 장만 펼치므로 N편 전부의 카드를 조립할 이유가 없다(나머지는 /inbox가 연다).
  const journey = await loadJourneyQueue(db);
  const firstPaperId = journey.items[0]?.paperId ?? null;
  const journeyFirstCard = firstPaperId ? await loadJourneyCardData(db, firstPaperId) : null;

  return {
    nextRead,
    journey,
    journeyFirstCard,
    queue,
    total: paperRows.length,
    weekNew,
    titles,
    recentFallback,
  };
}

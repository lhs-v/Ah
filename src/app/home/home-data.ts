/**
 * 장면형 홈 데이터 로더(G-2c → G-3 G 슬림화 → 3라운드 큐 행 메타 강화 → 인박스 여정 §6.3) —
 *   홈 서버 페이지(page.tsx) 단독 소비. 정리 블록 재료(여정 큐 + 첫 논문 카드) + 읽기 큐(queue) +
 *   우측 블록 재료(회고 인용 1건·다음 읽기 후보).
 *   (구 pendingEntry(도착 라운지)·inbox.classify 집계는 여정 큐가 흡수했다 — D8: New 절 폐지.
 *    구 pendingEntryList가 살던 src/onboarding/readiness.ts는 소비 0으로 09-25 감사 B1에서 제거.)
 *   이어읽기(localStorage 클라)·배경 별밭(/api/sky)은 별도 소스라 여기 없음.
 */
import { cmpStr } from "@/lib/cmp";
import { and, desc, eq, count, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, highlights, paperAuthors, authors, venues } from "@/db/schema";
import { venueLabel } from "@/app/display-helpers";
import { orderQueue, type QueueStateValue } from "@/insights/reading-queue";
import { loadNextReadCandidates, type NextReadItem } from "@/insights/next-read";
import { loadJourneyQueue, type JourneyQueue } from "@/journey/queue";
import { loadJourneyCardData, type JourneyCardData } from "@/journey/card-data";
import { dayKey } from "./arrival-grid";

export type HomeHighlight = {
  highlightId: string;
  paperId: string;
  paperTitle: string;
  selectedText: string;
  color: string;
  page: number;
};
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
  highlights: HomeHighlight[];
  // 오늘의 관측 ①정리(§6.3): 여정 큐 전체(흡수 알림·남은 수 포함) + 첫 논문의 카드 데이터 1장.
  //   구 pendingEntry(도착 라운지)·inbox.classify(하단 신호)를 함께 대체한다 — 도착도 분류도
  //   "아직 안 끝난 논문"의 한 단계라 큐 하나로 말한다(D1·D8).
  journey: JourneyQueue;
  journeyFirstCard: JourneyCardData | null;
  // 다음 읽기(E-4 §5) 서버 후보 상위 5 — 클라(Next Read 블록)가 reading-store로 미착수 1편을 고른다.
  nextRead: NextReadItem[];
  // 읽기 큐(G-2c §4): 사람이 고른 Pinned·Later(papers.queueState) — orderQueue 결정적 정렬.
  queue: { pinned: HomeQueueItem[]; later: HomeQueueItem[] };
};

/** 오늘(로컬) 날짜 YYYY-MM-DD. 같은 날 = 같은 시드(회고 순환 결정성).
 *  규칙 자체는 arrival-grid의 dayKey 한 벌이다(배너 격자가 같은 달력 날짜를 써야 하루씩 밀리지 않는다). */
export function todaySeed(now: Date = new Date()): string {
  return dayKey(now);
}

/** FNV-1a 32bit — jitterPhase와 동형(결정적 시드). */
export function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export async function loadHomeData(db: Db): Promise<HomePayload> {
  // 논문 제목 맵(전 논문 — 회고·큐 공용). createdAt 내림 = 최근 추가.
  const paperRows = await db
    .select({ id: papers.id, title: papers.title, createdAt: papers.createdAt, queueState: papers.queueState })
    .from(papers)
    .orderBy(desc(papers.createdAt));
  const titleOf = new Map(paperRows.map((p) => [p.id, p.title ?? "(제목 인식 중)"]));

  // 읽기 큐(G-2c §4): queueState 있는 행만 orderQueue로 결정적 정렬.
  const queued = orderQueue(
    paperRows.map((p) => ({
      id: p.id,
      queueState: (p.queueState ?? null) as QueueStateValue,
      createdAtMs: p.createdAt.getTime(),
    })),
  );

  // 회고 재료(구 RevisitCard → G-3 인용 블록): 전 하이라이트 로드 — 큐 행 하이라이트 수 집계에도 재사용.
  const hlRows = await db
    .select({
      id: highlights.id,
      paperId: highlights.paperId,
      selectedText: highlights.selectedText,
      color: highlights.color,
      page: highlights.page,
    })
    .from(highlights);
  const hlCountOf = new Map<string, number>();
  for (const h of hlRows) hlCountOf.set(h.paperId, (hlCountOf.get(h.paperId) ?? 0) + 1);

  // 큐 행 메타(G-3 3라운드): 서재 행과 같은 소스(1저자·인원수·연도·정본 출처)를 큐 논문만 조인.
  //   전량 로드 금지 — inArray 컬럼 투영(큐는 통상 소수). venues 정본 테이블은 소규모 전량(서재와 동형).
  const queuedIds = [...queued.pinned, ...queued.later].map((r) => r.id);
  const metaOf = new Map<string, Omit<HomeQueueItem, "id" | "title">>();
  if (queuedIds.length > 0) {
    const [metaRows, firstRows, countRows, venueRows] = await Promise.all([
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
    ]);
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
    title: titleOf.get(r.id)!,
    ...(metaOf.get(r.id) ?? { first: null, authorCount: 0, year: null, venue: null, highlights: 0 }),
  });
  const queue = { pinned: queued.pinned.map(toQueueItem), later: queued.later.map(toQueueItem) };

  // 회고 1건: id 오름순 고정 순열 → 오늘 시드 오프셋(같은 날 같은 1건).
  hlRows.sort((a, b) => cmpStr(a.id, b.id));
  const revisit: HomeHighlight[] = [];
  if (hlRows.length > 0) {
    const offset = hashSeed(todaySeed()) % hlRows.length;
    const take = Math.min(1, hlRows.length);
    for (let i = 0; i < take; i++) {
      const h = hlRows[(offset + i) % hlRows.length];
      revisit.push({
        highlightId: h.id,
        paperId: h.paperId,
        paperTitle: titleOf.get(h.paperId) ?? "(제목 인식 중)",
        selectedText: h.selectedText,
        color: h.color ?? "yellow",
        page: h.page,
      });
    }
  }

  // 다음 읽기 후보(무저장 — 요청 시 계산). 클라 필터로 일부가 빠지므로 5편 여유.
  const nextRead = await loadNextReadCandidates(db, 5);

  // 여정 큐(§6.1 로더 재사용 — 규칙 이중 기술 금지). 첫 논문만 카드 데이터를 마저 읽는다:
  //   홈은 한 장만 펼치므로 N편 전부의 카드를 조립할 이유가 없다(나머지는 /inbox가 연다).
  const journey = await loadJourneyQueue(db);
  const firstPaperId = journey.items[0]?.paperId ?? null;
  const journeyFirstCard = firstPaperId ? await loadJourneyCardData(db, firstPaperId) : null;

  return {
    highlights: revisit,
    nextRead,
    journey,
    journeyFirstCard,
    queue,
  };
}

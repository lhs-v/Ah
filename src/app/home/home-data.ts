/**
 * 장면형 홈 데이터 로더(G-2c → G-3 G 슬림화 → 3라운드 큐 행 메타 강화) — 홈 서버 페이지(page.tsx) 단독 소비.
 *   읽기 큐(queue·pendingEntry) + 우측 블록 재료(회고 인용 1건·다음 읽기 후보) + 하단 신호(분류 제안 수).
 *   이어읽기(localStorage 클라)·배경 별밭(/api/sky)은 별도 소스라 여기 없음.
 *   (구 AreaGrid·수집 후보 Top3·최근 추가·출처 이동 데이터는 G-3 홈 재구성으로 소비처가
 *    사라져 로더에서도 삭제 — 정면은 Explore·Status가 담당, 죽은 코드 금지.)
 */
import { and, desc, eq, count, inArray, notInArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, highlights, classifyInbox, paperAuthors, authors, venues } from "@/db/schema";
import { venueLabel } from "@/app/display-helpers";
import { orderQueue, type QueueStateValue } from "@/insights/reading-queue";
import { loadNextReadCandidates, type NextReadItem } from "@/insights/next-read";
import { pendingEntryList, type PendingEntryItem } from "@/onboarding/readiness";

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
  // 하단 신호 줄 "분류 제안 N건"(→ /inbox). 인용 확인 등 총량은 nav 뱃지(W2-2)가 담당.
  inbox: { classify: number };
  // 다음 읽기(E-4 §5) 서버 후보 상위 5 — 클라(Next Read 블록)가 reading-store로 미착수 1편을 고른다.
  nextRead: NextReadItem[];
  // 도착 라운지(F-1 §6.6): pending_entry 논문 전부 + 각 준비 체크리스트.
  //   G-2c: 읽기 큐의 New 단이 이 데이터를 흡수. 3라운드: 0건이어도 단은 상시 렌더(빈 문구).
  pendingEntry: PendingEntryItem[];
  // 읽기 큐(G-2c §4): 사람이 고른 Pinned·Later(papers.queueState) — orderQueue 결정적 정렬.
  queue: { pinned: HomeQueueItem[]; later: HomeQueueItem[] };
};

/** 오늘(로컬) 날짜 YYYY-MM-DD. 같은 날 = 같은 시드(회고 순환 결정성). */
export function todaySeed(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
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
  hlRows.sort((a, b) => a.id.localeCompare(b.id));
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

  // 하드닝 H: note_task_link·note_concept_link는 /inbox에서 승인·거절 가능(H-2a) — nav 뱃지
  // (ops/status-data.loadOpsQueueCounts) SSOT와 동일 정책으로 셈. note_area_suggest만 §5e에
  // 따라 개별 승인 대상이 아니라 제외(가시화 안 되는 것을 세면 총량을 속인다 — W2-2).
  const classifyPending = await db
    .select({ n: count() })
    .from(classifyInbox)
    .where(and(eq(classifyInbox.status, "pending"), notInArray(classifyInbox.kind, ["note_area_suggest"])));

  // 다음 읽기 후보(무저장 — 요청 시 계산). 클라 필터로 일부가 빠지므로 5편 여유.
  const nextRead = await loadNextReadCandidates(db, 5);

  // 도착 라운지(F-1 §6.6): pending_entry 논문 + readiness. 보통 0~소수(신규 수집분).
  const pendingEntry = await pendingEntryList(db);

  return {
    highlights: revisit,
    inbox: { classify: Number(classifyPending[0]?.n ?? 0) },
    nextRead,
    pendingEntry,
    queue,
  };
}

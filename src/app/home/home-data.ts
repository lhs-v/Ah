/**
 * 관제탑 홈 위젯 데이터 로더 — /api/home 라우트와 홈 서버 페이지가 공유(단일 원천, 1방).
 *   회고(날짜 시드 하이라이트 1)·AreaGrid(Area 편수+paperIds)·SecondaryRow(gaps·최근·인박스)·읽기 큐.
 *   읽기 큐 이어읽기(localStorage 클라)·오늘의 하늘(/api/sky)은 별도 소스라 여기 없음.
 */
import { desc, eq, count } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  papers,
  highlights,
  paperTasks,
  taskAreaMap,
  myAreas,
  classifyInbox,
  citations,
} from "@/db/schema";
import { citationGaps } from "@/citations/gaps";
import { orderQueue, type QueueStateValue } from "@/insights/reading-queue";
import { loadNextReadCandidates, type NextReadItem } from "@/insights/next-read";
import { pendingEntryList, type PendingEntryItem } from "@/onboarding/readiness";

export type HomeArea = { slug: string; name: string; hue: string; papers: number; paperIds: string[] };
export type HomeHighlight = {
  highlightId: string;
  paperId: string;
  paperTitle: string;
  selectedText: string;
  color: string;
  page: number;
};
export type HomeRecent = { id: string; title: string };
// 읽기 큐(G-2c §4) 행 — 주력(pinned)·나중에(later). 진행률은 클라(reading-store)가 결합.
export type HomeQueueItem = { id: string; title: string };
export type HomeGap = { title: string | null; arxivId: string | null; citers: number };
export type HomePayload = {
  highlights: HomeHighlight[];
  areas: HomeArea[];
  gaps: HomeGap[];
  recent: HomeRecent[];
  inbox: { classify: number; citations: number };
  // 다음 읽기(E-4 §5) 서버 후보 상위 5 — 클라가 reading-store로 완독·진행 중을 걸러 1~2편 표시.
  nextRead: NextReadItem[];
  // 도착 라운지(F-1 §6.6): pending_entry 논문 전부 + 각 준비 체크리스트. 0이면 카드 미렌더.
  //   G-2c: 읽기 큐의 "새로 도착" 단이 이 데이터를 흡수(별도 카드 아님).
  pendingEntry: PendingEntryItem[];
  // 읽기 큐(G-2c §4): 사람이 고른 주력·나중에(papers.queueState) — orderQueue 결정적 정렬.
  queue: { pinned: HomeQueueItem[]; later: HomeQueueItem[] };
};

/** 오늘(로컬) 날짜 YYYY-MM-DD. 같은 날 = 같은 시드(RevisitCard 순환 결정성). */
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
  // 논문 제목 맵(전 논문 — 하이라이트·최근 공용). createdAt 내림 = 최근 추가.
  const paperRows = await db
    .select({ id: papers.id, title: papers.title, createdAt: papers.createdAt, queueState: papers.queueState })
    .from(papers)
    .orderBy(desc(papers.createdAt));
  const titleOf = new Map(paperRows.map((p) => [p.id, p.title ?? "(제목 인식 중)"]));

  // 읽기 큐(G-2c §4): queueState 있는 행만 orderQueue로 결정적 정렬(제목만 클라 전달).
  const queued = orderQueue(
    paperRows.map((p) => ({
      id: p.id,
      queueState: (p.queueState ?? null) as QueueStateValue,
      createdAtMs: p.createdAt.getTime(),
    })),
  );
  const toQueueItem = (r: { id: string }): HomeQueueItem => ({ id: r.id, title: titleOf.get(r.id)! });
  const queue = { pinned: queued.pinned.map(toQueueItem), later: queued.later.map(toQueueItem) };

  // 회고(구 RevisitCard → 2차 행, G-2c): id 오름순 고정 순열 → 오늘 시드 오프셋 1건(같은 날 같은 1건).
  const hlRows = await db
    .select({
      id: highlights.id,
      paperId: highlights.paperId,
      selectedText: highlights.selectedText,
      color: highlights.color,
      page: highlights.page,
    })
    .from(highlights);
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

  // AreaGrid: 내 Area별 primary 논문 편수+paperIds(미읽음은 클라가 localStorage로 계산).
  const areaJoinRows = await db
    .select({ paperId: paperTasks.paperId, areaId: taskAreaMap.myAreaId })
    .from(paperTasks)
    .innerJoin(taskAreaMap, eq(taskAreaMap.taskId, paperTasks.taskId))
    .where(eq(paperTasks.isPrimary, true));
  const paperIdsByArea = new Map<string, string[]>();
  for (const r of areaJoinRows) {
    const arr = paperIdsByArea.get(r.areaId) ?? [];
    arr.push(r.paperId);
    paperIdsByArea.set(r.areaId, arr);
  }
  const activeAreas = await db.select().from(myAreas).orderBy(myAreas.position);
  const areas: HomeArea[] = activeAreas
    .map((a) => {
      const ids = paperIdsByArea.get(a.id) ?? [];
      return { slug: a.slug, name: a.name, hue: a.hue, papers: ids.length, paperIds: ids };
    })
    .filter((a) => a.papers > 0);

  // SecondaryRow: 수집 후보 Top3(gaps)·최근 추가 3·인박스 잔량.
  const gapRows = await citationGaps(db, 3);
  const gaps: HomeGap[] = gapRows.map((g) => ({
    title: g.citedTitle,
    arxivId: g.citedArxivId,
    citers: g.citers,
  }));
  const recent: HomeRecent[] = paperRows.slice(0, 3).map((p) => ({ id: p.id, title: titleOf.get(p.id)! }));

  const classifyPending = await db
    .select({ n: count() })
    .from(classifyInbox)
    .where(eq(classifyInbox.status, "pending"));
  const citationsPending = await db
    .select({ n: count() })
    .from(citations)
    .where(eq(citations.status, "pending"));

  // 다음 읽기 후보(무저장 — 요청 시 계산). 클라 필터로 일부가 빠지므로 5편 여유.
  const nextRead = await loadNextReadCandidates(db, 5);

  // 도착 라운지(F-1 §6.6): pending_entry 논문 + readiness. 보통 0~소수(신규 수집분).
  const pendingEntry = await pendingEntryList(db);

  return {
    highlights: revisit,
    areas,
    gaps,
    recent,
    inbox: {
      classify: Number(classifyPending[0]?.n ?? 0),
      citations: Number(citationsPending[0]?.n ?? 0),
    },
    nextRead,
    pendingEntry,
    queue,
  };
}

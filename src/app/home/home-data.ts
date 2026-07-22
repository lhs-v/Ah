/**
 * 장면형 홈 데이터 로더(G-2c → G-3 G 슬림화) — 홈 서버 페이지(page.tsx) 단독 소비.
 *   읽기 큐(queue·pendingEntry) + 관측 일지 재료(회고 1건·다음 읽기 후보·분류 제안 수).
 *   이어읽기(localStorage 클라)·배경 별밭(/api/sky)은 별도 소스라 여기 없음.
 *   (구 AreaGrid·수집 후보 Top3·최근 추가·출처 이동 데이터는 G-3 홈 재구성으로 소비처가
 *    사라져 로더에서도 삭제 — 정면은 Explore·Status가 담당, 죽은 코드 금지.)
 */
import { desc, eq, count } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, highlights, classifyInbox } from "@/db/schema";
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
export type HomeQueueItem = { id: string; title: string };
export type HomePayload = {
  highlights: HomeHighlight[];
  // 관측 일지 "분류 제안 N건" 행(→ /inbox). 인용 확인 등 총량은 nav 뱃지(W2-2)가 담당.
  inbox: { classify: number };
  // 다음 읽기(E-4 §5) 서버 후보 상위 5 — 클라(관측 일지)가 reading-store로 미착수 1편을 고른다.
  nextRead: NextReadItem[];
  // 도착 라운지(F-1 §6.6): pending_entry 논문 전부 + 각 준비 체크리스트. 0이면 단 미렌더.
  //   G-2c: 읽기 큐의 New 단이 이 데이터를 흡수(별도 카드 아님).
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

  // 회고(구 RevisitCard → G-3 관측 일지 행): id 오름순 고정 순열 → 오늘 시드 오프셋 1건(같은 날 같은 1건).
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

  const classifyPending = await db
    .select({ n: count() })
    .from(classifyInbox)
    .where(eq(classifyInbox.status, "pending"));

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

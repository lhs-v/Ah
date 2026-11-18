/**
 * 하늘의 앵커 순서 저장(표 anchor_sky_order — 마이그레이션 0077) — 서버 전용. 판단은 src/graph/anchor-order.ts(decideSkyOrder · 순수)가 하고,
 * 여기는 읽기와 쓰기만 한다. 쓰는 곳은 이 파일 하나다.
 *
 * 언제 쓰나: 지도(/graph)를 읽을 때 앵커 집합이 저장 행의 집합과 다르면 그 자리에서 새 순서를 정해 한 번 쓴다(올림·내림·합침이 어느 길로
 * 일어나도 — API·큐레이터 회차·손 — 다음 지도 읽기가 따라잡는다). 인용이 늘어난 것으로는 쓰지 않는다(하늘이 저절로 돌지 않게).
 * 쓰기는 베스트 에포트다: 표가 아직 없거나(0077 적용 전) 읽기 전용 연결이면 계산한 순서를 그대로 쓰고 저장은 건너뛴다 — 화면은 깨지지 않고,
 * 다음 읽기가 같은 순서를 다시 낸다(같은 데이터 → 같은 순서).
 * 앵커 관리 페이지(/anchors)도 같은 판단을 거친다(skyOrderMaterialFor — 지도와 같은 사실을 가볍게 모은다). 거기서 앵커를 바꾸면 다시 읽을 때 새 순서가 선다.
 */
import { and, eq, inArray } from "drizzle-orm";
import { anchorSkyOrder, citations, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { CONFIRMED_CITATION_STATUSES } from "@/citations/tier";
import { listAnchorSlots } from "./store";
import type { AnchorsView } from "./load";
import {
  anchorSetKey, citationAnchorOrder, decideSkyOrder,
  type OrderAnchor, type OrderLink, type OrderPaper, type SkyOrderRow,
} from "@/graph/anchor-order";

/** 행 하나의 키. */
export const SKY_SLOT = "sky";

/** 화면에 싣는 하늘 순서 — ids = 앵커 id(하늘 시계 방향 · 잔여 제외), change = 바로 앞 순서에서 바뀐 사실(at은 ISO 문자열 — 클라 경계를 넘는다). */
export type SkyOrderView = { ids: string[]; change: { at: string; before: OrderAnchor[]; after: OrderAnchor[] } | null };

let warned = false;
function warnOnce(what: string, e: unknown): void {
  if (warned) return;
  warned = true;
  console.warn(`[sky-order] ${what} — 계산한 순서를 그대로 씁니다:`, e instanceof Error ? e.message : e);
}

async function readRow(db: Db): Promise<SkyOrderRow | null> {
  try {
    const [r] = await db.select().from(anchorSkyOrder).where(eq(anchorSkyOrder.slot, SKY_SLOT));
    return r ? { anchorIds: r.anchorIds, names: r.names, anchorSet: r.anchorSet, previous: r.previous ?? null, computedAt: r.computedAt } : null;
  } catch (e) {
    warnOnce("저장된 하늘 순서를 읽지 못함(표 없음?)", e);
    return null;
  }
}

async function writeRow(db: Db, row: SkyOrderRow): Promise<void> {
  try {
    const values = { anchorIds: row.anchorIds, names: row.names, anchorSet: row.anchorSet, previous: row.previous, computedAt: row.computedAt };
    await db.insert(anchorSkyOrder).values({ slot: SKY_SLOT, ...values })
      .onConflictDoUpdate({ target: anchorSkyOrder.slot, set: values });
  } catch (e) {
    warnOnce("하늘 순서를 저장하지 못함(읽기 전용·표 없음?)", e);
  }
}

const viewOf = (ids: string[], change: { at: Date; before: OrderAnchor[]; after: OrderAnchor[] } | null): SkyOrderView => ({
  ids, change: change ? { at: change.at.toISOString(), before: change.before, after: change.after } : null,
});

/**
 * 지도용 — 앵커 집합이 바뀌었으면 새로 정해 저장하고, 아니면 저장 순서를 그대로 낸다.
 * material = 지도 그래프의 재료(앵커 목록 · 지도에 뜬 논문의 앵커 · 하중 인용). anchors가 비면 빈 순서.
 */
export async function loadSkyOrder(
  db: Db, material: { anchors: readonly OrderAnchor[]; papers: readonly OrderPaper[]; links: readonly OrderLink[] }, now = new Date(),
): Promise<SkyOrderView> {
  const slots = await listAnchorSlots(db);
  const decision = decideSkyOrder(
    await readRow(db), anchorSetKey(slots), material.anchors,
    () => citationAnchorOrder(material.anchors, material.papers, material.links), now,
  );
  if (decision.write) await writeRow(db, decision.write);
  return viewOf(decision.ids, decision.change);
}

/**
 * 지도 그래프가 없는 자리(앵커 관리 페이지 · GET /api/anchors?detail=1)의 재료 — 지도와 같은 사실에서 가볍게 모은다: 지도에 뜬 논문(map_status active)의
 * 1순위 앵커(같은 요청의 view) · 확인된 인용(citations — loadGraph2 cites 링크와 같은 조건) 중 하중(load). 그래서 지도와 같은 순서가 나온다.
 */
export async function skyOrderMaterialFor(
  db: Db, view: Pick<AnchorsView, "anchors" | "byPaper">,
): Promise<{ anchors: OrderAnchor[]; papers: OrderPaper[]; links: OrderLink[] }> {
  const [paperRows, citeRows] = await Promise.all([
    db.select({ id: papers.id }).from(papers).where(eq(papers.mapStatus, "active")),
    db.select({ citingId: citations.citingId, citedId: citations.citedId })
      .from(citations).where(and(eq(citations.tier, "load"), inArray(citations.status, CONFIRMED_CITATION_STATUSES))),
  ]);
  return {
    anchors: view.anchors.map((a) => ({ id: a.id, name: a.name })),
    papers: paperRows.map((p) => ({ id: p.id, anchorId: view.byPaper.get(p.id)?.anchorId ?? null })),
    links: citeRows.map((c) => ({ source: c.citingId, target: c.citedId, type: "cites", tier: "load" })),
  };
}

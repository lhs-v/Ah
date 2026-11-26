/**
 * 사람 보기(기관·저자 리뉴얼 시안, 엔티티 지도 스펙 §9 · 2026-11-15) — 순수 계산(DB·react 무의존).
 *
 * 사용자 11-15 "기존 구조는 아니다 — 무엇을 직관적으로 보여 주려는지 모르겠다": 옛 지도는 노드 크기·색 고리·두 배치·인용 흐름·
 * 이동·공저·껍질·슬라이더 여덟 신호를 한 그림에 겹쳤다. 새 보기는 질문 둘에만 답한다.
 *   ① 내 앵커마다 어느 기관·누가 이끄나 — 앵커별 순위(이 모듈 peopleByAnchor).
 *   ③ 그 기관·사람이 내 하늘 어디에 빛을 남겼나 — 고르면 그 논문 별이 메인 하늘에서 별자리로 이어진다(entityStars).
 * ② 요즘 떠오르나는 순위 줄의 표시(risingOf), ④ 협업·이동은 카드 목록으로 내린다.
 * 줄의 숫자 범위(2026-11-26 사용자 "1편이라고 하고 올해 2편" — 편수는 앵커, 올해는 전체, 서재 인용은 옛 지도 선 합계로 셋이 갈렸다):
 *   그 앵커 = 편수(inAnchor) · 올해·떠오름 / 그 엔티티 전체 = papers · 서재 인용(citedBy — 카드와 같은 수). 카드는 전부 전체 기준.
 */
import type { EntityMap, EntityNode } from "@/entity-map/types";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { cmpStr } from "@/lib/cmp";
import { bySkyOrder } from "./anchor-order";

/** 앵커 한 줄에 세우는 수 — 넘는 수는 숨기지 않고 "그 외 n"으로 센다. */
export const PEOPLE_TOP_N = 5;
/** 떠오름 문턱 — 올해 논문이 이 수 이상이고 그 엔티티 논문의 절반 이상(오래 꾸준한 곳이 아니라 최근에 몰린 곳). */
export const RISING_MIN = 2;

export type PeopleRow = {
  id: string; name: string; slug: string;
  /** 이 앵커가 1순위인 논문 수 */
  inAnchor: number;
  /** 그 엔티티 전체 논문 수 */
  papers: number;
  /** 서재 인용 — 그 엔티티 전체 논문을 인용한 서재 논문 수(EntityNode.citedBy — 자기 논문 제외) */
  citedBy: number;
  /** 이 앵커 논문 중 올해 논문 수 · 떠오름도 이 앵커 논문으로 가른다(risingOf) */
  thisYear: number;
  rising: boolean;
};
export type PeopleSection = { anchorIdx: number | null; name: string; hue: string; rows: PeopleRow[]; more: number };

export function risingOf(years: readonly number[], nowYear: number): { thisYear: number; rising: boolean } {
  const thisYear = years.filter((y) => y === nowYear).length;
  return { thisYear, rising: thisYear >= RISING_MIN && thisYear * 2 >= years.length };
}

/** 앵커별 순위 — 그 앵커가 1순위인 논문 수 내림 → 서재 인용 내림 → 이름(코드유닛). 절 순서 = 하늘의 앵커 순서(order — src/graph/anchor-order.ts
 *  한 순서, 지도 보기 구조 2026-11-18) 뒤에 잔여 · order가 없으면 앵커 목록 순서(position). 그 앵커 논문이 0인 엔티티는 그 줄에 서지 않고, 줄이 빈 앵커는 빠진다. */
export function peopleByAnchor(map: EntityMap, nowYear: number, topN = PEOPLE_TOP_N, order?: readonly string[]): PeopleSection[] {
  const heads = [
    ...map.anchors.map((a, i) => ({ anchorIdx: i as number | null, name: a.name, hue: a.hue })),
    { anchorIdx: null, name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue },
  ];
  const out: PeopleSection[] = [];
  for (const h of heads) {
    const rows: PeopleRow[] = [];
    for (const n of map.nodes) {
      const here = n.paperIds.filter((p) => (map.papers[p]?.anchorIdx ?? null) === h.anchorIdx);
      if (here.length === 0) continue;
      const years = here.flatMap((p) => { const y = map.papers[p]?.year; return y == null ? [] : [y]; });
      rows.push({ id: n.id, name: n.name, slug: n.slug, inAnchor: here.length, papers: n.papers, citedBy: n.citedBy, ...risingOf(years, nowYear) });
    }
    if (rows.length === 0) continue;
    rows.sort((a, b) => b.inAnchor - a.inAnchor || b.citedBy - a.citedBy || cmpStr(a.name, b.name));
    out.push({ ...h, rows: rows.slice(0, topN), more: Math.max(0, rows.length - topN) });
  }
  return order ? bySkyOrder(out, (s) => (s.anchorIdx == null ? RESIDUAL_ANCHOR.key : map.anchors[s.anchorIdx]?.id ?? ""), order) : out;
}

/** 주소의 ent= 값으로 엔티티 찾기 — id 또는 slug(`?mode=entity&ent=openai`가 조용히 무시되던 것 — 지도 보기 구조 2026-11-18 §2.3). */
export function pickEntity(map: Pick<EntityMap, "nodes"> | null, sel: string | null): EntityNode | null {
  if (!map || !sel) return null;
  return map.nodes.find((n) => n.id === sel) ?? map.nodes.find((n) => n.slug === sel) ?? null;
}

/** 고른 엔티티의 별 — 지도에 보이는 논문만(별자리·흐림·구도의 재료). */
export function entityStars(node: Pick<EntityNode, "paperIds">, visible: ReadonlySet<string>): string[] {
  return node.paperIds.filter((p) => visible.has(p));
}

/** 카드의 앵커 줄 — 이 엔티티 논문을 1순위 앵커로 센 편수(많은 순, 같으면 앵커 순서 · 잔여는 맨 뒤). */
export function anchorCountsOf(map: EntityMap, node: Pick<EntityNode, "paperIds">): { anchorIdx: number | null; name: string; hue: string; count: number }[] {
  const cnt = new Map<number | null, number>();
  for (const p of node.paperIds) {
    const k = map.papers[p]?.anchorIdx ?? null;
    cnt.set(k, (cnt.get(k) ?? 0) + 1);
  }
  return [...cnt.entries()]
    .map(([k, count]) => ({
      anchorIdx: k, count,
      name: k == null ? RESIDUAL_ANCHOR.name : (map.anchors[k]?.name ?? RESIDUAL_ANCHOR.name),
      hue: k == null ? RESIDUAL_ANCHOR.hue : (map.anchors[k]?.hue ?? RESIDUAL_ANCHOR.hue),
    }))
    .sort((a, b) => b.count - a.count || (a.anchorIdx ?? Infinity) - (b.anchorIdx ?? Infinity));
}

export type RelatedRow = { id: string; name: string; count: number; out: boolean };
/** 카드의 관계 줄 — 이 엔티티에 닿는 선(인용 흐름 · 기관 이동 · 공저) 중 편수 많은 순 topN. out = 이 엔티티에서 나가는 쪽.
 *  지도에 선을 긋지 않고 목록으로 내린다(옛 지도의 선·점선 대신). 상대가 지도 노드가 아니면(문턱 미달 묶음) 뺀다. */
export function relatedOf(map: EntityMap, nodeId: string, kind: "cite" | "move" | "coauthor", topN = PEOPLE_TOP_N): RelatedRow[] {
  const nameOf = new Map(map.nodes.map((n) => [n.id, n.name] as const));
  const rows: RelatedRow[] = [];
  for (const e of map.edges) {
    if (e.kind !== kind || (e.source !== nodeId && e.target !== nodeId)) continue;
    const out = e.source === nodeId;
    const other = out ? e.target : e.source;
    const name = nameOf.get(other);
    if (name == null || other === nodeId) continue;
    rows.push({ id: other, name, count: e.count, out });
  }
  return rows.sort((a, b) => b.count - a.count || cmpStr(a.name, b.name)).slice(0, topN);
}

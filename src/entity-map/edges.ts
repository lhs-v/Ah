/**
 * 엔티티 지도의 선 계산(스펙 §2 edges · E5·E6·E7) — 순수(DB·네트워크·난수 0).
 *
 * - 인용: load 인용 p→q마다 p의 노드 엔티티 s × q의 노드 엔티티 t에 weight += 1/(|p 전체 엔티티|·|q 전체 엔티티|).
 *   분모가 **문턱과 무관한 전체 인원**이라 저자 수백 명 기술 보고서끼리의 상호 인용이 저절로 눌린다(§1 실측 — 편수 문턱은 헤어볼).
 *   s = t는 선이 아니라 selfCites(카드 숫자). inLoad/outLoad = 노드별 인용 선 count 합(자기 인용 제외).
 * - 공저: 논문마다 노드 저자 쌍에 weight += 1/(k−1)(k = allCount = 전체 저자 수, VOSviewer fractional).
 * - 이동: (from,to)별 묶음, 전부 shown·norm 1(실측 5건). count = 그 쌍으로 옮긴 **서로 다른 저자** 수(movement.ts moversByPair —
 *   같은 사람이 같은 쌍을 두 번 옮겨도 1명. 카드의 "N명"이 이 수다 — 11-16 전엔 이동 건수라 OpenAI → Anthropic이 "8명"인데 7명이었다).
 *   근거는 (논문, 옮긴 저자) 쌍이다.
 * - normalize: 종류별로 norm = weight·W/(s_i·s_j)(관측÷기대) → 최대값으로 0~1. 이동은 그대로 둔다.
 * - selectShown: 종류별로 노드당 상위 EDGE_TOPK_PER_NODE(유출·유입 각각) 합집합 → 전체 상위 EDGE_GLOBAL_FACTOR·N.
 * - pruneForPayload: 응답에 싣는 선 = shown ∪ 노드당 상위 HOVER_EDGES_PER_NODE(같은 슬롯 규칙) ∪ 이동 전부. 힘 배치는 자르기 전
 *   후보 전부를 스프링으로 쓴다(build가 배치 뒤에 자른다) — 저자 렌즈 후보 1만여 개·근거째로 5MB를 싣지 않으려는 것.
 * 결정론: 입력을 먼저 정렬해 합산 순서까지 고정하고, 동률은 UTF-16 코드유닛 비교(cmpStr)로 가른다.
 */
import { EDGE_GLOBAL_FACTOR, EDGE_TOPK_PER_NODE, HOVER_EDGES_PER_NODE } from "./vocab";
import type { CiteEvidence, EntityEdge, MoveEvidence, PaperEvidence } from "./types";
import { cmpStr } from "@/lib/cmp"; // 동률 가르기(로케일 비교 금지: 로케일이 좌표·선택을 바꾼다)
import { moversByPair } from "@/institutions/movement"; // 이동 사람 수 한 벌(쌍마다 서로 다른 저자)


/** allCount = 분모(문턱 무관 전체 엔티티 수 — 기관: 접은 뒤 중복 제거한 기관 수 · 저자: 전체 저자 수), nodes = 그중 노드(접기 치환 후·중복 제거) */
export type PaperMembers = { allCount: number; nodes: string[] };

const pairKey = (s: string, t: string) => `${s}\u0000${t}`;

function bump(m: Map<string, number>, k: string, by: number) {
  m.set(k, (m.get(k) ?? 0) + by);
}

export function citationEdges(
  cites: { citing: string; cited: string }[],
  memberOf: Map<string, PaperMembers>,
): { edges: EntityEdge[]; selfCites: Map<string, number>; inLoad: Map<string, number>; outLoad: Map<string, number> } {
  const sorted = [...cites].sort((a, b) => cmpStr(a.citing, b.citing) || cmpStr(a.cited, b.cited));
  const agg = new Map<string, { source: string; target: string; count: number; weight: number; evidence: CiteEvidence[] }>();
  const selfCites = new Map<string, number>();
  const inLoad = new Map<string, number>();
  const outLoad = new Map<string, number>();
  let prev: { citing: string; cited: string } | null = null;
  for (const c of sorted) {
    if (prev && prev.citing === c.citing && prev.cited === c.cited) continue; // 같은 논문 쌍 중복은 한 번
    prev = c;
    const S = memberOf.get(c.citing);
    const T = memberOf.get(c.cited);
    if (!S || !T || S.allCount <= 0 || T.allCount <= 0) continue;
    const w = 1 / (S.allCount * T.allCount);
    const sNodes = [...new Set(S.nodes)].sort(cmpStr);
    const tNodes = [...new Set(T.nodes)].sort(cmpStr);
    for (const s of sNodes) {
      for (const t of tNodes) {
        if (s === t) {
          bump(selfCites, s, 1);
          continue;
        }
        const k = pairKey(s, t);
        const e = agg.get(k) ?? { source: s, target: t, count: 0, weight: 0, evidence: [] };
        e.count += 1;
        e.weight += w;
        e.evidence.push({ citing: c.citing, cited: c.cited });
        agg.set(k, e);
        bump(outLoad, s, 1);
        bump(inLoad, t, 1);
      }
    }
  }
  const edges: EntityEdge[] = [...agg.values()]
    .sort((a, b) => cmpStr(a.source, b.source) || cmpStr(a.target, b.target))
    .map((e) => ({ ...e, kind: "cite", norm: 0, shown: false }));
  return { edges, selfCites, inLoad, outLoad };
}

export function coauthorEdges(papers: { paperId: string; allCount: number; nodeAuthorIds: string[] }[]): EntityEdge[] {
  const sorted = [...papers].sort((a, b) => cmpStr(a.paperId, b.paperId));
  const agg = new Map<string, { source: string; target: string; count: number; weight: number; evidence: PaperEvidence[] }>();
  for (const p of sorted) {
    const k = p.allCount;
    if (k < 2) continue;
    const w = 1 / (k - 1);
    const ids = [...new Set(p.nodeAuthorIds)].sort(cmpStr);
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const key = pairKey(ids[i], ids[j]); // 무방향 — source < target(코드유닛)
        const e = agg.get(key) ?? { source: ids[i], target: ids[j], count: 0, weight: 0, evidence: [] };
        e.count += 1;
        e.weight += w;
        e.evidence.push({ paper: p.paperId });
        agg.set(key, e);
      }
    }
  }
  return [...agg.values()]
    .sort((a, b) => cmpStr(a.source, b.source) || cmpStr(a.target, b.target))
    .map((e) => ({ ...e, kind: "coauthor", norm: 0, shown: false }));
}

export function moveEdges(
  moves: { fromId: string; toId: string; authorSlug: string; authorName: string; papers: (string | null)[] }[],
): EntityEdge[] {
  // 쌍 묶음·사람 수는 이동 한 규칙(moversByPair — 키 = 저자 slug, 저자마다 유일)이 정한다. 같은 곳 이동은 거기서 버린다.
  return moversByPair(moves, (m) => m.authorSlug).map((g) => {
    const evidence = new Map<string, MoveEvidence>();
    for (const m of g.moves) for (const p of m.papers) evidence.set(pairKey(p ?? "", m.authorSlug), { paper: p, authorSlug: m.authorSlug, authorName: m.authorName });
    const count = g.authors.length;
    return {
      source: g.fromId, target: g.toId, kind: "move" as const, count, weight: count, norm: 1, shown: true,
      evidence: [...evidence.values()].sort((a, b) =>
        Number(a.paper === null) - Number(b.paper === null) || cmpStr(a.paper ?? "", b.paper ?? "") || cmpStr(a.authorSlug, b.authorSlug)),
    };
  });
}

/** 종류별 관측÷기대(association strength) → 최대값으로 0~1. move는 그대로(norm 1). 입력 순서 유지·비파괴. */
export function normalize(edges: EntityEdge[]): EntityEdge[] {
  const normOf = new Map<EntityEdge, number>();
  for (const kind of ["cite", "coauthor"] as const) {
    const group = edges.filter((e) => e.kind === kind);
    if (group.length === 0) continue;
    let W = 0;
    const strength = new Map<string, number>();
    for (const e of group) {
      W += e.weight;
      bump(strength, e.source, e.weight);
      bump(strength, e.target, e.weight);
    }
    const raw = group.map((e) => {
      const denom = (strength.get(e.source) ?? 0) * (strength.get(e.target) ?? 0);
      return denom > 0 ? (e.weight * W) / denom : 0;
    });
    // 최댓값은 한 바퀴로 — Math.max(...raw)는 선 수만큼 인자를 펼쳐 V8 인자 한도(약 12만)에서 RangeError다. 선은 노드 저자 쌍이라
    // 서재와 함께 곱으로 자란다(2026-12-02 저자 렌즈 인용 선 283,497개 → GET /api/graph/entity?lens=author 500).
    let max = 0;
    for (const r of raw) if (r > max) max = r;
    group.forEach((e, i) => normOf.set(e, max > 0 ? raw[i] / max : 0));
  }
  return edges.map((e) => (normOf.has(e) ? { ...e, norm: normOf.get(e)! } : { ...e }));
}

/** weight desc → count desc → source → target(코드유닛). */
const rank = (a: EntityEdge, b: EntityEdge) =>
  b.weight - a.weight || b.count - a.count || cmpStr(a.source, b.source) || cmpStr(a.target, b.target);

/** 한 종류의 선 중 노드당 상위 k(cite는 유출·유입 슬롯 각각, coauthor는 맞닿은 선 슬롯)에 드는 선들의 합집합. */
function topPerNode(group: EntityEdge[], kind: "cite" | "coauthor", k: number): Set<EntityEdge> {
  const slots = new Map<string, EntityEdge[]>();
  const put = (slot: string, e: EntityEdge) => {
    const list = slots.get(slot) ?? [];
    list.push(e);
    slots.set(slot, list);
  };
  for (const e of group) {
    if (kind === "cite") {
      put(`out:${e.source}`, e);
      put(`in:${e.target}`, e);
    } else {
      put(`inc:${e.source}`, e);
      put(`inc:${e.target}`, e);
    }
  }
  const out = new Set<EntityEdge>();
  for (const list of slots.values()) {
    for (const e of [...list].sort(rank).slice(0, k)) out.add(e);
  }
  return out;
}

/** 종류별: 노드당 상위 k(cite는 유출·유입 각각, coauthor는 맞닿은 선) 합집합 → 전체 상위 FACTOR·N. move는 전부 shown. */
export function selectShown(edges: EntityEdge[], nodeCount: number): EntityEdge[] {
  const shown = new Set<EntityEdge>();
  for (const kind of ["cite", "coauthor"] as const) {
    const candidates = topPerNode(edges.filter((e) => e.kind === kind), kind, EDGE_TOPK_PER_NODE);
    const cap = EDGE_GLOBAL_FACTOR * Math.max(0, nodeCount);
    for (const e of [...candidates].sort(rank).slice(0, cap)) shown.add(e);
  }
  return edges.map((e) => ({ ...e, shown: e.kind === "move" ? true : shown.has(e) }));
}

/** 응답에 실을 선만 남긴다(입력 순서 유지·비파괴): shown ∪ 종류별 노드당 상위 HOVER_EDGES_PER_NODE(selectShown과 같은 슬롯·순위)
 *  ∪ move 전부. 숨은 선은 호버 강조·카드 상위 목록에만 쓰이므로 노드마다 강한 몇 개면 된다. selectShown 뒤·배치 뒤에 부른다. */
export function pruneForPayload(edges: EntityEdge[]): EntityEdge[] {
  const keep = new Set<EntityEdge>();
  for (const kind of ["cite", "coauthor"] as const) {
    for (const e of topPerNode(edges.filter((x) => x.kind === kind), kind, HOVER_EDGES_PER_NODE)) keep.add(e);
  }
  return edges.filter((e) => e.kind === "move" || e.shown || keep.has(e));
}

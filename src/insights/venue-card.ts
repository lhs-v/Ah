/** 출처 클릭 카드 집계(스펙 §출처 클릭, 07-19) — 순수·매 렌더/클릭 재집계, 캐시 0.
 * 편수·연도범위·최초/최신·대표작(피인용 top)·오가는 출처(load 간선 유입/유출). */
import { RESIDUAL_ANCHOR } from "@/anchors/palette"; // 순수 상수 — graph3-client 번들 안전

export type VenueCardNode = { id: string; title: string; venueSlug: string | null; venueShort: string | null; t: number | null; citationCount: number | null; anchorId: string | null; anchorName: string | null; anchorHue: string };
export type VenueCardLink = { source: string; target: string; type: string; tier?: string };
export type VenueFlow = { slug: string | null; short: string | null; n: number };
export type VenueCard = {
  slug: string;
  shortName: string | null; // 정본 약칭(venues.shortName → query2.venueShort) — 카드 제목. slug 억지 대문자화 금지, venues 단일 출처.
  count: number;
  yearMin: number | null;
  yearMax: number | null;
  earliest: { id: string; title: string };
  latest: { id: string; title: string };
  topPapers: { id: string; title: string; citationCount: number | null }[];
  inflow: VenueFlow[];
  outflow: VenueFlow[];
  /** 이 출처 논문이 받는 load 피인용 수 / 전체 load 간선 수 × 100, 소수 1자리.
   *  "편수와 다른 신호": 논문이 적어도 피인용이 집중되면 높게 나온다(C). */
  loadShare: number;
  /** 이 출처 논문들의 앵커 구성(편수 내림차순, 잔여 포함) — 출처 카드 상단 분야 막대. key = anchorId | RESIDUAL_ANCHOR.key
   *  (판정 R17 — 이름이 같은 두 앵커가 한 조각으로 합쳐지지 않게). 비율은 소비처에서 count/전체(card.count)로 계산
   *  (반올림 합 100 보정은 렌더에서). */
  areaBreakdown: { key: string; name: string; hue: string; count: number }[];
};

export function buildVenueCard(slug: string, nodes: VenueCardNode[], links: VenueCardLink[]): VenueCard | null {
  const mine = nodes.filter((n) => n.venueSlug === slug);
  if (mine.length === 0) return null;
  const venueOf = new Map(nodes.map((n) => [n.id, n.venueSlug] as const));
  const shortOf = new Map(nodes.map((n) => [n.venueSlug, n.venueShort] as const));
  const dated = mine.filter((n) => n.t != null).sort((a, b) => (a.t! - b.t!));
  const byCite = [...mine].sort((a, b) => (b.citationCount ?? -1) - (a.citationCount ?? -1));

  const inflow = new Map<string | null, number>();
  const outflow = new Map<string | null, number>();
  const mineIds = new Set(mine.map((n) => n.id));
  let loadIncoming = 0; // 이 출처 논문이 target인 load 간선 수(= 하중 피인용 수)
  let loadTotal = 0;    // 전체 load 간선 수(loadShare 분모)
  for (const l of links) {
    if (l.type !== "cites" || l.tier !== "load") continue;
    loadTotal++;
    if (mineIds.has(l.target)) {
      loadIncoming++;
      const s = venueOf.get(l.source) ?? null; if (s !== slug) inflow.set(s, (inflow.get(s) ?? 0) + 1);
    }
    if (mineIds.has(l.source)) { const s = venueOf.get(l.target) ?? null; if (s !== slug) outflow.set(s, (outflow.get(s) ?? 0) + 1); }
  }
  const toFlow = (m: Map<string | null, number>): VenueFlow[] =>
    [...m.entries()].map(([s, n]) => ({ slug: s, short: shortOf.get(s) ?? null, n })).sort((a, b) => b.n - a.n).slice(0, 3);
  // C — 하중 공급 비율: 이 출처 피인용 / 전체 load 간선 * 100, 소수 1자리.
  const loadShare = loadTotal > 0 ? Math.round((loadIncoming / loadTotal) * 1000) / 10 : 0;

  const areaCounts = new Map<string, { key: string; name: string; hue: string; count: number }>();
  for (const n of mine) {
    const key = n.anchorId ?? RESIDUAL_ANCHOR.key;
    let e = areaCounts.get(key);
    if (!e) { e = { key, name: n.anchorName ?? RESIDUAL_ANCHOR.name, hue: n.anchorHue, count: 0 }; areaCounts.set(key, e); }
    e.count += 1;
  }
  const areaBreakdown = [...areaCounts.values()].sort((a, b) => b.count - a.count);

  return {
    slug,
    shortName: shortOf.get(slug) ?? null, // 정본 약칭 — shortOf는 venueSlug→venueShort 맵(venues 단일 출처). 없으면 null(카드가 slug 폴백).
    count: mine.length,
    yearMin: dated.length ? Math.floor(dated[0].t!) : null,
    yearMax: dated.length ? Math.floor(dated[dated.length - 1].t!) : null,
    earliest: dated.length ? { id: dated[0].id, title: dated[0].title } : { id: mine[0].id, title: mine[0].title },
    latest: dated.length ? { id: dated[dated.length - 1].id, title: dated[dated.length - 1].title } : { id: mine[0].id, title: mine[0].title },
    topPapers: byCite.slice(0, 3).map((n) => ({ id: n.id, title: n.title, citationCount: n.citationCount })),
    inflow: toFlow(inflow),
    outflow: toFlow(outflow),
    loadShare,
    areaBreakdown,
  };
}

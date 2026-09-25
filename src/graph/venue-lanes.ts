/** 출처 레인 동적 구성(스펙 §레인 구성, 07-19) — 하드코딩 0, 매 렌더 재집계.
 * 편수 임계 ≥3편=명명(각 자기 레인)·1~2편=소수 기타(한 레인)·null=미게재(맨 아래). */
import { cmpStr } from "@/lib/cmp";

/** 명명 레인 편수 임계 — 이 값 이상이면 자기 레인, 미만이면 소수 기타로 강등(단일 원천). */
export const NAMED_LANE_MIN = 3;

export type VenuePaper = { id: string; venueSlug: string | null; venueShort: string | null };
export type VenueLane =
  | { kind: "named"; slug: string; short: string; count: number; ids: string[] }
  | { kind: "minor"; count: number; members: { slug: string; short: string; count: number }[]; ids: string[] }
  | { kind: "unpublished"; count: number; ids: string[] };

/** Named lane: each published source with ≥NAMED_LANE_MIN papers */
export type NamedLane = Extract<VenueLane, { kind: "named" }>;

export function buildVenueLanes(papers: VenuePaper[]): VenueLane[] {
  const byVenue = new Map<string, VenuePaper[]>();
  const unpublished: VenuePaper[] = [];
  for (const p of papers) {
    if (p.venueSlug == null) { unpublished.push(p); continue; }
    const arr = byVenue.get(p.venueSlug) ?? [];
    arr.push(p);
    byVenue.set(p.venueSlug, arr);
  }
  const named: NamedLane[] = [];
  const minorMembers: { slug: string; short: string; count: number }[] = [];
  const minorIds: string[] = [];
  for (const [slug, ps] of byVenue) {
    // 같은 slug 논문들은 같은 short 가정 — 첫 논문 값 사용(결정적)
    const short = ps[0].venueShort ?? slug;
    if (ps.length >= NAMED_LANE_MIN) {
      named.push({ kind: "named", slug, short, count: ps.length, ids: ps.map((p) => p.id) });
    } else {
      minorMembers.push({ slug, short, count: ps.length });
      minorIds.push(...ps.map((p) => p.id));
    }
  }
  // 편수 동률은 slug 오름차순(결정적·안정 레인 순서 — 좌표 안정성)
  named.sort((a, b) => b.count - a.count || cmpStr(a.slug, b.slug));
  const lanes: VenueLane[] = [...named];
  if (minorMembers.length > 0) {
    minorMembers.sort((a, b) => b.count - a.count || cmpStr(a.slug, b.slug));
    lanes.push({ kind: "minor", count: minorIds.length, members: minorMembers, ids: minorIds });
  }
  if (unpublished.length > 0) {
    lanes.push({ kind: "unpublished", count: unpublished.length, ids: unpublished.map((p) => p.id) });
  }
  return lanes;
}

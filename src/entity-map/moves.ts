/**
 * 사람 보기 `오간 사람` 렌즈 재료(엔티티 지도 스펙 §9.6 · 기관 스펙 §15.6) — 순수(DB 0). load.ts가 기관 렌즈 응답에 싣는다(EntityMap.moveLog).
 * 재료는 이동 한 규칙(movement.ts)의 접기 none 열 하나다(꼬리 포함 — 사람 보기 선과 같다). 여기서 family로 접는다(foldColumns — 같은 열·칸 순서):
 *   - 이동 = 접은 열의 movesWithRuns — 같은 계열 안의 부서 이동은 이동이 아니다(/institutions "상위로 접기"·스포트라이트와 같은 접기).
 *   - 두 끝 = InstitutionMove.fromCell(출발 기관의 마지막 근거)·toCell(도착 기관의 첫 근거). 옮긴 날은 모른다 — 화면은 두 날짜 "사이"로 쓴다.
 *     별 = 그 끝 무리(run)의 논문 칸 중 하늘에 있는 논문(onSky) — 관찰·확인 칸은 별이 아니다(그 논문의 별은 논문 당시 자리에 이미 있다).
 *   - 함께 적힘 = 접기 none 열의 coListingsOf를 계열로 접어 본다 — 함께 적힌 새 기관이 그 쪽의 주 소속과 같은 계열이면 뺀다(같은 회사 부서 이름).
 *     옮김이 아니라 무리·사람 수에 들지 않는다(sources §4-1 권고 — 사용자 확인 대기).
 *   - 무리: year = (도착 근거의 해, 출발 계열, 도착 계열) · pair = (출발 계열, 도착 계열). 사람 수 = 서로 다른 저자(movement.ts moversByPair).
 * 결정론: 이동 = 도착 날짜 내림(모름은 맨 뒤) → 저자 slug → 출발 날짜 내림 · 무리 정렬은 types.ts MoveLog 주석 · 이름 비교는 cmpStr.
 */
import { cmpStr } from "@/lib/cmp";
import { yearStr } from "@/lib/year";
import { coListingsOf, foldColumns, movesWithRuns, moversByPair, type AuthorColumn, type MoveCell } from "@/institutions/movement";
import type { CoListingEntry, MoveEnd, MoveEntry, MoveGroup, MoveLog } from "./types";

export type MoveLogInput = {
  /** 접기 none·꼬리 포함 열(movement.ts loadAuthorColumns) */
  columns: readonly AuthorColumn[];
  /** 계열 맨 위(family.ts topOf) */
  topOf: (id: string) => string;
  /** 기관 이름·slug(흡수 기관 포함 전량) */
  institutions: ReadonlyMap<string, { name: string; slug: string }>;
  /** 하늘의 별이 될 수 있는 논문(ready) */
  onSky: ReadonlySet<string>;
  /** 신원 검증을 지난 저자(confirmed·corrected) */
  verified: ReadonlySet<string>;
};

/** 날짜 내림(모름은 맨 뒤) — 코드유닛 비교(YYYY-MM-DD라 곧 날짜순). */
const byDateDesc = (a: string | null, b: string | null): number =>
  Number(a == null) - Number(b == null) || cmpStr(b ?? "", a ?? "");

function endOf(cell: MoveCell, run: readonly MoveCell[], onSky: ReadonlySet<string>): MoveEnd {
  const stars: string[] = [];
  for (const c of run) {
    if (c.source !== "paper" || c.paperId == null || !onSky.has(c.paperId) || stars.includes(c.paperId)) continue;
    stars.push(c.paperId);
  }
  return {
    familyId: cell.instId, instId: cell.ownId, date: cell.date, basis: cell.basis, version: cell.version,
    paperId: cell.paperId, title: cell.title, stars,
  };
}

const yearNum = (d: string | null): number | null => { const y = yearStr(d); return y == null ? null : Number(y); };

/** 무리의 사이 해 — 출발 근거 해의 최솟값 ~ 도착 근거 해의 최댓값(도착 해를 모르면 출발 쪽 해로). */
function spanOf(moves: readonly MoveEntry[]): [number, number] | null {
  let lo: number | null = null;
  let hi: number | null = null;
  for (const m of moves) {
    const f = yearNum(m.from.date);
    const t = yearNum(m.to.date) ?? f;
    for (const y of [f, t]) {
      if (y == null) continue;
      lo = lo == null ? y : Math.min(lo, y);
      hi = hi == null ? y : Math.max(hi, y);
    }
  }
  return lo == null || hi == null ? null : [lo, hi];
}

export function buildMoveLog(input: MoveLogInput): MoveLog {
  const { topOf, onSky } = input;
  const folded = foldColumns(input.columns, { topOf });
  const moves: MoveEntry[] = [];
  for (const c of folded) {
    for (const r of movesWithRuns(c)) {
      moves.push({
        authorId: c.authorId, authorSlug: c.authorSlug, authorName: c.authorName, verified: input.verified.has(c.authorId),
        from: endOf(r.move.fromCell, r.fromRun, onSky), to: endOf(r.move.toCell, r.toRun, onSky), coListed: r.move.coListed,
      });
    }
  }
  moves.sort((a, b) => byDateDesc(a.to.date, b.to.date) || cmpStr(a.authorSlug, b.authorSlug) || byDateDesc(a.from.date, b.from.date));

  const coListings: CoListingEntry[] = [];
  const seen = new Set<string>();
  for (const cl of coListingsOf(input.columns)) {
    const cell = cl.cell;
    const withFamilyId = topOf(cell.instId);
    const familyId = cell.observedId == null ? null : topOf(cell.observedId);
    if (familyId != null && familyId === withFamilyId) continue; // 같은 계열의 다른 이름(부서) — 함께 적힘이 아니다
    const key = JSON.stringify([cl.authorId, cell.paperId, cell.version, familyId ?? cell.raw]);
    if (seen.has(key) || cell.date == null) continue;
    seen.add(key);
    coListings.push({
      authorId: cl.authorId, authorSlug: cl.authorSlug, authorName: cl.authorName,
      familyId, instId: cell.observedId, raw: cell.raw ?? "", withFamilyId, withInstId: cell.instId,
      date: cell.date, version: cell.version, paperId: cell.paperId, title: cell.title,
    });
  }
  coListings.sort((a, b) => byDateDesc(a.date, b.date) || cmpStr(a.authorSlug, b.authorSlug) || cmpStr(a.raw, b.raw));

  const nameOf = (id: string) => input.institutions.get(id)?.name ?? id;
  const slugOf = (id: string) => input.institutions.get(id)?.slug ?? id;
  const pairKey = (fromId: string, toId: string) => `${slugOf(fromId)}~${slugOf(toId)}`;
  const groupOf = (idx: number[], fromId: string, toId: string, year: string | null, key: string): MoveGroup => {
    const ms = idx.map((i) => moves[i]);
    const people = moversByPair(ms.map((m) => ({ fromId, toId, authorId: m.authorId })), (m) => m.authorId)[0]?.authors.length ?? 0;
    return { key, fromId, toId, year, people, moves: idx, span: spanOf(ms) };
  };
  const byName = (a: MoveGroup, b: MoveGroup) => cmpStr(nameOf(a.fromId), nameOf(b.fromId)) || cmpStr(nameOf(a.toId), nameOf(b.toId));
  /** 무리의 가장 늦은 근거 날짜(도착 — 모르면 출발) — 같은 사람 수면 최근 무리가 앞. */
  const latestOf = (g: MoveGroup): string =>
    g.moves.reduce((best, i) => { const d = moves[i].to.date ?? moves[i].from.date ?? ""; return cmpStr(d, best) > 0 ? d : best; }, "");
  const byRecent = (a: MoveGroup, b: MoveGroup) => cmpStr(latestOf(b), latestOf(a));

  const yearBuckets = new Map<string, { year: string | null; fromId: string; toId: string; idx: number[] }>();
  const pairBuckets = new Map<string, { fromId: string; toId: string; idx: number[] }>();
  moves.forEach((m, i) => {
    const year = yearStr(m.to.date);
    const yk = JSON.stringify([year, m.from.familyId, m.to.familyId]);
    const yb = yearBuckets.get(yk) ?? { year, fromId: m.from.familyId, toId: m.to.familyId, idx: [] };
    yb.idx.push(i);
    yearBuckets.set(yk, yb);
    const pk = JSON.stringify([m.from.familyId, m.to.familyId]);
    const pb = pairBuckets.get(pk) ?? { fromId: m.from.familyId, toId: m.to.familyId, idx: [] };
    pb.idx.push(i);
    pairBuckets.set(pk, pb);
  });
  const year = [...yearBuckets.values()]
    .map((b) => groupOf(b.idx, b.fromId, b.toId, b.year, `${b.year ?? "none"}:${pairKey(b.fromId, b.toId)}`))
    .sort((a, b) => Number(a.year == null) - Number(b.year == null) || cmpStr(b.year ?? "", a.year ?? "") || b.people - a.people
      || byRecent(a, b) || byName(a, b));
  const pair = [...pairBuckets.values()]
    .map((b) => groupOf(b.idx, b.fromId, b.toId, null, pairKey(b.fromId, b.toId)))
    .sort((a, b) => b.people - a.people || byRecent(a, b) || byName(a, b));

  const institutions: MoveLog["institutions"] = {};
  const note = (id: string | null) => {
    if (id == null || institutions[id]) return;
    const i = input.institutions.get(id);
    if (i) institutions[id] = { name: i.name, slug: i.slug };
  };
  for (const m of moves) for (const id of [m.from.familyId, m.from.instId, m.to.familyId, m.to.instId]) note(id);
  for (const c of coListings) for (const id of [c.familyId, c.instId, c.withFamilyId, c.withInstId]) note(id);
  return { moves, coListings, groups: { year, pair }, institutions };
}

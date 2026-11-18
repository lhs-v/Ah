/**
 * 사람 보기 `오간 사람` 렌즈 재료(엔티티 지도 스펙 §9.6 · 기관 스펙 §15.6·§16.6) — 순수(DB 0). load.ts가 기관 렌즈 응답에 싣는다(EntityMap.moveLog).
 * 재료는 칸 열 하나(접기 none·확인 칸 포함 — 사람 보기 선과 같다)이고, 옮김은 자리 한 벌(positions.ts)의 family 단계 옮김이다:
 *   - 이동 = 계열 단계 자리 사이(transitionsOf) — 같은 계열 안의 부서 이동은 이동이 아니다(/institutions "상위로 접기"·스포트라이트와 같은 접기).
 *   - 두 끝 = 출발 자리의 마지막 칸 · 도착 자리의 첫 칸. 옮긴 날은 모른다 — 화면은 두 날짜 "사이"로 쓴다. 끝마다 그때 이름(thenId — 2020년
 *     칸의 Google Brain)과 지금 기관(instId — 흡수 해소)을 함께 싣는다. 별 = 그 끝 자리의 논문 칸 중 하늘에 있는 논문(onSky) — 관찰·확인
 *     칸은 별이 아니다(그 논문의 별은 논문 당시 자리에 이미 있다).
 *   - 해 = 옮김의 해(positions.ts transitionYear) — 도착의 첫 근거가 인쇄 근거(논문·개정판·각주)면 그 해, 확인이면 null. 확인한 날은 사건의
 *     날이 아니라 해마다 묶음에서 끝의 "해 모름" 칸(year null)으로 간다(감사 §4-8 — 저자 검증 관찰이 모두 2026년이라 2026년 칸에 무리 31이 몰렸다).
 *     사이 해(span)도 인쇄 근거의 해만 쓴다.
 *   - 함께 적힘 = 접기 none 열의 coListingsOf를 계열로 접어 본다 — 함께 적힌 새 기관이 그 쪽의 주 소속과 같은 계열이면 뺀다(같은 회사 부서 이름).
 *     옮김이 아니라 무리·사람 수에 들지 않는다(sources §4-1 권고 — 사용자 확인 대기).
 *   - 무리: year = (옮김의 해 · 모르면 null, 출발 계열, 도착 계열) · pair = (출발 계열, 도착 계열). 사람 수 = 서로 다른 저자(movement.ts moversByPair).
 *   - 카드 자리 줄(기관 스펙 §17.2 지도 카드 · 2단계): 옮김마다 두 자리의 인쇄 근거 해 · 확인 달 · 그때 이름 · 출처 칸(MoveEntry.line). 출처 칸 항목은
 *     자리 줄 부품과 같은 함수(position-view.ts evidenceItem)가 세운다 — 출발 자리의 마지막 근거 둘 · 도착 자리의 첫 근거 둘 · 확인(출처 페이지의 문장).
 * 결정론: 이동 = 도착 날짜 내림(모름은 맨 뒤) → 저자 slug → 출발 날짜 내림 · 무리 정렬은 types.ts MoveLog 주석 · 이름 비교는 cmpStr.
 */
import { cmpStr } from "@/lib/cmp";
import { yearStr } from "@/lib/year";
import { coListingsOf, moversByPair, type AuthorColumn } from "@/institutions/movement";
import {
  runsOfColumn, transitionsOf, type MoveCell, type PositionContext, type PositionEvidence, type PositionRun, type PositionTransition,
} from "@/institutions/positions";
import { checkedOn, evidenceItem, type SourceItem, type SourcePaper } from "@/institutions/position-view";
import { CO_LISTED_NOTE, mergedNote } from "@/institutions/position-words";
import type { CoListingEntry, MoveEnd, MoveEntry, MoveGroup, MoveLine, MoveLog } from "./types";

export type MoveLogInput = {
  /** 접기 none·확인 칸 포함 열(positions.ts loadAuthorColumns) */
  columns: readonly AuthorColumn[];
  /** 계열 맨 위(family.ts topOf) */
  topOf: (id: string) => string;
  /** 기관 이름·slug(흡수 기관 포함 전량) */
  institutions: ReadonlyMap<string, { name: string; slug: string }>;
  /** 하늘의 별이 될 수 있는 논문(ready) */
  onSky: ReadonlySet<string>;
  /** 신원 검증을 지난 저자(confirmed·corrected) */
  verified: ReadonlySet<string>;
  /** 그때 이름의 지금 기관(흡수됐으면 — positions.ts PositionContext.nowOf) — 출처 칸 덧말 "Google Brain은 2023년 4월 Google DeepMind로 합쳐짐". 없으면 덧말 없음 */
  nowOf?: PositionContext["nowOf"];
  /** 근거 논문의 제목·arXiv 번호(출처 칸의 판 링크 `arXiv v9 ↗`) — 없으면 칸의 제목만 */
  papers?: ReadonlyMap<string, SourcePaper>;
};

/** 카드 출처 칸의 근거 수 — 출발 자리의 마지막 둘 · 도착 자리의 첫 둘(+ 확인). */
const LINE_EVIDENCE = 2;

const isCheckEv = (e: PositionEvidence): boolean => e.kind === "check";
const byEvDate = (a: PositionEvidence, b: PositionEvidence): number => cmpStr(a.date ?? "9999", b.date ?? "9999");

/** 자리의 인쇄 근거 해(첫·마지막) · 마지막 확인 · 그때 이름. */
function runFacts(run: PositionRun): { years: [string, string] | null; check: PositionEvidence | null; printed: PositionEvidence[]; then: string[] } {
  const printed = run.evidence.filter((e) => !isCheckEv(e) && e.date != null).sort(byEvDate);
  const ys = printed.map((e) => yearStr(e.date)).filter((y): y is string => y != null);
  const check = [...run.evidence].reverse().find(isCheckEv) ?? null;
  return { years: ys.length > 0 ? [ys[0], ys[ys.length - 1]] : null, check, printed, then: [...new Set(run.names.map((n) => n.thenId))] };
}

/** 옮김 한 줄의 재료(MoveLine) — 출처 칸은 자리 줄 부품과 같은 항목 함수(evidenceItem)로. */
function lineOf(t: PositionTransition, input: MoveLogInput, nameOf: (id: string) => string): MoveLine {
  const f = runFacts(t.from);
  const to = runFacts(t.to);
  const papers = input.papers ?? new Map<string, SourcePaper>();
  const fromEv = [...f.printed.slice(-LINE_EVIDENCE), ...(f.check ? [f.check] : [])].sort(byEvDate);
  const toEv = [...to.printed.slice(0, LINE_EVIDENCE), ...(to.check ? [to.check] : [])].sort(byEvDate);
  const items: SourceItem[] = [...fromEv, ...toEv].map((e) => evidenceItem(e, null, papers));
  const notes: string[] = [];
  if (t.coListed) notes.push(CO_LISTED_NOTE);
  for (const id of new Set([...f.then, ...to.then])) {
    const now = input.nowOf?.(id);
    if (!now || now.id === id) continue;
    const note = mergedNote(nameOf(id), nameOf(now.id), now.since);
    if (!notes.includes(note)) notes.push(note);
  }
  return {
    fromYears: f.years, toYears: to.years, fromChecked: f.check ? checkedOn(f.check) : null, toChecked: to.check ? checkedOn(to.check) : null,
    fromThen: f.then, toThen: to.then, sources: { items, notes },
  };
}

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
    familyId: cell.instId, instId: cell.ownId, thenId: cell.thenId, date: cell.date, basis: cell.basis, version: cell.version,
    paperId: cell.paperId, title: cell.title, stars,
  };
}

const yearNum = (d: string | null): number | null => { const y = yearStr(d); return y == null ? null : Number(y); };

/** 무리의 사이 해 — 인쇄 근거의 해만(출발 = 출발 쪽 마지막 근거가 확인이 아니면 그 해 · 도착 = 옮김의 해). 해를 하나도 모르면 null. */
function spanOf(moves: readonly MoveEntry[]): [number, number] | null {
  let lo: number | null = null;
  let hi: number | null = null;
  for (const m of moves) {
    const f = m.from.basis === "confirmed" ? null : yearNum(m.from.date);
    const t = m.year == null ? null : Number(m.year);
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
  // 계열 단계 자리만 쓴다 — 그때 이름의 지금 기관(nowOf)은 끝마다 instId로 이미 싣고, 출처 칸 덧말(합쳐진 기관)에만 쓴다.
  const ctx: PositionContext = { topOf, nowOf: input.nowOf ?? (() => null) };
  const nameOfInst = (id: string) => input.institutions.get(id)?.name ?? id;
  const moves: MoveEntry[] = [];
  for (const c of input.columns) {
    for (const t of transitionsOf(runsOfColumn(c, "family", ctx))) {
      moves.push({
        authorId: c.authorId, authorSlug: c.authorSlug, authorName: c.authorName, verified: input.verified.has(c.authorId),
        from: endOf(t.from.cells[t.from.cells.length - 1], t.from.cells, onSky), to: endOf(t.to.cells[0], t.to.cells, onSky),
        coListed: t.coListed, year: t.year, asOfOnly: t.asOfOnly, line: lineOf(t, input, nameOfInst),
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
      familyId, instId: cell.observedId, thenId: cell.observedThenId, raw: cell.raw ?? "", withFamilyId, withInstId: cell.instId, withThenId: cell.thenId,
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
    // 해 모름인 사람 — 이 무리 안의 옮김이 전부 해 모름(확인으로만 아는 도착)
    const dated = new Set(ms.filter((m) => m.year != null).map((m) => m.authorId));
    const unknownYear = new Set(ms.filter((m) => !dated.has(m.authorId)).map((m) => m.authorId)).size;
    return { key, fromId, toId, year, people, unknownYear, moves: idx, span: spanOf(ms) };
  };
  const byName = (a: MoveGroup, b: MoveGroup) => cmpStr(nameOf(a.fromId), nameOf(b.fromId)) || cmpStr(nameOf(a.toId), nameOf(b.toId));
  /** 무리의 가장 늦은 근거 날짜(도착 — 모르면 출발) — 같은 사람 수면 최근 무리가 앞. */
  const latestOf = (g: MoveGroup): string =>
    g.moves.reduce((best, i) => { const d = moves[i].to.date ?? moves[i].from.date ?? ""; return cmpStr(d, best) > 0 ? d : best; }, "");
  const byRecent = (a: MoveGroup, b: MoveGroup) => cmpStr(latestOf(b), latestOf(a));

  const yearBuckets = new Map<string, { year: string | null; fromId: string; toId: string; idx: number[] }>();
  const pairBuckets = new Map<string, { fromId: string; toId: string; idx: number[] }>();
  moves.forEach((m, i) => {
    const yk = JSON.stringify([m.year, m.from.familyId, m.to.familyId]);
    const yb = yearBuckets.get(yk) ?? { year: m.year, fromId: m.from.familyId, toId: m.to.familyId, idx: [] };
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
  for (const m of moves) {
    for (const id of [m.from.familyId, m.from.instId, m.from.thenId, m.to.familyId, m.to.instId, m.to.thenId, ...m.line.fromThen, ...m.line.toThen]) note(id);
  }
  for (const c of coListings) for (const id of [c.familyId, c.instId, c.thenId, c.withFamilyId, c.withInstId, c.withThenId]) note(id);
  return { moves, coListings, groups: { year, pair }, institutions };
}

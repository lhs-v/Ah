/**
 * 저자↔기관 이동(기관 스펙 §7 institutionMovements · §15.6 · §16 — D1 세 목적 중 "이동 네트워크"의 결정론 재료). 규칙은 자리 한 벌
 * (positions.ts — §16.6)의 것이고 여기는 그 규칙을 "이동" 모양(InstitutionMove)으로 내는 자리다: 칸 열·칸 빌더는 positions.ts에 있고
 * (여기서 같은 이름으로 다시 내보낸다 — 빌더는 한 벌), 이동 = 그 열의 토막(segmentCells) 사이 · 해 = transitionYear(도착 쪽 첫 칸이 확인이면
 * 해 모름) · 함께 적힘 = coListedBetween. 소비처는 옵션만 고른다 — 열을 따로 세우지 않는다(11-16 감사: 스포트라이트가 같은 열을 따로 다시
 * 세웠고, 사람 보기·프로필 프롬프트는 이동 건수를 사람 수로 셌다).
 *   소비처                           접기             확인 칸  그 위의 규칙
 *   기관 페이지 유입·유출(⑧)          none             포함    flowsOf — 산하를 둔 계열 맨 위면 계열 단위(같은 계열 안의 이동은 그 계열의 유입·유출이 아니다)
 *   기관 프로필 프롬프트              none             포함    flowsOf(기관 페이지와 같은 행) · 상대 기관별 사람 수 = moversByPair
 *   /institutions 이동 그래프          none | family    포함    "상위로 접기" 토글이 둘을 고른다 · 간선 굵기 = 쌍마다 서로 다른 저자 · 이름은 글로(호버 전용 아님)
 *   사람 보기 선(entity-map)           none             포함    build가 끝점을 노드 접기(계열 맨 위)로 접는다 — family 열과 같은 이동 · 사람 수 = moversByPair
 *   사람 보기 `오간 사람` 렌즈          family           포함    entity-map/moves.ts — positions.ts family 단계 옮김을 직접 읽는다(해 = 옮김의 해 · 해 모름 칸)
 *   스포트라이트 "기관을 옮긴 저자"    family           없음    서재 2편 이상 · 도착 자리 2칸 이상 · 왕복 아님(discovery.ts — positions.ts 자리 책을 읽는다)
 * 칸(positions.ts 머리주석 ① — 원천 넷): 논문 칸(첫 쪽 주 소속 · 논문 날짜) · 개정판 칸(뒤 판 첫 쪽의 주 소속 — 근거 samePage) · 각주 칸 ·
 *   확인 칸(현 소속 — as-of, 확인한 날). 함께 적힘 규칙(sources §4-1 권고 — 사용자 확인 대기): 이동은 첫 쪽 주 소속이 바뀐 때만이다. 뒤 판이
 *   주 소속을 그대로 두고 새 이름을 함께 적었으면 이동이 아니라 곁말이다(coListingsOf — Adam v9 Kingma "University of Amsterdam, OpenAI").
 * 이동 = 열의 **인접 서로 다른 기관 쌍**(토막 사이). 옮긴 날은 모른다 — 출발 칸(출발 기관의 마지막 근거)과 도착 칸(도착 기관의 첫 근거)을
 * 둘 다 싣고(fromCell·toCell), 화면은 "두 날짜 사이"로 쓴다. 도착 칸이 확인이면 그 날짜는 사건의 날이 아니다 — year null(해 모름), 도착
 * 기관을 확인으로만 알면 asOfOnly. 합병(merged_into)은 이동으로 세지 않는다(D3 — 흡수처 해소). 저자 순서 = slug asc(결정론).
 */
import type { Db } from "@/db/client";
import type { InstitutionPreload } from "./rebuild";
import type { InstitutionFamily } from "./family";
import {
  coListedBetween, isCheckCell, loadAuthorColumns, segmentCells, transitionYear,
  type AuthorColumn, type CellSource, type MoveCell, type MoveOptions,
} from "./positions";
import { cmpStr } from "@/lib/cmp";

// 칸 빌더는 positions.ts 한 벌이다(옮겨 갔다) — 소비처의 import 자리를 그대로 두려고 같은 이름을 다시 내보낸다.
export {
  buildAuthorColumns, confirmedDateOf, foldColumns, loadAuthorColumns, observationCells,
  type AuthorColumn, type CellBasis, type CellSource, type ColumnAuthor, type DatedCell, type MoveCell, type MoveFold, type MoveOptions,
  type ObservationLike,
} from "./positions";

export type InstitutionMove = {
  authorId: string; authorSlug: string; authorName: string;
  fromId: string; toId: string;
  /** 출발 칸(출발 기관의 마지막 근거)의 날짜 — 날짜 없는 확인은 열 끝이라 출발 칸이 되지 못한다(늘 있다). */
  fromDate: string;
  /** 도착 칸(도착 기관의 첫 근거)의 날짜 · 날짜 없는 옛 확인 도착은 null */
  toDate: string | null;
  /** 옮긴 것이 처음 보인 해(positions.ts transitionYear) — 도착 칸이 인쇄 근거면 그 해, 확인이면 null(해 모름 — 확인한 날은 사건의 날이 아니다) */
  year: string | null;
  /** 도착 칸의 원천 */
  source: CellSource;
  /** 두 끝의 칸 — 날짜가 무엇의 날짜인가·논문·판(화면의 "두 날짜 사이"와 근거 낱말) */
  fromCell: MoveCell; toCell: MoveCell;
  /** 함께 적힘 — 도착 칸의 쪽에 출발 기관이(또는 출발 칸의 쪽에 도착 기관이) 함께 적혔다: 주 소속은 바뀌었지만 이전 기관이 같은 쪽에 남았다 */
  coListed: boolean;
  /** 확인으로만 — 도착 기관의 토막이 전부 확인 칸이다(시작 날짜가 없다) */
  asOfOnly: boolean;
};

/** 이동 하나 + 그 두 끝의 무리(run) — 출발 기관으로 이어진 칸들(출발 칸으로 끝난다)과 도착 기관으로 이어진 칸들(도착 칸으로 시작한다). */
export type MoveWithRuns = { move: InstitutionMove; fromRun: MoveCell[]; toRun: MoveCell[] };

/** 한 열의 이동(토막 사이 — positions.ts segmentCells)과 두 끝의 무리. 이동 판정은 positions.ts 자리와 같은 토막 규칙 하나다. */
export function movesWithRuns(c: AuthorColumn): MoveWithRuns[] {
  const runs = segmentCells(c.cells, (cell) => cell.instId);
  const out: MoveWithRuns[] = [];
  for (let i = 1; i < runs.length; i++) {
    const fromRun = runs[i - 1];
    const toRun = runs[i];
    const prev = fromRun[fromRun.length - 1];
    const next = toRun[0];
    out.push({
      move: {
        authorId: c.authorId, authorSlug: c.authorSlug, authorName: c.authorName,
        fromId: prev.instId, toId: next.instId,
        fromDate: prev.date ?? "", toDate: next.date, year: transitionYear(next), source: next.source,
        fromCell: prev, toCell: next, coListed: coListedBetween(prev, next), asOfOnly: toRun.every(isCheckCell),
      },
      fromRun, toRun,
    });
  }
  return out;
}

/** 열 → 이동(인접 서로 다른 기관 쌍). 순서 = 열 순서(저자 slug asc) → 열 안 순서. */
export function movesOf(columns: readonly AuthorColumn[]): InstitutionMove[] {
  return columns.flatMap((c) => movesWithRuns(c).map((r) => r.move));
}

/** 함께 적힘 하나 — 뒤 판 첫 쪽이 그 저자에게 주 소속(cell.instId)과 함께 적은 새 이름(cell.observedId · 원장에 없으면 null — cell.raw). */
export type CoListing = { authorId: string; authorSlug: string; authorName: string; cell: MoveCell };

/** 열 → 함께 적힘(머리주석 — 이동이 아니다). 뒤 판 관찰 칸 중 관찰한 이름이 그 쪽의 주 소속이 아닌 것. 순서 = 열 순서. */
export function coListingsOf(columns: readonly AuthorColumn[]): CoListing[] {
  const out: CoListing[] = [];
  for (const c of columns) {
    for (const cell of c.cells) {
      if (cell.basis !== "later_page" || cell.observedId === cell.instId) continue;
      out.push({ authorId: c.authorId, authorSlug: c.authorSlug, authorName: c.authorName, cell });
    }
  }
  return out;
}

export async function institutionMovements(db: Db, opts: MoveOptions, pre?: InstitutionPreload): Promise<InstitutionMove[]> {
  return movesOf(await loadAuthorColumns(db, opts, pre));
}

/**
 * (출발, 도착) 쌍마다 옮긴 **서로 다른 저자** — 같은 사람이 같은 쌍을 두 번 옮겨도(A→B→A→B · 논문 이동 뒤 같은 곳으로 확인) 1명.
 * 화면의 "N명"(사람 보기 카드·이동 그래프 굵기·프로필 프롬프트 요약·오간 사람 무리)은 이 수다 — 이동 건수가 아니다(11-16: OpenAI → Anthropic "8명"은 7명).
 * 결과 = 쌍(from → to 코드유닛 순)마다 authors(서로 다른 키, 첫 등장 순)·moves(그 쌍의 이동, 입력 순).
 */
export function moversByPair<M extends { fromId: string; toId: string }>(
  moves: readonly M[], authorKey: (m: M) => string,
): { fromId: string; toId: string; authors: string[]; moves: M[] }[] {
  const agg = new Map<string, { fromId: string; toId: string; seen: Set<string>; authors: string[]; moves: M[] }>();
  for (const m of moves) {
    if (m.fromId === m.toId) continue;
    const key = `${m.fromId}\u0000${m.toId}`;
    const e = agg.get(key) ?? { fromId: m.fromId, toId: m.toId, seen: new Set<string>(), authors: [], moves: [] };
    const who = authorKey(m);
    if (!e.seen.has(who)) { e.seen.add(who); e.authors.push(who); }
    e.moves.push(m);
    agg.set(key, e);
  }
  return [...agg.values()]
    .sort((a, b) => cmpStr(a.fromId, b.fromId) || cmpStr(a.toId, b.toId))
    .map(({ fromId, toId, authors: who, moves: ms }) => ({ fromId, toId, authors: who, moves: ms }));
}

/**
 * 한 기관의 유입·유출(기관 페이지 ⑧ · 기관 프로필 프롬프트) — 접기 none 이동에서 고른다(입력 순서 유지).
 * 산하를 둔 계열 맨 위(family.isParent)면 **계열 단위**: 도착(유입)·출발(유출)이 구성원이고 반대편이 계열 밖인 이동만 —
 * 같은 계열 안의 이동은 그 계열의 유입·유출이 아니다(Google Research → Google은 Google 페이지의 유입이 아니다). 반대편은 접지 않은
 * 기관 그대로 둔다(Meta AI (FAIR)를 Meta로 뭉개지 않는다). 그 밖의 기관(잎·산하 없는 맨 위)은 그 기관 자신 — 산하 기관 페이지에서는
 * 같은 계열의 다른 부서에서 온 것도 유입이다(positions.ts institution 단계 옮김의 sameFamily와 같은 판단).
 */
export function flowsOf(
  moves: readonly InstitutionMove[], institutionId: string, family: Pick<InstitutionFamily, "isParent" | "membersOf">,
): { inbound: InstitutionMove[]; outbound: InstitutionMove[] } {
  const own = new Set(family.isParent(institutionId) ? family.membersOf(institutionId) : [institutionId]);
  return {
    inbound: moves.filter((m) => own.has(m.toId) && !own.has(m.fromId)),
    outbound: moves.filter((m) => own.has(m.fromId) && !own.has(m.toId)),
  };
}

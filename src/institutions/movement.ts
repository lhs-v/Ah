/**
 * 저자↔기관 이동 한 규칙(기관 스펙 §7 institutionMovements · §15.6 — D1 세 목적 중 "이동 네트워크"의 결정론 재료).
 * 저자의 **칸 열**과 이동을 세우는 곳은 여기 하나다. 소비처는 옵션만 고른다 — 열을 따로 세우지 않는다(11-16 감사: 스포트라이트가 같은
 * 열을 따로 다시 세웠고, 사람 보기·프로필 프롬프트는 이동 건수를 사람 수로 셌다).
 *   소비처                           접기             꼬리   그 위의 규칙
 *   기관 페이지 유입·유출(⑧)          none             포함   flowsOf — 산하를 둔 계열 맨 위면 계열 단위(같은 계열 안의 이동은 그 계열의 유입·유출이 아니다)
 *   기관 프로필 프롬프트              none             포함   flowsOf(기관 페이지와 같은 행) · 상대 기관별 사람 수 = moversByPair
 *   /institutions 이동 그래프          none | family    포함   "상위로 접기" 토글이 둘을 고른다 · 간선 굵기 = 쌍마다 서로 다른 저자
 *   사람 보기 선(entity-map)           none             포함   build가 끝점을 노드 접기(계열 맨 위)로 접는다 — family 열과 같은 이동 · 사람 수 = moversByPair
 *   스포트라이트 "기관을 옮긴 저자"    family           없음   서재 2편 이상 · 도착이 열 끝 2칸 이상 · 왕복 아님(discovery.ts — 같은 열을 읽는다)
 * 칸:
 *   - 논문 칸 = paper_authors.affiliation(= affiliations[0] — 그 논문 첫 쪽에 그 저자로 적힌 첫 소속, §15.1) → 별칭 원장 → 흡수처 해소.
 *     **첫 소속만 읽는 것은 의도다**(기관 후속 ⑤ 리뷰 m3): 이동은 주 소속 궤적이라 겸직의 둘째 소속은 세지 않는다(링크·저자 수는 배열 전부).
 *     미접힘 소속·연도 없는 논문(yearStr null)은 열에서 빠진다(자리를 정할 수 없다).
 *   - 순서 = publication_date **전체**(코드유닛 — YYYY-MM-DD라 곧 날짜순, "2022"처럼 연도뿐인 값은 그해 맨 앞) → 같은 날이면 제목 →
 *     논문 id(결정론). 전엔 연도 → 제목이라 같은 해 안에서 제목 알파벳순이 시간을 이겼다(11-16 실DB: 출발이 도착보다 늦은 이동 15건 —
 *     Amanda Askell "Anthropic → OpenAI 2022"는 12월 "Constitutional AI"가 3월 "Training language models…" 앞에 선 것이었다).
 *   - 꼬리 = authors.current_affiliation(LLM 확인 현 소속 — 날짜 없음 = "현재")을 열 끝 한 칸으로. S2 프로필(authors.s2_affiliations)과
 *     첫 쪽 now_at 각주는 쓰지 않는다(§15.1 — now_at은 논문 페이지 "지금" 줄의 재료뿐).
 *   - 접기 "family" = 칸을 계열 맨 위(family.ts topOf)로 바꾼 뒤 인접 쌍을 잡는다 — 같은 계열 안의 부서 이동(Google Research →
 *     Google DeepMind)은 이동이 아니다. 끝점만 접고 같은 쌍을 지우는 것과 결과가 같다(접힌 두 칸이 다르면 원래 두 칸도 다르다).
 * 이동 = 열의 **인접 서로 다른 기관 쌍**. 출발·도착 칸의 발행일을 둘 다 싣는다(fromDate·toDate — 꼬리 도착은 toDate null, year = 도착 연도).
 * 합병(merged_into)은 이동으로 세지 않는다(D3 — 흡수처 해소). 저자 순서 = slug asc(결정론).
 */
import { eq, isNotNull } from "drizzle-orm";
import { authors, paperAuthors, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { aliasKey, loadAliasMap, loadInstitutionsById, type InstitutionPreload } from "./rebuild";
import { institutionFamily, type InstitutionFamily } from "./family";
import { cmpStr } from "@/lib/cmp";
import { yearStr } from "@/lib/year";

export type MoveFold = "none" | "family";
/** 소비처가 고르는 두 칸 — 기본값이 없다(머리주석 표 — 화면마다 명시한다). */
export type MoveOptions = { fold: MoveFold; tail: boolean };

export type MoveCell = {
  instId: string;
  /** 논문 칸 = 그 논문 publication_date 원문 · 꼬리 = null */
  date: string | null;
  /** 논문 칸 = 그 논문 · 꼬리 = null */
  paperId: string | null;
  title: string;
  source: "paper" | "current";
};
export type AuthorColumn = { authorId: string; authorSlug: string; authorName: string; cells: MoveCell[] };

export type InstitutionMove = {
  authorId: string; authorSlug: string; authorName: string;
  fromId: string; toId: string;
  /** 출발 칸(그 기관으로 적힌 마지막 논문)의 발행일 — 꼬리는 열 끝 한 칸뿐이라 출발 칸은 늘 논문 칸이다. */
  fromDate: string;
  /** 도착 칸 논문의 발행일 · 꼬리 도착은 null */
  toDate: string | null;
  /** 도착 연도(yearStr(toDate)) — 표·카드·키가 읽는 칸 · 꼬리 도착은 null */
  year: string | null;
  /** 도착 칸의 원천 — paper = 그 논문 첫 쪽 소속 · current = LLM 확인 현 소속 꼬리 */
  source: "paper" | "current";
};

/**
 * 칸 하나의 재료 — **날짜가 있는 관측**(어느 원천이든 기관 id·날짜로 정규화해 넘긴다). 지금 원천은 첫 쪽 소속 하나다(loadAuthorColumns가
 * paper_authors ⋈ papers에서 만든다). 날짜 붙은 저자 관측 같은 원천이 늘면 같은 형상으로 이 목록에 보태면 된다 — 정렬·꼬리·이동 규칙은 그대로다.
 *   date = 그 관측의 날짜(발행일 원문 — YYYY-MM-DD, 연도뿐인 값 허용) · paperId·title = 근거 논문(없으면 null·"").
 */
export type DatedCell = { authorId: string; instId: string; date: string; paperId: string | null; title: string };
/** 열 머리 — 저자 한 명과 꼬리 재료(현재 소속이 원장으로 접힌 기관 id — 없으면 null). */
export type ColumnAuthor = { id: string; slug: string; name: string; currentInstId: string | null };

/** 칸 정렬 — 날짜 전체 → 제목 → 논문 id(머리주석). 꼬리는 정렬 밖(열 끝). */
const byDateThenTitle = (x: MoveCell, y: MoveCell): number =>
  cmpStr(x.date ?? "", y.date ?? "") || cmpStr(x.title, y.title) || cmpStr(x.paperId ?? "", y.paperId ?? "");

/**
 * 칸 열 세우기(순수) — **칸을 세우는 곳은 이 함수 하나다**. 날짜 있는 칸을 저자별로 모아 정렬하고, opts.tail이면 꼬리(currentInstId)를
 * 열 끝 한 칸으로 붙인다. 날짜가 형식 밖(앞 4자리가 숫자가 아님 — yearStr null)인 칸은 자리를 정할 수 없어 버린다. 칸이 하나도 없는
 * 저자는 빠진다. 저자 순서는 authorRows 순서 그대로(loadAuthorColumns는 slug asc로 읽는다). 접기 전 열이다 — family는 foldColumns.
 */
export function buildAuthorColumns(cells: readonly DatedCell[], authorRows: readonly ColumnAuthor[], opts: { tail: boolean }): AuthorColumn[] {
  const byAuthor = new Map<string, MoveCell[]>();
  for (const c of cells) {
    if (!yearStr(c.date)) continue;
    const arr = byAuthor.get(c.authorId) ?? [];
    arr.push({ instId: c.instId, date: c.date, paperId: c.paperId, title: c.title, source: "paper" });
    byAuthor.set(c.authorId, arr);
  }
  const out: AuthorColumn[] = [];
  for (const a of authorRows) {
    const column = (byAuthor.get(a.id) ?? []).sort(byDateThenTitle);
    if (opts.tail && a.currentInstId) column.push({ instId: a.currentInstId, date: null, paperId: null, title: "", source: "current" });
    if (column.length > 0) out.push({ authorId: a.id, authorSlug: a.slug, authorName: a.name, cells: column });
  }
  return out;
}

/** 접기 "family" — 칸의 기관을 계열 맨 위로(순서·칸 수 그대로 — 열 끝의 연속 칸 수를 세는 스포트라이트가 같은 열을 본다). */
export function foldColumns(columns: readonly AuthorColumn[], family: Pick<InstitutionFamily, "topOf">): AuthorColumn[] {
  return columns.map((c) => ({ ...c, cells: c.cells.map((cell) => ({ ...cell, instId: family.topOf(cell.instId) })) }));
}

/** pre: 같은 요청에서 이미 읽은 별칭 맵·기관 전량을 넘기면 다시 읽지 않는다(InstitutionPreload — 결과 동일). 기관 전량은 family 접기에만 쓴다. */
export async function loadAuthorColumns(db: Db, opts: MoveOptions, pre?: InstitutionPreload): Promise<AuthorColumn[]> {
  const insts = opts.fold === "family" ? pre?.insts ?? (await loadInstitutionsById(db)) : pre?.insts;
  const aliasMap = pre?.aliasMap ?? (await loadAliasMap(db, insts));
  const rows = await db
    .select({ authorId: paperAuthors.authorId, paperId: paperAuthors.paperId, affiliation: paperAuthors.affiliation, publicationDate: papers.publicationDate, title: papers.title })
    .from(paperAuthors)
    .innerJoin(papers, eq(papers.id, paperAuthors.paperId))
    .where(isNotNull(paperAuthors.affiliation));
  // 첫 쪽 소속 → 날짜 있는 칸(별칭 원장으로 접히고 발행일이 있는 행만). 미접힘·날짜 없음은 칸이 아니다.
  const cells: DatedCell[] = [];
  for (const r of rows) {
    const instId = r.affiliation == null ? undefined : aliasMap.get(aliasKey(r.affiliation));
    if (instId && r.publicationDate != null) cells.push({ authorId: r.authorId, instId, date: r.publicationDate, paperId: r.paperId, title: r.title ?? "" });
  }
  const authorRows: ColumnAuthor[] = (await db
    .select({ id: authors.id, slug: authors.slug, name: authors.name, currentAffiliation: authors.currentAffiliation })
    .from(authors)
    .orderBy(authors.slug))
    .map((a) => ({ id: a.id, slug: a.slug, name: a.name, currentInstId: a.currentAffiliation ? aliasMap.get(aliasKey(a.currentAffiliation)) ?? null : null }));
  const columns = buildAuthorColumns(cells, authorRows, { tail: opts.tail });
  return opts.fold === "family" ? foldColumns(columns, institutionFamily(insts!)) : columns;
}

/** 열 → 이동(인접 서로 다른 기관 쌍). 순서 = 열 순서(저자 slug asc) → 열 안 순서. */
export function movesOf(columns: readonly AuthorColumn[]): InstitutionMove[] {
  const moves: InstitutionMove[] = [];
  for (const c of columns) {
    for (let i = 1; i < c.cells.length; i++) {
      const prev = c.cells[i - 1];
      const next = c.cells[i];
      if (prev.instId === next.instId) continue;
      moves.push({
        authorId: c.authorId, authorSlug: c.authorSlug, authorName: c.authorName,
        fromId: prev.instId, toId: next.instId,
        fromDate: prev.date ?? "", toDate: next.date, year: yearStr(next.date), source: next.source,
      });
    }
  }
  return moves;
}

export async function institutionMovements(db: Db, opts: MoveOptions, pre?: InstitutionPreload): Promise<InstitutionMove[]> {
  return movesOf(await loadAuthorColumns(db, opts, pre));
}

/**
 * (출발, 도착) 쌍마다 옮긴 **서로 다른 저자** — 같은 사람이 같은 쌍을 두 번 옮겨도(A→B→A→B · 논문 이동 뒤 같은 곳으로 꼬리) 1명.
 * 화면의 "N명"(사람 보기 카드·이동 그래프 굵기·프로필 프롬프트 요약)은 이 수다 — 이동 건수가 아니다(11-16: OpenAI → Anthropic "8명"은 7명).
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
 * 같은 계열의 다른 부서에서 온 것도 유입이다(전과 같다).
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

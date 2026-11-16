/**
 * 저자↔기관 이동 한 규칙(기관 스펙 §7 institutionMovements · §15.6 · §16 — D1 세 목적 중 "이동 네트워크"의 결정론 재료).
 * 저자의 **칸 열**과 이동을 세우는 곳은 여기 하나다. 소비처는 옵션만 고른다 — 열을 따로 세우지 않는다(11-16 감사: 스포트라이트가 같은
 * 열을 따로 다시 세웠고, 사람 보기·프로필 프롬프트는 이동 건수를 사람 수로 셌다).
 *   소비처                           접기             꼬리   그 위의 규칙
 *   기관 페이지 유입·유출(⑧)          none             포함   flowsOf — 산하를 둔 계열 맨 위면 계열 단위(같은 계열 안의 이동은 그 계열의 유입·유출이 아니다)
 *   기관 프로필 프롬프트              none             포함   flowsOf(기관 페이지와 같은 행) · 상대 기관별 사람 수 = moversByPair
 *   /institutions 이동 그래프          none | family    포함   "상위로 접기" 토글이 둘을 고른다 · 간선 굵기 = 쌍마다 서로 다른 저자 · 이름은 글로(호버 전용 아님)
 *   사람 보기 선(entity-map)           none             포함   build가 끝점을 노드 접기(계열 맨 위)로 접는다 — family 열과 같은 이동 · 사람 수 = moversByPair
 *   사람 보기 `오간 사람` 렌즈          family           포함   entity-map/moves.ts — 무리(해마다 | 쌍마다)·사람마다 두 끝의 근거(movesWithRuns)·함께 적힘(coListingsOf)
 *   스포트라이트 "기관을 옮긴 저자"    family           없음   서재 2편 이상 · 도착이 열 끝 2칸 이상 · 왕복 아님(discovery.ts — 같은 열을 읽는다)
 * 칸 — 원천 셋(basis = 그 칸의 날짜가 무엇의 날짜인가 — 화면 말 "첫 쪽 · v9 첫 쪽 · 각주 · 확인"의 재료):
 *   - 논문 칸(paper · first_page) = paper_authors.affiliation(= affiliations[0] — 그 논문 첫 쪽에 그 저자로 적힌 첫 소속, §15.1) → 별칭 원장 →
 *     흡수처 해소. 날짜 = 발행일. **첫 소속만 읽는 것은 의도다**(기관 후속 ⑤ 리뷰 m3): 이동은 주 소속 궤적이라 겸직의 둘째 소속은 세지
 *     않는다(링크·저자 수는 배열 전부). 미접힘 소속·연도 없는 논문(yearStr null)은 열에서 빠진다(자리를 정할 수 없다).
 *   - 관찰 칸(observation) = entity_relations의 논문 출처 관찰(relations.ts loadAuthorObservations — §16):
 *       · 뒤 판 첫 쪽(paper_version · later_page) — 날짜 = 그 판의 날짜. 칸의 기관 = 그 쪽에서 그 저자의 **주 소속**(근거 samePage의 첫 이름).
 *         **함께 적힘 규칙**(sources §4-1 권고 — 사용자 확인 대기): 이동은 주 소속이 바뀐 때만이다. 관찰한 이름(observedId)이 그 쪽의 주
 *         소속이 아니면 이전 기관과 함께 적힌 것이라 이동이 아니고 곁말로 남는다(coListingsOf — Adam v9 Kingma "University of Amsterdam,
 *         OpenAI": 칸은 Amsterdam, OpenAI는 함께 적힘). 뒤 판이 새 기관을 앞에 적었으면 그 칸이 이동의 도착이다(이전 기관이 같은 쪽에 남았으면
 *         그 이동의 coListed). samePage가 없는 옛 관찰(근거 백필 전 — scripts/backfill-observation-evidence.ts)은 주 소속을 몰라 칸이 아니다.
 *       · 각주(now_at · footnote) — "Now at X": 날짜 = 그 쪽 판의 날짜(판이 없는 쪽이면 그 논문 발행일), 칸의 기관 = X.
 *     관찰의 이름도 별칭 원장으로 접는다(논문 칸과 같다 — 미접힘이면 칸이 아니다).
 *   - 꼬리(current · confirmed) = authors.current_affiliation(relations.ts가 author_verify|user 관찰의 최신으로 세우는 캐시) → 원장. 날짜 =
 *     그 값을 적은 서 있는 관찰 중 최신의 valid_from(검증기·사람이 "이날 여기"라고 확인한 날). 같은 값의 관찰이 없으면(관계 행이 생기기 전의
 *     옛 값) 날짜가 없다. S2 프로필(authors.s2_affiliations)은 쓰지 않는다(날짜 없는 저자 입력값 — §14).
 *   - 순서 = 날짜 전체(코드유닛 — YYYY-MM-DD라 곧 날짜순, "2022"처럼 연도뿐인 값은 그해 맨 앞) → 같은 날이면 꼬리가 뒤 → 제목 → 논문 id →
 *     원천(같은 논문이면 논문 칸이 관찰 칸 앞 — 같은 쪽의 각주가 그 논문의 첫 쪽 소속보다 앞서지 않게). 날짜 없는 꼬리는 열 끝(전과 같다).
 *     날짜 있는 꼬리도 날짜 자리에 선다 — 확인한 날 뒤에 나온 논문이 다른 기관을 적었으면 그 논문이 뒤다(두 날짜가 거꾸로 선 "사이"를 쓰지 않게).
 *     전엔 연도 → 제목이라 같은 해 안에서 제목 알파벳순이 시간을 이겼다(11-16 실DB: 출발이 도착보다 늦은 이동 15건 — Amanda Askell
 *     "Anthropic → OpenAI 2022"는 12월 "Constitutional AI"가 3월 "Training language models…" 앞에 선 것이었다).
 *   - 접기 "family" = 칸을 계열 맨 위(family.ts topOf)로 바꾼 뒤 인접 쌍을 잡는다(alongside·observedId도 같이 접는다 — ownId는 접기 전 기관).
 *     같은 계열 안의 부서 이동(Google Research → Google DeepMind)은 이동이 아니다. 끝점만 접고 같은 쌍을 지우는 것과 결과가 같다.
 * 이동 = 열의 **인접 서로 다른 기관 쌍**. 옮긴 날은 모른다 — 출발 칸(출발 기관의 마지막 근거)과 도착 칸(도착 기관의 첫 근거)을 둘 다 싣고
 * (fromCell·toCell — 날짜·무엇의 날짜인가·논문·판, fromDate·toDate는 그 날짜), 화면은 "두 날짜 사이"로 쓴다. 꼬리 도착이 날짜 없는 옛 값이면
 * toDate null. 합병(merged_into)은 이동으로 세지 않는다(D3 — 흡수처 해소). 저자 순서 = slug asc(결정론).
 */
import { eq, inArray, isNotNull } from "drizzle-orm";
import { authors, paperAuthors, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { aliasKey, loadAliasMap, loadInstitutionsById, type InstitutionPreload } from "./rebuild";
import { institutionFamily, type InstitutionFamily } from "./family";
import { CURRENT_AFFILIATION_SOURCES, loadAuthorObservations, observationSamePage, type AuthorObservation } from "./relations";
import { cmpStr } from "@/lib/cmp";
import { yearStr } from "@/lib/year";

export type MoveFold = "none" | "family";
/** 소비처가 고르는 두 칸 — 기본값이 없다(머리주석 표 — 화면마다 명시한다). */
export type MoveOptions = { fold: MoveFold; tail: boolean };

/** 칸의 원천 — paper(논문 당시 첫 쪽) · observation(뒤 판 첫 쪽·각주 — entity_relations 논문 출처 관찰) · current(현 소속 꼬리). */
export type CellSource = "paper" | "observation" | "current";
/** 칸의 날짜가 무엇의 날짜인가 — first_page(그 논문 첫 쪽 · 발행일) · later_page(뒤 판 첫 쪽 · 그 판의 날짜) · footnote(첫 쪽 "Now at"
 *  각주 · 그 쪽 판의 날짜) · confirmed(현 소속 확인 · 확인한 날). */
export type CellBasis = "first_page" | "later_page" | "footnote" | "confirmed";

export type MoveCell = {
  /** 이 칸의 기관(주 소속) — family 접기면 계열 맨 위 */
  instId: string;
  /** 접기 전 기관(none이면 instId와 같다) — 화면의 기관 페이지 링크 */
  ownId: string;
  /** 논문 칸 = 발행일 원문 · 관찰 칸 = 그 쪽의 날짜 · 꼬리 = 확인한 날(모르면 null — 그때만 null) */
  date: string | null;
  /** 논문·관찰 칸 = 그 논문 · 꼬리 = null */
  paperId: string | null;
  title: string;
  source: CellSource;
  basis: CellBasis;
  /** 판("v9") — 관찰 칸만(스탬프 없는 쪽의 각주는 null) · 그 밖은 null */
  version: string | null;
  /** 같은 쪽에 그 저자로 함께 적힌 다른 기관(instId와 같은 접기 · instId 제외 · 쪽 순서) — 뒤 판 관찰만, 그 밖은 [] */
  alongside: string[];
  /** 관찰 칸 — 그 관찰이 본 이름의 기관(같은 접기 · 원장에 없으면 null). instId와 다르면 그 쪽에 함께 적힌 기관이다 · 그 밖은 null */
  observedId: string | null;
  /** 관찰 칸 — 적힌 이름 그대로 · 그 밖은 null */
  raw: string | null;
};
export type AuthorColumn = { authorId: string; authorSlug: string; authorName: string; cells: MoveCell[] };

export type InstitutionMove = {
  authorId: string; authorSlug: string; authorName: string;
  fromId: string; toId: string;
  /** 출발 칸(출발 기관의 마지막 근거)의 날짜 — 날짜 없는 꼬리는 열 끝이라 출발 칸이 되지 못한다(늘 있다). */
  fromDate: string;
  /** 도착 칸(도착 기관의 첫 근거)의 날짜 · 날짜 없는 옛 꼬리 도착은 null */
  toDate: string | null;
  /** 도착 연도(yearStr(toDate)) — 표·카드·키가 읽는 칸 · toDate null이면 null */
  year: string | null;
  /** 도착 칸의 원천 */
  source: CellSource;
  /** 두 끝의 칸 — 날짜가 무엇의 날짜인가·논문·판(화면의 "두 날짜 사이"와 근거 낱말) */
  fromCell: MoveCell; toCell: MoveCell;
  /** 함께 적힘 — 도착 칸의 쪽에 출발 기관이(또는 출발 칸의 쪽에 도착 기관이) 함께 적혔다: 주 소속은 바뀌었지만 이전 기관이 같은 쪽에 남았다 */
  coListed: boolean;
};

/**
 * 칸 하나의 재료 — **날짜가 있는 관측**(어느 원천이든 기관 id·날짜로 정규화해 넘긴다). loadAuthorColumns가 첫 쪽 소속(paper_authors ⋈ papers)과
 * 논문 출처 관찰(observationCells)에서 만든다. source가 없으면 논문 칸(첫 쪽).
 *   date = 그 관측의 날짜(YYYY-MM-DD, 연도뿐인 값 허용) · paperId·title = 근거 논문(없으면 null·"").
 */
export type DatedCell = {
  authorId: string; instId: string; date: string; paperId: string | null; title: string;
  source?: "paper" | "observation";
  basis?: Exclude<CellBasis, "confirmed">;
  version?: string | null;
  alongside?: readonly string[];
  observedId?: string | null;
  raw?: string | null;
};
/** 열 머리 — 저자 한 명과 꼬리 재료(현재 소속이 원장으로 접힌 기관 id — 없으면 null · 확인한 날 — 모르면 null·생략). */
export type ColumnAuthor = { id: string; slug: string; name: string; currentInstId: string | null; currentDate?: string | null };

const SOURCE_RANK: Record<CellSource, number> = { paper: 0, observation: 1, current: 2 };
/** 칸 정렬 — 날짜 없는 칸(옛 꼬리)은 맨 뒤 · 날짜 전체 → 같은 날이면 꼬리가 뒤 → 제목 → 논문 id → 원천(머리주석). */
const byCellOrder = (x: MoveCell, y: MoveCell): number =>
  Number(x.date == null) - Number(y.date == null)
  || cmpStr(x.date ?? "", y.date ?? "")
  || Number(x.source === "current") - Number(y.source === "current")
  || cmpStr(x.title, y.title) || cmpStr(x.paperId ?? "", y.paperId ?? "")
  || SOURCE_RANK[x.source] - SOURCE_RANK[y.source];

const uniqueExcept = (ids: readonly string[], except: string): string[] => [...new Set(ids.filter((id) => id !== except))];

/**
 * 칸 열 세우기(순수) — **칸을 세우는 곳은 이 함수 하나다**. 날짜 있는 칸을 저자별로 모아 정렬하고, opts.tail이면 꼬리(currentInstId ·
 * currentDate)를 한 칸 보탠다(날짜가 있으면 그 날짜 자리, 없으면 열 끝). 날짜가 형식 밖(앞 4자리가 숫자가 아님 — yearStr null)인 칸은 자리를
 * 정할 수 없어 버린다(꼬리의 형식 밖 날짜는 날짜 없음으로 친다). 칸이 하나도 없는 저자는 빠진다. 저자 순서는 authorRows 순서 그대로
 * (loadAuthorColumns는 slug asc로 읽는다). 접기 전 열이다 — family는 foldColumns.
 */
export function buildAuthorColumns(cells: readonly DatedCell[], authorRows: readonly ColumnAuthor[], opts: { tail: boolean }): AuthorColumn[] {
  const byAuthor = new Map<string, MoveCell[]>();
  for (const c of cells) {
    if (!yearStr(c.date)) continue;
    const source = c.source ?? "paper";
    const arr = byAuthor.get(c.authorId) ?? [];
    arr.push({
      instId: c.instId, ownId: c.instId, date: c.date, paperId: c.paperId, title: c.title, source,
      basis: c.basis ?? (source === "paper" ? "first_page" : "later_page"),
      version: source === "observation" ? c.version ?? null : null,
      alongside: uniqueExcept(c.alongside ?? [], c.instId),
      observedId: source === "observation" ? c.observedId ?? null : null,
      raw: source === "observation" ? c.raw ?? null : null,
    });
    byAuthor.set(c.authorId, arr);
  }
  const out: AuthorColumn[] = [];
  for (const a of authorRows) {
    const column = [...(byAuthor.get(a.id) ?? [])];
    if (opts.tail && a.currentInstId) {
      const date = a.currentDate != null && yearStr(a.currentDate) ? a.currentDate : null;
      column.push({
        instId: a.currentInstId, ownId: a.currentInstId, date, paperId: null, title: "", source: "current", basis: "confirmed",
        version: null, alongside: [], observedId: null, raw: null,
      });
    }
    column.sort(byCellOrder);
    if (column.length > 0) out.push({ authorId: a.id, authorSlug: a.slug, authorName: a.name, cells: column });
  }
  return out;
}

/** 접기 "family" — 칸의 기관을 계열 맨 위로(순서·칸 수 그대로 — 열 끝의 연속 칸 수를 세는 스포트라이트가 같은 열을 본다). ownId는 그대로. */
export function foldColumns(columns: readonly AuthorColumn[], family: Pick<InstitutionFamily, "topOf">): AuthorColumn[] {
  return columns.map((c) => ({
    ...c,
    cells: c.cells.map((cell) => {
      const instId = family.topOf(cell.instId);
      return {
        ...cell, instId,
        alongside: uniqueExcept(cell.alongside.map((id) => family.topOf(id)), instId),
        observedId: cell.observedId == null ? null : family.topOf(cell.observedId),
      };
    }),
  }));
}

/** 관찰을 칸으로 볼 때 필요한 것 — relations.ts AuthorObservation의 칸 일부(테스트가 손으로 만든다). */
export type ObservationLike = Pick<AuthorObservation, "authorId" | "raw" | "validFrom" | "source" | "paperId" | "paperVersion" | "evidence">;

/**
 * 논문 출처 관찰 → 관찰 칸(순수 — 머리주석 "관찰 칸"). fold = 표기 → 기관 id(별칭 원장 — 없으면 undefined) · paperOf = 근거 논문의 제목·발행일.
 * 칸이 되지 못한 관찰은 skipped에 센다: noSamePage(뒤 판 관찰인데 근거 samePage가 없다 — 주 소속을 모른다) · unfolded(주 소속·각주 이름이
 * 원장에 없다) · undated(날짜를 정할 수 없다). 현 소속 출처(author_verify·user)는 칸이 아니다(꼬리의 날짜 — confirmedDateOf).
 */
export function observationCells(
  observations: readonly ObservationLike[],
  fold: (raw: string) => string | undefined,
  paperOf: (paperId: string) => { title: string | null; publicationDate: string | null } | undefined,
): { cells: DatedCell[]; skipped: { noSamePage: number; unfolded: number; undated: number } } {
  const cells: DatedCell[] = [];
  const skipped = { noSamePage: 0, unfolded: 0, undated: 0 };
  for (const o of observations) {
    if (o.paperId == null || (o.source !== "paper_version" && o.source !== "now_at")) continue;
    const paper = paperOf(o.paperId);
    const title = paper?.title ?? "";
    if (o.source === "paper_version") {
      const samePage = observationSamePage(o.evidence);
      if (samePage == null) { skipped.noSamePage++; continue; }
      const instId = fold(samePage[0]);
      if (instId == null) { skipped.unfolded++; continue; }
      if (o.validFrom == null || !yearStr(o.validFrom)) { skipped.undated++; continue; }
      cells.push({
        authorId: o.authorId, instId, date: o.validFrom, paperId: o.paperId, title, source: "observation", basis: "later_page",
        version: o.paperVersion, alongside: samePage.slice(1).flatMap((n) => { const id = fold(n); return id ? [id] : []; }),
        observedId: fold(o.raw) ?? null, raw: o.raw,
      });
      continue;
    }
    const instId = fold(o.raw);
    if (instId == null) { skipped.unfolded++; continue; }
    const date = o.validFrom ?? paper?.publicationDate ?? null; // 스탬프 없는 쪽의 각주 — 그 쪽 = 그 논문(발행일)
    if (date == null || !yearStr(date)) { skipped.undated++; continue; }
    cells.push({
      authorId: o.authorId, instId, date, paperId: o.paperId, title, source: "observation", basis: "footnote",
      version: o.paperVersion, alongside: [], observedId: instId, raw: o.raw,
    });
  }
  return { cells, skipped };
}

/**
 * 꼬리의 날짜 — 그 저자의 서 있는 현 소속 관찰(author_verify·user) 중 값이 current(trim)와 같은 것의 최신 valid_from(relations.ts 캐시와 같은
 * 순서: valid_from 내림 · 모름은 맨 뒤 → 적은 시각 내림). 같은 값의 관찰이 없거나 날짜를 모르면 null. observations는 그 저자의 것만 넘겨도 된다.
 */
export function confirmedDateOf(observations: readonly Pick<AuthorObservation, "authorId" | "raw" | "validFrom" | "source" | "createdAt">[], authorId: string, current: string): string | null {
  const want = current.trim();
  let best: { validFrom: string | null; createdAt: number } | null = null;
  for (const o of observations) {
    if (o.authorId !== authorId || !(CURRENT_AFFILIATION_SOURCES as readonly string[]).includes(o.source) || o.raw.trim() !== want) continue;
    const at = o.createdAt.getTime();
    const better = best == null
      || (o.validFrom != null && (best.validFrom == null || o.validFrom > best.validFrom))
      || (o.validFrom === best.validFrom && at > best.createdAt);
    if (better) best = { validFrom: o.validFrom, createdAt: at };
  }
  return best?.validFrom ?? null;
}

/** 관찰 읽기 한 번에 넘기는 저자 id 수(postgres 바인드 인자 상한 65,535보다 넉넉히 작게). */
const OBSERVATION_CHUNK = 5000;

/** pre: 같은 요청에서 이미 읽은 별칭 맵·기관 전량을 넘기면 다시 읽지 않는다(InstitutionPreload — 결과 동일). 기관 전량은 family 접기에만 쓴다. */
export async function loadAuthorColumns(db: Db, opts: MoveOptions, pre?: InstitutionPreload): Promise<AuthorColumn[]> {
  const insts = opts.fold === "family" ? pre?.insts ?? (await loadInstitutionsById(db)) : pre?.insts;
  const aliasMap = pre?.aliasMap ?? (await loadAliasMap(db, insts));
  const fold = (raw: string): string | undefined => (raw.trim() === "" ? undefined : aliasMap.get(aliasKey(raw)));
  const rows = await db
    .select({ authorId: paperAuthors.authorId, paperId: paperAuthors.paperId, affiliation: paperAuthors.affiliation, publicationDate: papers.publicationDate, title: papers.title })
    .from(paperAuthors)
    .innerJoin(papers, eq(papers.id, paperAuthors.paperId))
    .where(isNotNull(paperAuthors.affiliation));
  // 첫 쪽 소속 → 날짜 있는 칸(별칭 원장으로 접히고 발행일이 있는 행만). 미접힘·날짜 없음은 칸이 아니다.
  const cells: DatedCell[] = [];
  for (const r of rows) {
    const instId = r.affiliation == null ? undefined : fold(r.affiliation);
    if (instId && r.publicationDate != null) cells.push({ authorId: r.authorId, instId, date: r.publicationDate, paperId: r.paperId, title: r.title ?? "" });
  }
  const authorList = await db
    .select({ id: authors.id, slug: authors.slug, name: authors.name, currentAffiliation: authors.currentAffiliation })
    .from(authors)
    .orderBy(authors.slug);
  // 날짜 붙은 저자 관찰(relations.ts 읽기 — 서 있는 것만): 논문 출처 관찰은 칸, 현 소속 관찰은 꼬리의 날짜. 저자 id는 묶음으로 나눠 묻는다
  // (한 문장의 바인드 인자 상한 — 순서는 칸 정렬·confirmedDateOf가 정하므로 묶음 사이 순서는 상관없다).
  const observations: AuthorObservation[] = [];
  for (let i = 0; i < authorList.length; i += OBSERVATION_CHUNK) {
    observations.push(...(await loadAuthorObservations(db, authorList.slice(i, i + OBSERVATION_CHUNK).map((a) => a.id))));
  }
  const obsPaperIds = [...new Set(observations.flatMap((o) => (o.paperId == null ? [] : [o.paperId])))];
  const paperMeta = new Map(obsPaperIds.length === 0 ? [] : (await db
    .select({ id: papers.id, title: papers.title, publicationDate: papers.publicationDate })
    .from(papers)
    .where(inArray(papers.id, obsPaperIds))).map((p) => [p.id, p] as const));
  cells.push(...observationCells(observations, fold, (id) => paperMeta.get(id)).cells);
  const byAuthor = new Map<string, AuthorObservation[]>();
  for (const o of observations) {
    if (!(CURRENT_AFFILIATION_SOURCES as readonly string[]).includes(o.source)) continue;
    byAuthor.set(o.authorId, [...(byAuthor.get(o.authorId) ?? []), o]);
  }
  const authorRows: ColumnAuthor[] = authorList.map((a) => {
    const currentInstId = a.currentAffiliation ? fold(a.currentAffiliation) ?? null : null;
    const own = byAuthor.get(a.id);
    return {
      id: a.id, slug: a.slug, name: a.name, currentInstId,
      currentDate: currentInstId && own ? confirmedDateOf(own, a.id, a.currentAffiliation!) : null,
    };
  });
  const columns = buildAuthorColumns(cells, authorRows, { tail: opts.tail });
  return opts.fold === "family" ? foldColumns(columns, institutionFamily(insts!)) : columns;
}

/** 이동 하나 + 그 두 끝의 무리(run) — 출발 기관으로 이어진 칸들(출발 칸으로 끝난다)과 도착 기관으로 이어진 칸들(도착 칸으로 시작한다). */
export type MoveWithRuns = { move: InstitutionMove; fromRun: MoveCell[]; toRun: MoveCell[] };

/** 한 열의 이동(인접 서로 다른 기관 쌍)과 두 끝의 무리 — movesOf가 이것을 쓴다(이동 판정은 이 함수 하나). */
export function movesWithRuns(c: AuthorColumn): MoveWithRuns[] {
  const out: MoveWithRuns[] = [];
  for (let i = 1; i < c.cells.length; i++) {
    const prev = c.cells[i - 1];
    const next = c.cells[i];
    if (prev.instId === next.instId) continue;
    let s = i - 1;
    while (s > 0 && c.cells[s - 1].instId === prev.instId) s--;
    let e = i;
    while (e + 1 < c.cells.length && c.cells[e + 1].instId === next.instId) e++;
    out.push({
      move: {
        authorId: c.authorId, authorSlug: c.authorSlug, authorName: c.authorName,
        fromId: prev.instId, toId: next.instId,
        fromDate: prev.date ?? "", toDate: next.date, year: yearStr(next.date), source: next.source,
        fromCell: prev, toCell: next,
        coListed: next.alongside.includes(prev.instId) || prev.alongside.includes(next.instId),
      },
      fromRun: c.cells.slice(s, i),
      toRun: c.cells.slice(i, e + 1),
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
 * (출발, 도착) 쌍마다 옮긴 **서로 다른 저자** — 같은 사람이 같은 쌍을 두 번 옮겨도(A→B→A→B · 논문 이동 뒤 같은 곳으로 꼬리) 1명.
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

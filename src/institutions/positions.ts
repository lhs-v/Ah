/**
 * 자리(position) 한 벌 — "사람 · 기관 · 때"를 세우는 곳은 이 모듈 하나다(기관 스펙 §16.6 · UX 감사 2026-11-16 방향 A "자리 줄"의 데이터 단위).
 * 감사(reports/institutions/2026-11-16-ux-audit/audit.md §3·§4)가 본 뿌리 셋을 여기서 고친다:
 *   ① 같은 사실을 소비처 여덟이 저마다 세웠다(Kingma의 Adam 뒤 소속이 화면마다 열두 모양) → 칸·자리·옮김을 여기서 한 번 세우고 소비처는 고르기만 한다.
 *   ② 근거 날짜(확인한 날)가 사건 날짜처럼 쓰였다(저자 검증 관찰이 모두 2026년 → `오간 사람 · 해마다`의 2026년 칸에 무리 31) → 확인은
 *      "그날 거기 있었다"는 as-of 사실이다. 시작 날짜가 없고 옮김의 해를 주지 않는다(해 모름 — transitionYear).
 *   ③ 과거 자리에 지금 이름이 붙었다(2020년 "Google Brain" 논문이 Google DeepMind로) → 칸·자리는 그때 이름(thenId)을 들고 지금 이름은 곁에 단다.
 *
 * 층(아래 절 순서):
 *   ① 칸 — 날짜 있는 근거 하나. 원천 넷(movement.ts에 있던 칸 빌더를 그대로 옮겼다 — 빌더는 한 벌이고 movement.ts는 같은 이름을 다시 내보낸다):
 *      · 논문 칸(paper · first_page) = 그 논문 v1 첫 쪽에 그 저자로 적힌 소속(paper_authors.affiliations — 첫 항목이 주 소속, 둘째부터는
 *        같은 쪽에 함께 적힌 기관) · 날짜 = 논문 날짜(paperDateOf — v1 첫 쪽 읽기면 그 판 날짜, 아니면 발행일).
 *      · 개정판 칸(observation · later_page) = 뒤 판 첫 쪽의 주 소속(근거 samePage 첫 이름 — 나머지는 함께 적힘) · 날짜 = 그 판의 날짜.
 *      · 각주 칸(observation · footnote) = "Now at X" · 날짜 = 그 쪽 판의 날짜(판 없는 쪽이면 그 논문 발행일).
 *      · 확인 칸(current · confirmed) = 현 소속(authors.current_affiliation — 서 있는 author_verify|user 관찰 중 최신의 캐시) · 날짜 = 그 값을
 *        적은 관찰의 날짜(확인한 날). as-of 사실이다: "그날 거기 있었다"이지 "그날 왔다"가 아니다. 저자마다 하나(최신 확인)뿐이다.
 *      이름은 별칭 원장으로 접는다 — instId·ownId = 지금 그 기관(흡수 사슬 끝), thenId = 그때 이름(thenInstitution). 칸 열 = 날짜 전체 →
 *      같은 날이면 확인이 뒤 → 제목 → 논문 id → 원천(같은 논문은 논문 칸이 관찰 칸 앞) · 날짜 없는 확인만 열 끝.
 *   ② 자리 — 칸 열에서 같은 기관이 이어진 토막(segmentCells — movement.ts 이동 판정과 같은 자리). 단계 둘: institution(지금 그 기관 — 흡수
 *      해소, 산하 기관 페이지의 단위) · family(계열 맨 위 — 사람 단위 화면의 단위). 자리마다 그때 이름 토막(names — 흡수 전 이름과 흡수처
 *      이름이 한 자리 안에서 갈리면 둘), 처음·마지막 근거(firstSeen·lastSeen — 날짜 + 근거 종류 논문·개정판·각주·확인), 함께 적힌 기관
 *      (coListedWith — 같은 쪽에 그 저자로 함께 적힌 다른 기관), 근거 목록, 표지 둘(asOfOnly — 확인으로만 안다 · ambiguousPerson — 동명이인 위험).
 *   ③ 옮김 — 이웃한 두 자리. 사이 = 출발의 마지막 근거와 도착의 첫 근거(옮긴 날은 모른다). 해(year) = 도착의 첫 근거가 인쇄 근거(논문·
 *      개정판·각주)면 그 해, 확인이면 null(해 모름 — "확인으로만"이면 asOfOnly). institution 단계 옮김은 같은 계열 안의 것(sameFamily)도
 *      든다 — 사람 단위 화면은 family 단계를 읽고(같은 계열 옮김이 없다), 산하 기관 페이지는 institution 단계를 읽는다. 함께 적힘(주 소속은
 *      그대로 두고 새 기관을 함께 적은 쪽)은 옮김이 아니다(§15.6 함께 적힘 규칙).
 * 그 위의 도우미: 사람 수(peopleAt — 계열마다 넷) · 논문 도우미(laterPositionsAt — 그 논문 뒤 다른 계열의 자리·함께 적힘) · 기관 도우미
 * (institutionBeforeOf — 그 기관에 오기 전 논문, 논문 근거가 기본 · 저자 검증뿐인 것은 사람마다 따로).
 * 소비처: movement.ts(이동 — segmentCells·transitionYear·coListedBetween) · afterwards.ts(뒤 기록 줄·오기 전) · entity-map/moves.ts(오간 사람) ·
 * spotlight discovery author_move. movement.ts를 거치는 기관 페이지 유입·유출·기관 프로필 프롬프트·/institutions 그래프·사람 보기 선도 같은 규칙이다.
 * 순수 코어(DB 0) + 로더(loadAuthorColumns · loadPositionsBook · loadPaperPositions · loadInstitutionBefore).
 */
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import {
  authors, institutionAliases, paperAuthors, paperInstitutions, papers, PAPER_TIME_KINDS,
  type AuthorObservationSource, type PrintedAffiliations,
} from "@/db/schema";
import type { Db } from "@/db/client";
import { cmpStr } from "@/lib/cmp";
import { yearStr } from "@/lib/year";
import { aliasKey, loadInstitutionsById, resolveMerged, type InstitutionPreload, type InstitutionRow } from "./rebuild";
import { institutionFamily, type InstitutionFamily } from "./family";
import {
  CURRENT_AFFILIATION_SOURCES, loadAuthorObservations, loadInstitutionRelations, observationSamePage, type AuthorObservation,
} from "./relations";
import { authorListMismatch, readOf } from "./printed-shape";
import { preprocessAffiliation } from "./normalize";

// ── ① 칸 ─────────────────────────────────────────────────────────────────────────────────────

/** 접기 — none(지금 그 기관 — 흡수 해소) · family(계열 맨 위). */
export type MoveFold = "none" | "family";
/** 소비처가 고르는 두 칸 — 기본값이 없다(movement.ts 머리 표 — 화면마다 명시한다). tail = 확인 칸(현 소속)을 열에 넣나. */
export type MoveOptions = { fold: MoveFold; tail: boolean };

/** 칸의 원천 — paper(논문 당시 첫 쪽) · observation(뒤 판 첫 쪽·각주 — entity_relations 논문 출처 관찰) · current(현 소속 확인). */
export type CellSource = "paper" | "observation" | "current";
/** 칸의 날짜가 무엇의 날짜인가 — first_page(그 논문 첫 쪽 · 논문 날짜) · later_page(뒤 판 첫 쪽 · 그 판의 날짜) · footnote(첫 쪽 "Now at"
 *  각주 · 그 쪽 판의 날짜) · confirmed(현 소속 확인 · 확인한 날 — as-of). */
export type CellBasis = "first_page" | "later_page" | "footnote" | "confirmed";

/** 확인 칸의 근거 — 그 현 소속 값을 적은 서 있는 관찰(author_verify 저자 검증 · user 사람) 중 최신. 사유·링크는 그 관찰의 근거다(옛 저자 검증이면
 *  원장 행의 정체성 사유 — 소속의 출처가 아니다, §16.3). url·quote·asOf = 소속 출처(그 소속을 적은 페이지 · 문장 그대로 · 그 페이지가 밝힌 날짜 —
 *  relations.ts 근거 칸 { url, quote, asOf } · 없으면 null). 출처가 있어도 확인은 as-of 사실이다(옮김의 해를 주지 않는다). */
export type CheckNote = {
  source: "author_verify" | "user"; observationId: string; reason: string | null; links: string[];
  url: string | null; quote: string | null; asOf: string | null;
  /** 우리가 확인한 날(YYYY-MM-DD) — 그 페이지를 받은 시각(evidence.fetchedAt), 없으면 그 관찰을 적은 날(UTC 날짜 — relations.ts dateOf와 같은
   *  규칙). 화면의 "YYYY년 M월 확인"은 이 날이다 — valid_from(asOf — 페이지가 밝힌 날)은 칸의 자리·순서에만 쓴다(사용자 11-18). */
  confirmedAt: string | null;
};

/** 같은 쪽에 그 저자로 함께 적힌 기관 하나(접기 전) — id = 지금 그 기관(흡수 해소) · thenId = 그때 이름 · raw = 적힌 이름(모르면 null). */
export type PageMate = { id: string; thenId: string; raw: string | null };

export type MoveCell = {
  /** 이 칸의 기관(주 소속) — family 접기면 계열 맨 위 */
  instId: string;
  /** 접기 전 기관(지금 그 기관 — 흡수 해소 · none이면 instId와 같다) — 기관 페이지 대상 판정·링크 */
  ownId: string;
  /** 그때 이름 — 별칭 원장이 가리킨 기관 행. 날짜 있는 흡수(Google Brain → Google DeepMind 2023-04-20)보다 앞선 칸이면 흡수되기 전
   *  기관이고, 날짜 없는 흡수(같은 이름 중복 합치기처럼 같은 기관의 다른 행)는 흡수처로 푼다(thenInstitution). 접기와 무관하다. */
  thenId: string;
  /** 논문 칸 = 논문 날짜 · 관찰 칸 = 그 쪽의 날짜 · 확인 칸 = 확인한 날(모르면 null — 그때만 null) */
  date: string | null;
  /** 논문·관찰 칸 = 그 논문 · 확인 칸 = null */
  paperId: string | null;
  title: string;
  source: CellSource;
  basis: CellBasis;
  /** 판("v9") — 관찰 칸만(스탬프 없는 쪽의 각주는 null) · 그 밖은 null */
  version: string | null;
  /** 같은 쪽에 그 저자로 함께 적힌 다른 기관(instId와 같은 접기 · instId 제외 · 쪽 순서) — 논문 칸(둘째 소속부터)·뒤 판 칸, 그 밖은 [] */
  alongside: string[];
  /** alongside의 접기 전 모습(지금 기관·그때 이름·적힌 이름 — 쪽 순서) */
  pageMates: PageMate[];
  /** 관찰 칸 — 그 관찰이 본 이름의 기관(같은 접기 · 원장에 없으면 null). instId와 다르면 그 쪽에 함께 적힌 기관이다 · 그 밖은 null */
  observedId: string | null;
  /** 관찰 칸 — 관찰한 이름의 그때 이름 · 그 밖은 null */
  observedThenId: string | null;
  /** 적힌 이름 그대로 — 논문 칸 = 첫 쪽 주 소속 · 관찰 칸 = 관찰한 이름 · 확인 칸 = 현 소속 값 */
  raw: string | null;
  /** 인쇄 원문 조각(관찰 근거 evidence.printed) — 관찰 칸만 */
  printed: string | null;
  /** 관찰 칸 = 그 관찰 행 · 확인 칸 = 그 확인 관찰 행(모르면 null) · 논문 칸 = null */
  observationId: string | null;
  /** 확인 칸의 근거 · 그 밖은 null */
  check: CheckNote | null;
};
export type AuthorColumn = { authorId: string; authorSlug: string; authorName: string; cells: MoveCell[] };

/**
 * 칸 하나의 재료 — **날짜가 있는 근거**(어느 원천이든 기관 id·날짜로 정규화해 넘긴다). 로더가 첫 쪽 소속(paper_authors ⋈ papers)과 논문 출처
 * 관찰(observationCells)에서 만든다. source가 없으면 논문 칸(첫 쪽). 뒤의 칸들은 선택이다(없으면 instId·alongside에서 채운다).
 */
export type DatedCell = {
  authorId: string; instId: string; date: string; paperId: string | null; title: string;
  source?: "paper" | "observation";
  basis?: Exclude<CellBasis, "confirmed">;
  version?: string | null;
  alongside?: readonly string[];
  observedId?: string | null;
  raw?: string | null;
  thenId?: string;
  pageMates?: readonly PageMate[];
  observedThenId?: string | null;
  printed?: string | null;
  observationId?: string | null;
};
/** 열 머리 — 저자 한 명과 확인 칸 재료(현 소속이 원장으로 접힌 기관 id — 없으면 null · 확인한 날 — 모르면 null·생략 · 그때 이름 · 적힌 값 · 근거). */
export type ColumnAuthor = {
  id: string; slug: string; name: string; currentInstId: string | null; currentDate?: string | null;
  currentThenId?: string | null; currentRaw?: string | null; currentCheck?: CheckNote | null;
};

const SOURCE_RANK: Record<CellSource, number> = { paper: 0, observation: 1, current: 2 };
/** 칸 정렬 — 날짜 없는 칸(옛 확인)은 맨 뒤 · 날짜 전체 → 같은 날이면 확인이 뒤 → 제목 → 논문 id → 원천. */
const byCellOrder = (x: MoveCell, y: MoveCell): number =>
  Number(x.date == null) - Number(y.date == null)
  || cmpStr(x.date ?? "", y.date ?? "")
  || Number(x.source === "current") - Number(y.source === "current")
  || cmpStr(x.title, y.title) || cmpStr(x.paperId ?? "", y.paperId ?? "")
  || SOURCE_RANK[x.source] - SOURCE_RANK[y.source];

const uniqueExcept = (ids: readonly string[], except: string): string[] => [...new Set(ids.filter((id) => id !== except))];

/** 칸의 같은 쪽 기관 — pageMates가 있으면 그것, 없으면 alongside id에서(그때 이름 = 그 기관). 주 소속과 같은 기관·겹친 기관은 뺀다. */
function matesOf(c: DatedCell): PageMate[] {
  const src: readonly PageMate[] = c.pageMates ?? (c.alongside ?? []).map((id) => ({ id, thenId: id, raw: null }));
  const out: PageMate[] = [];
  for (const m of src) if (m.id !== c.instId && !out.some((x) => x.id === m.id)) out.push({ id: m.id, thenId: m.thenId, raw: m.raw });
  return out;
}

/**
 * 칸 열 세우기(순수) — **칸을 세우는 곳은 이 함수 하나다**. 날짜 있는 칸을 저자별로 모아 정렬하고, opts.tail이면 확인 칸(currentInstId ·
 * currentDate)을 한 칸 보탠다(날짜가 있으면 그 날짜 자리, 없으면 열 끝). 날짜가 형식 밖(앞 4자리가 숫자가 아님 — yearStr null)인 칸은 자리를
 * 정할 수 없어 버린다(확인 칸의 형식 밖 날짜는 날짜 없음으로 친다). 칸이 하나도 없는 저자는 빠진다. 저자 순서는 authorRows 순서 그대로
 * (로더는 slug asc로 읽는다). 접기 전 열이다 — family는 foldColumns.
 */
export function buildAuthorColumns(cells: readonly DatedCell[], authorRows: readonly ColumnAuthor[], opts: { tail: boolean }): AuthorColumn[] {
  const byAuthor = new Map<string, MoveCell[]>();
  for (const c of cells) {
    if (!yearStr(c.date)) continue;
    const source = c.source ?? "paper";
    const observation = source === "observation";
    const mates = matesOf(c);
    const arr = byAuthor.get(c.authorId) ?? [];
    arr.push({
      instId: c.instId, ownId: c.instId, thenId: c.thenId ?? c.instId, date: c.date, paperId: c.paperId, title: c.title, source,
      basis: c.basis ?? (observation ? "later_page" : "first_page"),
      version: observation ? c.version ?? null : null,
      alongside: uniqueExcept(mates.map((m) => m.id), c.instId),
      pageMates: mates,
      observedId: observation ? c.observedId ?? null : null,
      observedThenId: observation ? c.observedThenId ?? c.observedId ?? null : null,
      raw: c.raw ?? null,
      printed: observation ? c.printed ?? null : null,
      observationId: observation ? c.observationId ?? null : null,
      check: null,
    });
    byAuthor.set(c.authorId, arr);
  }
  const out: AuthorColumn[] = [];
  for (const a of authorRows) {
    const column = [...(byAuthor.get(a.id) ?? [])];
    if (opts.tail && a.currentInstId) {
      const date = a.currentDate != null && yearStr(a.currentDate) ? a.currentDate : null;
      column.push({
        instId: a.currentInstId, ownId: a.currentInstId, thenId: a.currentThenId ?? a.currentInstId, date, paperId: null, title: "",
        source: "current", basis: "confirmed", version: null, alongside: [], pageMates: [], observedId: null, observedThenId: null,
        raw: a.currentRaw ?? null, printed: null, observationId: a.currentCheck?.observationId ?? null, check: a.currentCheck ?? null,
      });
    }
    column.sort(byCellOrder);
    if (column.length > 0) out.push({ authorId: a.id, authorSlug: a.slug, authorName: a.name, cells: column });
  }
  return out;
}

/** 접기 "family" — 칸의 기관을 계열 맨 위로(순서·칸 수 그대로). ownId·thenId·pageMates는 접기 전 그대로. */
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

/** 관찰을 칸으로 볼 때 필요한 것 — relations.ts AuthorObservation의 칸 일부(테스트가 손으로 만든다 · id는 근거 목록의 관찰 id). */
export type ObservationLike = Pick<AuthorObservation, "authorId" | "raw" | "validFrom" | "source" | "paperId" | "paperVersion" | "evidence"> & { id?: string };

/** 원장에 없거나 아직 못 접은 이름(관찰한 이름 · 확인 값) — 논문 도우미가 "세지 않음"으로 수만 말한다. */
export type UnfoldedName = { authorId: string; raw: string; date: string | null; source: AuthorObservationSource; paperId: string | null };

const textOf = (e: Record<string, unknown> | null | undefined, key: string): string | null => {
  const v = e?.[key];
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
};

/**
 * 논문 출처 관찰 → 관찰 칸(순수). fold = 표기 → 지금 기관 id(별칭 원장 — 없으면 undefined) · paperOf = 근거 논문의 제목·발행일 · then = 표기와
 * 날짜 → 그때 이름(없으면 지금 기관). 칸이 되지 못한 관찰은 skipped에 센다: noSamePage(뒤 판 관찰인데 근거 samePage가 없다 — 주 소속을 모른다)
 * · unfolded(주 소속·각주 이름이 원장에 없다) · undated(날짜를 정할 수 없다). 현 소속 출처(author_verify·user)는 칸이 아니다(확인 칸 — 로더).
 * unfolded = 관찰한 이름이 원장에 없는 관찰(칸이 되었든 아니든 — 논문 도우미의 "세지 않음" 재료).
 */
export function observationCells(
  observations: readonly ObservationLike[],
  fold: (raw: string) => string | undefined,
  paperOf: (paperId: string) => { title: string | null; publicationDate: string | null } | undefined,
  then: (raw: string, date: string) => string | undefined = () => undefined,
): { cells: DatedCell[]; skipped: { noSamePage: number; unfolded: number; undated: number }; unfolded: UnfoldedName[] } {
  const cells: DatedCell[] = [];
  const skipped = { noSamePage: 0, unfolded: 0, undated: 0 };
  const unfolded: UnfoldedName[] = [];
  for (const o of observations) {
    if (o.paperId == null || (o.source !== "paper_version" && o.source !== "now_at")) continue;
    const paper = paperOf(o.paperId);
    const title = paper?.title ?? "";
    // 각주의 날짜 — 그 쪽 판의 날짜, 스탬프 없는 쪽이면 그 쪽 = 그 논문(발행일)
    const date = o.source === "paper_version" ? o.validFrom : o.validFrom ?? paper?.publicationDate ?? null;
    const dated = date != null && yearStr(date) != null ? date : null;
    const observedId = fold(o.raw);
    if (observedId == null && o.raw.trim() !== "") unfolded.push({ authorId: o.authorId, raw: aliasKey(o.raw), date: dated, source: o.source, paperId: o.paperId });
    const printed = textOf(o.evidence, "printed");
    if (o.source === "paper_version") {
      const samePage = observationSamePage(o.evidence);
      if (samePage == null) { skipped.noSamePage++; continue; }
      const instId = fold(samePage[0]);
      if (instId == null) { skipped.unfolded++; continue; }
      if (dated == null) { skipped.undated++; continue; }
      const mates = samePage.slice(1).flatMap((n) => { const id = fold(n); return id ? [{ id, thenId: then(n, dated) ?? id, raw: n }] : []; });
      cells.push({
        authorId: o.authorId, instId, thenId: then(samePage[0], dated) ?? instId, date: dated, paperId: o.paperId, title,
        source: "observation", basis: "later_page", version: o.paperVersion, alongside: mates.map((m) => m.id), pageMates: mates,
        observedId: observedId ?? null, observedThenId: observedId == null ? null : then(o.raw, dated) ?? observedId,
        raw: o.raw, printed, observationId: o.id ?? null,
      });
      continue;
    }
    if (observedId == null) { skipped.unfolded++; continue; }
    if (dated == null) { skipped.undated++; continue; }
    const thenId = then(o.raw, dated) ?? observedId;
    cells.push({
      authorId: o.authorId, instId: observedId, thenId, date: dated, paperId: o.paperId, title, source: "observation", basis: "footnote",
      version: o.paperVersion, alongside: [], pageMates: [], observedId, observedThenId: thenId, raw: o.raw, printed, observationId: o.id ?? null,
    });
  }
  return { cells, skipped, unfolded };
}

type CheckLike = Pick<AuthorObservation, "authorId" | "raw" | "validFrom" | "source" | "createdAt">;

/**
 * 확인 칸의 관찰 — 그 저자의 서 있는 현 소속 관찰(author_verify·user) 중 값이 current(trim)와 같은 것의 최신(relations.ts 캐시와 같은 순서:
 * valid_from 내림 · 모름은 맨 뒤 → 적은 시각 내림). 같은 값의 관찰이 없으면 null. observations는 그 저자의 것만 넘겨도 된다.
 */
export function confirmedObservationOf<T extends CheckLike>(observations: readonly T[], authorId: string, current: string): T | null {
  const want = current.trim();
  let best: T | null = null;
  for (const o of observations) {
    if (o.authorId !== authorId || !(CURRENT_AFFILIATION_SOURCES as readonly string[]).includes(o.source) || o.raw.trim() !== want) continue;
    const better = best == null
      || (o.validFrom != null && (best.validFrom == null || o.validFrom > best.validFrom))
      || (o.validFrom === best.validFrom && o.createdAt.getTime() > best.createdAt.getTime());
    if (better) best = o;
  }
  return best;
}

/** 확인 칸의 날짜 — confirmedObservationOf의 valid_from(같은 값의 관찰이 없거나 날짜를 모르면 null). */
export function confirmedDateOf(observations: readonly CheckLike[], authorId: string, current: string): string | null {
  return confirmedObservationOf(observations, authorId, current)?.validFrom ?? null;
}

function linksOf(e: Record<string, unknown> | null | undefined): string[] {
  const v = e?.links;
  if (!Array.isArray(v)) return [];
  return v.flatMap((x) => {
    if (typeof x === "string" && x.trim() !== "") return [x.trim()];
    const url = x != null && typeof x === "object" ? (x as { url?: unknown }).url : undefined;
    return typeof url === "string" && url.trim() !== "" ? [url.trim()] : [];
  });
}

/** 확인 관찰 → 확인 칸의 근거(출처 · 관찰 id · 사유 · 링크 URL · 소속 출처 페이지·문장·날짜 · 우리가 확인한 날). */
export function checkNoteOf(o: Pick<AuthorObservation, "id" | "source" | "evidence"> & { createdAt?: Date }): CheckNote {
  const fetched = textOf(o.evidence, "fetchedAt");
  const confirmedAt = fetched && /^\d{4}-\d{2}-\d{2}/.test(fetched) ? fetched.slice(0, 10) : o.createdAt ? o.createdAt.toISOString().slice(0, 10) : null;
  return {
    source: o.source === "user" ? "user" : "author_verify", observationId: o.id, reason: textOf(o.evidence, "reason"), links: linksOf(o.evidence),
    url: textOf(o.evidence, "url"), quote: textOf(o.evidence, "quote"), asOf: textOf(o.evidence, "asOf"), confirmedAt,
  };
}

// ── 논문 날짜 ─────────────────────────────────────────────────────────────────────────────────

const FULL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const PARTIAL_DATE = /^\d{4}(-\d{2}(-\d{2})?)?$/;

/** 논문 자신의 날짜 — basis v1 = 첫 쪽 읽기가 v1 판(그 판 날짜) · published = 발행일(publication_date — 일부만 알 수도 있다). */
export type PaperDate = { date: string; basis: "v1" | "published" };
/** 첫 쪽 읽기 기록에서 날짜에 쓰는 칸만(로더가 jsonb에서 이 셋만 꺼낸다). */
export type PaperDateMeta = { status?: string | null; version?: string | null; versionDate?: string | null };

/** 논문 날짜 한 규칙 — v1 첫 쪽 읽기면 그 판 날짜, 아니면 발행일(일부만 아는 날짜 허용). 둘 다 모르면 null. 논문 칸의 날짜와 논문 도우미의 날짜가 이것 하나다. */
export function paperDateFromMeta(publicationDate: string | null | undefined, meta: PaperDateMeta | null | undefined): PaperDate | null {
  if (meta?.status === "read" && meta.version === "v1" && meta.versionDate && FULL_DATE.test(meta.versionDate)) return { date: meta.versionDate, basis: "v1" };
  const d = (publicationDate ?? "").trim();
  return PARTIAL_DATE.test(d) ? { date: d, basis: "published" } : null;
}

/** paperDateFromMeta의 읽기 기록판 — 첫 쪽 읽기 원본(papers.printed_affiliations)을 그대로 받는다. */
export function paperDateOf(publicationDate: string | null | undefined, printed: PrintedAffiliations | null | undefined): PaperDate | null {
  const read = readOf(printed);
  return paperDateFromMeta(publicationDate, read ? { status: read.status, version: read.version ?? null, versionDate: read.versionDate ?? null } : null);
}

const startOf = (d: string): string => (d.length === 4 ? `${d}-01-01` : d.length === 7 ? `${d}-01` : d);
const endOf = (d: string): string => (d.length === 4 ? `${d}-12-31` : d.length === 7 ? `${d}-31` : d);

/** 근거 날짜가 논문 날짜 뒤인가 — sameDayOk(그 논문 자신의 뒤 판·각주)면 같은 날도 된다. 일부만 아는 논문 날짜("2014")는 뒤를 물을 때 그
 *  기간의 끝, 같은 날도 될 때 그 기간의 처음과 견준다(모르는 쪽으로 "뒤"라 말하지 않게). */
export function isAfterPaper(observed: string, paper: PaperDate, sameDayOk: boolean): boolean {
  return sameDayOk ? observed >= startOf(paper.date) : observed > endOf(paper.date);
}

// ── 그때 이름 ─────────────────────────────────────────────────────────────────────────────────

/** 흡수 한 칸 — into = 흡수처 · since = 그 흡수의 날짜(entity_relations merged_into valid_from — 출처를 댈 수 있는 것만, 나머지 null). */
export type MergeStep = { into: string; since: string | null };

/**
 * 그때 이름 — 별칭 원장이 가리킨 기관(aliasId)에서 흡수 사슬을 따라가되, 날짜 있는 흡수가 칸 날짜보다 뒤면 거기서 멈춘다(그날엔 그 이름의
 * 기관이 따로 있었다 — 2020년 칸의 Google Brain은 Google Brain). 날짜 없는 흡수(같은 이름 중복 합치기 · 같은 팀의 다른 표기 — 같은 기관의
 * 다른 행)는 늘 흡수처로 푼다. 칸 날짜를 모르면(옛 확인) 끝까지 푼다. 순환은 멈춘다.
 */
export function thenInstitution(aliasId: string, date: string | null, merges: ReadonlyMap<string, MergeStep>): string {
  let cur = aliasId;
  const seen = new Set<string>([cur]);
  for (;;) {
    const m = merges.get(cur);
    if (!m || seen.has(m.into)) return cur;
    if (m.since != null && date != null && cmpStr(date, m.since) < 0) return cur;
    seen.add(m.into);
    cur = m.into;
  }
}

// ── ② 자리 ────────────────────────────────────────────────────────────────────────────────────

/** 칸 열 → 토막(같은 열쇠가 이어진 칸들). 이동·자리를 가르는 자리는 이 함수 하나다(movement.ts movesWithRuns도 이것을 쓴다). */
export function segmentCells<T>(cells: readonly T[], keyOf: (c: T) => string): T[][] {
  const out: T[][] = [];
  for (const c of cells) {
    const last = out[out.length - 1];
    if (last && keyOf(last[last.length - 1]) === keyOf(c)) last.push(c);
    else out.push([c]);
  }
  return out;
}

/** 자리 단계 — institution(지금 그 기관 — 흡수 해소) · family(계열 맨 위). */
export type RunLevel = "institution" | "family";
/** 근거 종류 — 화면 말 "논문 · 개정판 · 각주 · 확인"의 재료. */
export type EvidenceKind = "paper" | "version" | "footnote" | "check";
export const EVIDENCE_KIND: Record<CellBasis, EvidenceKind> = { first_page: "paper", later_page: "version", footnote: "footnote", confirmed: "check" };
/** 근거 하나의 날짜와 종류(firstSeen·lastSeen). */
export type Seen = { date: string | null; kind: EvidenceKind };
export const seenOf = (c: Pick<MoveCell, "date" | "basis">): Seen => ({ date: c.date, kind: EVIDENCE_KIND[c.basis] });
/** 확인 칸인가(as-of — 해를 주지 않는다). */
export const isCheckCell = (c: Pick<MoveCell, "basis">): boolean => c.basis === "confirmed";

/** 자리의 근거 하나 — 칸 하나를 화면이 읽는 모양으로. */
export type PositionEvidence = {
  kind: EvidenceKind;
  date: string | null;
  /** 논문·개정판·각주 = 그 논문 · 확인 = null */
  paperId: string | null;
  title: string;
  /** 개정판·각주의 판("v9") */
  version: string | null;
  /** 그 쪽의 그때 이름(이 근거가 가리킨 기관) */
  thenId: string;
  /** 적힌 이름(논문 = 첫 쪽 주 소속 · 개정판 = 관찰한 이름 · 확인 = 현 소속 값) */
  raw: string | null;
  /** 인쇄 원문 조각(개정판·각주) */
  printed: string | null;
  observationId: string | null;
  /** 확인의 출처·사유·링크 */
  check: CheckNote | null;
  /** 같은 쪽에 함께 적힌 다른 기관(그때 이름 id · 쪽 순서) */
  with: string[];
};

export function evidenceOf(c: MoveCell): PositionEvidence {
  return {
    kind: EVIDENCE_KIND[c.basis], date: c.date, paperId: c.paperId, title: c.title, version: c.version, thenId: c.thenId, raw: c.raw,
    printed: c.printed, observationId: c.observationId, check: c.check, with: c.pageMates.map((m) => m.thenId),
  };
}

/** 그때 이름이 그 뒤 흡수됐으면 — 지금 기관(흡수 사슬 끝)과 그 흡수의 날짜. */
export type MergedSince = { id: string; since: string | null };

/** 자리 안의 그때 이름 토막 — 흡수 전 이름과 흡수처 이름이 한 자리 안에서 갈리면 둘(2020 Google Brain · 2024 Google DeepMind). */
export type RunName = { thenId: string; now: MergedSince | null; firstSeen: Seen; lastSeen: Seen };

/** 자리에 함께 적힌 기관 하나 — 같은 쪽에 그 저자로 함께 적힌 다른 기관(주 소속은 바뀌지 않았다 — 옮김이 아니다). */
export type CoListed = {
  /** 지금 기관 · 처음 함께 적힌 쪽의 그때 이름 · 계열 맨 위 */
  institutionId: string; thenId: string; familyId: string;
  firstSeen: Seen; lastSeen: Seen;
  /** 함께 적힌 쪽들(칸 순서) */
  evidence: PositionEvidence[];
};

/** 자리 — 한 사람이 한 기관(단계: 지금 그 기관 | 계열)에 이어서 보인 토막. */
export type PositionRun = {
  level: RunLevel;
  authorId: string;
  /** 토막의 열쇠 — institution 단계 = 지금 그 기관, family 단계 = 계열 맨 위 */
  id: string;
  /** 첫 칸의 지금 기관 · 그때 이름(이름이 여럿이면 names) · 계열 맨 위 */
  institutionId: string;
  thenId: string;
  familyId: string;
  /** 그때 이름 토막(칸 순서) — 화면의 "Google Brain(지금 Google DeepMind)" 재료 */
  names: RunName[];
  /** 처음·마지막 근거(날짜 + 종류) — 확인으로만 아는 자리(asOfOnly)의 firstSeen은 시작이 아니라 확인한 날이다 */
  firstSeen: Seen;
  lastSeen: Seen;
  cells: MoveCell[];
  evidence: PositionEvidence[];
  coListedWith: CoListed[];
  /** 확인으로만 안다(칸이 전부 확인 — 시작 날짜가 없다) */
  asOfOnly: boolean;
  /** 동명이인 위험(검증기 판정 ambiguous · 흔한 이름 합침 위험 — PersonIdentity) */
  ambiguousPerson: boolean;
};

/** 자리를 세울 때 필요한 기관 지식 — 계열 맨 위 · 그때 이름의 지금 기관(흡수됐으면). */
export type PositionContext = { topOf: (id: string) => string; nowOf: (thenId: string) => MergedSince | null };

function runOf(level: RunLevel, authorId: string, cells: MoveCell[], ctx: PositionContext, ambiguousPerson: boolean): PositionRun {
  const first = cells[0];
  const last = cells[cells.length - 1];
  const names: RunName[] = segmentCells(cells, (c) => c.thenId).map((seg) => ({
    thenId: seg[0].thenId, now: ctx.nowOf(seg[0].thenId), firstSeen: seenOf(seg[0]), lastSeen: seenOf(seg[seg.length - 1]),
  }));
  const own = new Set(cells.map((c) => c.ownId));
  const coListed = new Map<string, CoListed>();
  for (const c of cells) {
    for (const m of c.pageMates) {
      if (own.has(m.id)) continue;
      const e = coListed.get(m.id) ?? {
        institutionId: m.id, thenId: m.thenId, familyId: ctx.topOf(m.id), firstSeen: seenOf(c), lastSeen: seenOf(c), evidence: [],
      };
      e.lastSeen = seenOf(c);
      e.evidence.push(evidenceOf(c));
      coListed.set(m.id, e);
    }
  }
  return {
    level, authorId, id: first.instId, institutionId: first.ownId, thenId: first.thenId, familyId: ctx.topOf(first.ownId),
    names, firstSeen: seenOf(first), lastSeen: seenOf(last), cells, evidence: cells.map(evidenceOf), coListedWith: [...coListed.values()],
    asOfOnly: cells.every(isCheckCell), ambiguousPerson,
  };
}

/** 칸 열(접기 전) → 자리(단계마다). family 단계는 열을 계열로 접은 뒤 같은 토막 규칙으로 가른다. */
export function runsOfColumn(column: AuthorColumn, level: RunLevel, ctx: PositionContext, ambiguousPerson = false): PositionRun[] {
  const cells = level === "family" ? foldColumns([column], ctx)[0].cells : column.cells;
  return segmentCells(cells, (c) => c.instId).map((seg) => runOf(level, column.authorId, seg, ctx, ambiguousPerson));
}

// ── ③ 옮김 ────────────────────────────────────────────────────────────────────────────────────

/** 옮김 — 이웃한 두 자리. 옮긴 날은 모른다: 사이 = 출발의 마지막 근거(after)와 도착의 첫 근거(before). */
export type PositionTransition = {
  authorId: string;
  level: RunLevel;
  from: PositionRun;
  to: PositionRun;
  after: Seen;
  before: Seen;
  /** 옮긴 것이 처음 보인 해 — 도착의 첫 근거가 인쇄 근거(논문·개정판·각주)면 그 해, 확인이면 null(해 모름 — 확인한 날은 사건의 날이 아니다) */
  year: string | null;
  /** 확인으로만 — 도착 자리를 확인으로만 안다(해가 없다 · 해마다 묶음의 "해 모름" 칸) */
  asOfOnly: boolean;
  /** 같은 계열 안의 옮김(institution 단계에만 생긴다) — 사람 단위 화면은 빼고 산하 기관 페이지는 쓴다 */
  sameFamily: boolean;
  /** 함께 적힘 — 도착 쪽 첫 근거의 쪽에 출발 기관이(또는 출발 쪽 마지막 근거의 쪽에 도착 기관이) 함께 적혔다(주 소속은 바뀌었다) */
  coListed: boolean;
};

/** 옮김의 해 한 규칙 — 도착 쪽 첫 칸이 확인이면 null(해 모름), 아니면 그 칸 날짜의 해. movement.ts InstitutionMove.year도 이것이다. */
export const transitionYear = (to: Pick<MoveCell, "basis" | "date">): string | null => (isCheckCell(to) ? null : yearStr(to.date));

/** 함께 적힘 한 규칙 — 도착 칸의 쪽에 출발 기관이, 또는 출발 칸의 쪽에 도착 기관이 함께 적혔다(같은 접기끼리 견준다). */
export const coListedBetween = (prev: Pick<MoveCell, "instId" | "alongside">, next: Pick<MoveCell, "instId" | "alongside">): boolean =>
  next.alongside.includes(prev.instId) || prev.alongside.includes(next.instId);

/** 자리 → 옮김(이웃한 두 자리마다). */
export function transitionsOf(runs: readonly PositionRun[]): PositionTransition[] {
  const out: PositionTransition[] = [];
  for (let i = 1; i < runs.length; i++) {
    const from = runs[i - 1];
    const to = runs[i];
    const last = from.cells[from.cells.length - 1];
    const first = to.cells[0];
    out.push({
      authorId: to.authorId, level: to.level, from, to, after: from.lastSeen, before: to.firstSeen,
      year: transitionYear(first), asOfOnly: to.asOfOnly, sameFamily: from.familyId === to.familyId, coListed: coListedBetween(last, first),
    });
  }
  return out;
}

// ── 사람 ──────────────────────────────────────────────────────────────────────────────────────

/** 사람의 신원 표지 — verified(검증을 지남 — confirmed·corrected) · ambiguousVerdict(검증기가 모호하다고 판정 — 남의 사실이 붙을 수 있어 논문·
 *  기관 도우미가 그 사람의 뒤 자리를 세우지 않는다, §16.2와 같은 자리) · commonName(흔한 이름 합침 위험 — 검증 전 ∧ (서재에 같은 이름의 저자
 *  행이 둘 이상 ∨ S2 저자 id 없이 이름으로만 이어진 행)). ambiguousPerson = ambiguousVerdict ∨ commonName — 화면은 `확인 전`으로 단다. */
export type PersonIdentity = { verified: boolean; ambiguousVerdict: boolean; commonName: boolean };
export const NO_IDENTITY: PersonIdentity = { verified: false, ambiguousVerdict: false, commonName: false };

/** 한 사람의 자리 한 벌 — 두 단계의 자리와 옮김. */
export type AuthorPositions = {
  authorId: string; slug: string; name: string;
  identity: PersonIdentity;
  ambiguousPerson: boolean;
  /** institution 단계 자리(칸 순서) */
  runs: PositionRun[];
  /** family 단계 자리 */
  familyRuns: PositionRun[];
  /** institution 단계 옮김(같은 계열 안의 것도 — sameFamily) — 산하 기관 페이지 */
  transitions: PositionTransition[];
  /** family 단계 옮김 — 사람 단위 화면(오간 사람 · 스포트라이트 · 사람 수) */
  familyTransitions: PositionTransition[];
  /** 원장에 없거나 아직 못 접은 이름(관찰한 이름 · 확인 값) */
  unfolded: UnfoldedName[];
};

/** 칸 열(접기 전 — loadAuthorColumns none 또는 buildAuthorColumns) → 자리 한 벌(순수). */
export function positionsOf(
  column: AuthorColumn, ctx: PositionContext, person: { identity?: PersonIdentity; unfolded?: readonly UnfoldedName[] } = {},
): AuthorPositions {
  const identity = person.identity ?? NO_IDENTITY;
  const ambiguousPerson = identity.ambiguousVerdict || identity.commonName;
  const runs = runsOfColumn(column, "institution", ctx, ambiguousPerson);
  const familyRuns = runsOfColumn(column, "family", ctx, ambiguousPerson);
  return {
    authorId: column.authorId, slug: column.authorSlug, name: column.authorName, identity, ambiguousPerson,
    runs, familyRuns, transitions: transitionsOf(runs), familyTransitions: transitionsOf(familyRuns), unfolded: [...(person.unfolded ?? [])],
  };
}

// ── 사람 수(계열마다 넷) ──────────────────────────────────────────────────────────────────────

/**
 * 한 기관(단계의 열쇠)의 사람 넷 — 전부 서로 다른 저자 id(입력 순서 = 저자 slug 순):
 *   printed = 논문에 그 기관이 소속으로 적힌 사람(인쇄 근거 — 논문·개정판·각주, 주 소속이든 함께 적힘이든)
 *   arrived = 그 기관으로 온 사람(그 단계 옮김의 도착 — 확인으로만 아는 도착 포함, 그 옮김은 해가 없다)
 *   departed = 그 기관에서 다른 기관으로 간 사람(그 단계 옮김의 출발)
 *   confirmedNow = 지금 그 기관에 있다고 확인된 사람 — 마지막 자리가 그 기관이고 그 안에 확인이 있다(확인 날짜 = 그 자리의 마지막 확인).
 *     확인한 날 뒤에 다른 기관 논문이 나왔으면 마지막 자리가 그쪽이라 세지 않는다.
 */
export type PeopleAt = { printed: string[]; arrived: string[]; departed: string[]; confirmedNow: { authorId: string; date: string | null }[] };

/** 사람 수 — level family = 계열 맨 위마다(사람 단위 화면), institution = 지금 기관마다(산하 기관 페이지 — 같은 계열 안의 옮김도 센다). */
export function peopleAt(positions: readonly AuthorPositions[], level: RunLevel): Map<string, PeopleAt> {
  const out = new Map<string, { printed: Set<string>; arrived: Set<string>; departed: Set<string>; confirmedNow: Map<string, string | null> }>();
  const at = (id: string) => {
    let e = out.get(id);
    if (!e) { e = { printed: new Set(), arrived: new Set(), departed: new Set(), confirmedNow: new Map() }; out.set(id, e); }
    return e;
  };
  for (const p of positions) {
    const runs = level === "family" ? p.familyRuns : p.runs;
    const transitions = level === "family" ? p.familyTransitions : p.transitions;
    for (const r of runs) {
      if (!r.asOfOnly) at(r.id).printed.add(p.authorId);
      for (const c of r.coListedWith) at(level === "family" ? c.familyId : c.institutionId).printed.add(p.authorId);
    }
    for (const t of transitions) {
      at(t.to.id).arrived.add(p.authorId);
      at(t.from.id).departed.add(p.authorId);
    }
    const last = runs[runs.length - 1];
    const checks = last ? last.cells.filter(isCheckCell) : [];
    if (last && checks.length > 0) at(last.id).confirmedNow.set(p.authorId, checks[checks.length - 1].date);
  }
  return new Map([...out].map(([id, e]) => [id, {
    printed: [...e.printed], arrived: [...e.arrived], departed: [...e.departed],
    confirmedNow: [...e.confirmedNow].map(([authorId, date]) => ({ authorId, date })),
  }] as const));
}

// ── 논문 도우미 — 그 논문 뒤의 자리 ────────────────────────────────────────────────────────────

/** 그 논문을 따지지 않는 까닭 — no_reading 첫 쪽 읽기 없음·실패 · author_list_mismatch 첫 쪽 저자 ≠ 서재 저자 목록 · no_paper_time 첫 쪽에
 *  논문 당시 소속 없음 · no_date 논문 날짜 모름. */
export type PaperSkip = "no_reading" | "no_paper_time" | "author_list_mismatch" | "no_date";

/** 논문 한 편의 틀 — 날짜와 "이 논문의 기관"(링크 계열 · 첫 쪽 이름의 비교 키). */
export type PaperFrame = {
  paperId: string; title: string | null;
  date: PaperDate | null;
  skipped: PaperSkip | null;
  /** 이 논문 링크(paper_institutions)의 계열 맨 위 — 같은 계열의 자리는 "뒤 자리"가 아니다(Google Research 논문 저자의 Google DeepMind) */
  families: ReadonlySet<string>;
  /** 첫 쪽 논문 당시 이름의 비교 키(preprocessAffiliation) — 원장에서 아직 못 접혀 링크가 없는 이름도 "다른 기관"이라 말하지 않게 */
  printedKeys: ReadonlySet<string>;
};
export type PaperFrameInput = {
  id: string; title: string | null; publicationDate: string | null; printed: PrintedAffiliations | null; linkedInstitutionIds: readonly string[];
};

/** 논문 → 틀. 따지지 않는 논문은 skipped에 까닭(날짜도 null). */
export function paperFrameOf(p: PaperFrameInput, topOf: (id: string) => string): PaperFrame {
  const base = { paperId: p.id, title: p.title, families: new Set(p.linkedInstitutionIds.map(topOf)) };
  const skip = (skipped: PaperSkip): PaperFrame => ({ ...base, date: null, skipped, printedKeys: new Set() });
  const read = readOf(p.printed);
  if (!read) return skip("no_reading");
  if (authorListMismatch(read)) return skip("author_list_mismatch");
  const paperTime = read.institutions.filter((i) => PAPER_TIME_KINDS.includes(i.kind) && i.name.trim() !== "");
  if (paperTime.length === 0) return skip("no_paper_time");
  const date = paperDateOf(p.publicationDate, p.printed);
  if (!date) return skip("no_date");
  return { ...base, date, skipped: null, printedKeys: new Set(paperTime.map((i) => preprocessAffiliation(i.name))) };
}

/** 뒤 자리의 근거 하나 — 이 논문 자신의 근거(이 논문의 뒤 판·각주)인가를 단다. */
export type LaterEvidence = PositionEvidence & { ofThisPaper: boolean };

/**
 * 그 논문 뒤의 자리 하나 — run(그 사람의 다른 계열 자리) · coListed(그 사람의 어느 자리의 쪽에 함께 적힌 다른 계열 — Adam v9의 Kingma ×
 * OpenAI). 근거는 그 자리(그 함께 적힘)의 근거 중 논문 날짜 뒤인 것만이다.
 */
export type LaterPosition = {
  kind: "run" | "coListed";
  authorId: string;
  /** run = 그 자리 · coListed = 함께 적힌 쪽의 주 소속 자리 */
  run: PositionRun;
  /** 지금 기관 · 그때 이름(논문 뒤 첫 근거의) · 계열 맨 위 · 그때 이름이 그 뒤 흡수됐으면 지금 기관 */
  institutionId: string; thenId: string; familyId: string;
  now: MergedSince | null;
  firstSeen: Seen;
  evidence: LaterEvidence[];
  /** 근거가 확인뿐(as-of — 시작을 모른다) */
  asOfOnly: boolean;
  /** 근거가 저자 검증뿐 — 한눈 자리(논문 줄·기관 "오기 전" 행)에 서지 않는다(사용자 11-16 · 사람 확인(user)은 선다) */
  verifiedOnly: boolean;
};

/** 근거 목록이 저자 검증뿐인가(확인 칸의 출처를 모르면 저자 검증으로 친다 — 캐시를 세운 관찰이 없는 옛 값). */
const verificationOnly = (evidence: readonly PositionEvidence[]): boolean =>
  evidence.length > 0 && evidence.every((e) => e.kind === "check" && e.check?.source !== "user");

/**
 * 그 논문 뒤 다른 계열의 자리(순수 — 뒤 기록 줄·오기 전의 한 규칙):
 *   ① 따지지 않는 논문(frame.skipped)·검증기가 모호하다고 판정한 사람(ambiguousVerdict)은 없다.
 *   ② 근거 날짜가 논문 날짜 뒤(isAfterPaper — 이 논문 자신의 뒤 판·각주는 같은 날도). 날짜 없는 확인은 뒤라 말할 수 없다.
 *   ③ 이 논문의 계열(링크)과 같은 계열이면 뒤 자리가 아니다 · 근거의 적힌 이름이 이 논문 첫 쪽 이름과 같은 비교 키여도 아니다.
 *   ④ 자리(run)는 그 자리의 근거 중 ②③을 지난 것이 있으면, 함께 적힘(coListed)은 그 사람의 어느 자리든 ②를 지난 쪽에 함께 적힌 다른 계열
 *      (그 쪽 주 소속과 같은 계열의 다른 이름은 빼고 — 부서 이름) 기관을 자리마다·기관마다 하나로.
 * 순서 = 자리 순서(한 자리 안에서 자리 먼저, 그 쪽의 함께 적힘이 뒤).
 */
export function laterPositionsAt(frame: PaperFrame, author: AuthorPositions, ctx: PositionContext): LaterPosition[] {
  if (frame.skipped != null || frame.date == null || author.identity.ambiguousVerdict) return [];
  const paperDate = frame.date;
  const keyOf = (raw: string | null): string => (raw == null ? "" : preprocessAffiliation(raw));
  const ownName = (raw: string | null): boolean => { const k = keyOf(raw); return k !== "" && frame.printedKeys.has(k); };
  const isAfter = (c: MoveCell): boolean =>
    c.date != null && isAfterPaper(c.date, paperDate, c.paperId === frame.paperId && c.source === "observation");
  const later = (e: PositionEvidence, c: MoveCell): LaterEvidence => ({ ...e, ofThisPaper: c.paperId === frame.paperId });
  const positionOf = (kind: LaterPosition["kind"], run: PositionRun, institutionId: string, evidence: LaterEvidence[]): LaterPosition => ({
    kind, authorId: author.authorId, run, institutionId, thenId: evidence[0].thenId, familyId: ctx.topOf(institutionId),
    now: ctx.nowOf(evidence[0].thenId), firstSeen: { date: evidence[0].date, kind: evidence[0].kind }, evidence,
    asOfOnly: evidence.every((e) => e.kind === "check"), verifiedOnly: verificationOnly(evidence),
  });
  const out: LaterPosition[] = [];
  for (const run of author.runs) {
    if (!frame.families.has(run.familyId)) {
      const after = run.cells.filter((c) => isAfter(c) && !ownName(c.raw));
      if (after.length > 0) out.push(positionOf("run", run, run.institutionId, after.map((c) => later(evidenceOf(c), c))));
    }
    const mates = new Map<string, LaterEvidence[]>();
    for (const c of run.cells) {
      if (!isAfter(c)) continue;
      for (const m of c.pageMates) {
        const fam = ctx.topOf(m.id);
        if (fam === run.familyId || frame.families.has(fam) || ownName(m.raw)) continue;
        // 함께 적힌 기관 쪽에서 본 근거 — 그 쪽의 그때 이름은 그 기관, "함께"는 그 쪽 주 소속과 나머지 기관
        const e: LaterEvidence = {
          ...evidenceOf(c), thenId: m.thenId, raw: m.raw,
          with: [c.thenId, ...c.pageMates.filter((x) => x.id !== m.id).map((x) => x.thenId)], ofThisPaper: c.paperId === frame.paperId,
        };
        mates.set(m.id, [...(mates.get(m.id) ?? []), e]);
      }
    }
    for (const [id, evidence] of mates) out.push(positionOf("coListed", run, id, evidence));
  }
  return out;
}

/** 논문 한 편의 저자마다 — 이 논문의 자리(이 논문 칸이 든 institution 단계 자리)와 그 뒤 다른 계열의 자리. */
export type PaperAuthorPositions = {
  authorId: string; slug: string; name: string; position: number;
  identity: PersonIdentity;
  ambiguousPerson: boolean;
  /** 이 논문의 자리 — 이 논문 첫 쪽에 그 저자의 소속이 원장으로 접혀 적혔으면 그 칸이 든 자리, 아니면 null */
  atPaper: PositionRun | null;
  later: LaterPosition[];
  /** 이 논문에 그 저자로 적힌 이름 그대로(paper_authors.affiliations — 접기 전 · 원장에 아직 없는 이름도 보이게, 자리 줄의 기관 칸) */
  printed: string[];
};
export type PaperPositions = {
  frame: PaperFrame;
  /** 서재 저자 목록 순(위치) */
  authors: PaperAuthorPositions[];
  /** 날짜가 논문 뒤인데 원장에 없거나 아직 못 접은 이름(aliasKey · 정렬 · 중복 제거) — 화면이 "세지 않음"으로 수만 말한다 */
  unfolded: string[];
};
export type PaperAuthorRef = { id: string; slug: string; name: string; position: number; affiliations?: readonly string[] };

/** 논문 한 편 → 저자마다 자리(순수). 자리가 없는 저자(칸이 하나도 없다)도 서되 atPaper null · later []. */
export function paperPositionsOf(
  frame: PaperFrame, paperAuthors: readonly PaperAuthorRef[], book: ReadonlyMap<string, AuthorPositions>, ctx: PositionContext,
): PaperPositions {
  const unfolded = new Set<string>();
  const list: PaperAuthorPositions[] = paperAuthors.map((a) => {
    const p = book.get(a.id);
    const identity = p?.identity ?? NO_IDENTITY;
    const atPaper = p?.runs.find((r) => r.cells.some((c) => c.paperId === frame.paperId && c.source === "paper")) ?? null;
    if (p && frame.date && frame.skipped == null && !identity.ambiguousVerdict) {
      for (const u of p.unfolded) {
        if (u.date == null || frame.printedKeys.has(preprocessAffiliation(u.raw))) continue;
        if (isAfterPaper(u.date, frame.date, u.paperId === frame.paperId && (u.source === "paper_version" || u.source === "now_at"))) unfolded.add(u.raw);
      }
    }
    return {
      authorId: a.id, slug: a.slug, name: a.name, position: a.position, identity, ambiguousPerson: p?.ambiguousPerson ?? false,
      atPaper, later: p ? laterPositionsAt(frame, p, ctx) : [],
      printed: [...new Set((a.affiliations ?? []).map((n) => n.trim()).filter((n) => n !== ""))],
    };
  });
  return { frame, authors: list, unfolded: [...unfolded].sort(cmpStr) };
}

// ── 기관 도우미 — 그 기관에 오기 전 논문 ───────────────────────────────────────────────────────

/** 오기 전 논문 한 행 — 그 논문 저자 중 이 기관(범위)에 뒤 자리가 있는 사람(위치 순)과 그 자리. */
export type BeforeRow = {
  paperId: string; title: string | null; date: PaperDate;
  persons: { author: PaperAuthorRef; ambiguousPerson: boolean; later: LaterPosition[] }[];
};
/** 저자 검증으로만 아는 사람 하나 — 한 확인이 여러 논문 행을 세우지 않게 사람마다 한 줄(그 확인 뒤 자리 · 그 전 서재 논문 — 날짜 내림). */
export type VerifiedOnlyPerson = {
  author: Omit<PaperAuthorRef, "position">; ambiguousPerson: boolean; later: LaterPosition;
  papers: { paperId: string; title: string | null; date: PaperDate }[];
};
export type InstitutionBefore = {
  institutionId: string;
  /** 산하를 둔 기관의 계열 전체 범위인가 */
  familyWide: boolean;
  /** 논문 근거(한눈 — 저자 검증뿐인 자리는 빠진다) · 논문 날짜 내림 → 제목 → id */
  rows: BeforeRow[];
  /** 저자 검증뿐인 자리 — 사람마다 한 줄(이름 순) */
  verifiedOnly: VerifiedOnlyPerson[];
};

const byPaperDateDesc = (a: { date: PaperDate; title: string | null; paperId: string }, b: typeof a): number =>
  cmpStr(startOf(b.date.date), startOf(a.date.date)) || cmpStr(a.title ?? "", b.title ?? "") || cmpStr(a.paperId, b.paperId);

/**
 * 그 기관에 오기 전 논문(순수) — 저자가 그 뒤 이 기관(target — 지금 기관 id들: 산하를 둔 기관의 계열 범위면 구성원 전부)에 자리(또는 함께
 * 적힘)가 있는데 그 논문 첫 쪽에는 그 계열이 없는 논문(논문 도우미 laterPositionsAt의 ③이 이미 거른다). 기본 = 한눈 자리(저자 검증뿐이 아닌 것)
 * · 저자 검증뿐인 자리는 사람마다 따로(verifiedOnly). 한 논문은 한 행.
 */
export function institutionBeforeOf(target: ReadonlySet<string>, papers: readonly PaperPositions[], familyWide: boolean, institutionId: string): InstitutionBefore {
  const rows: BeforeRow[] = [];
  const only = new Map<string, VerifiedOnlyPerson>();
  for (const pp of papers) {
    const date = pp.frame.date;
    if (!date) continue;
    const persons: BeforeRow["persons"] = [];
    for (const a of pp.authors) {
      const hits = a.later.filter((l) => target.has(l.institutionId));
      if (hits.length === 0) continue;
      const glance = hits.filter((l) => !l.verifiedOnly);
      if (glance.length > 0) {
        persons.push({ author: { id: a.authorId, slug: a.slug, name: a.name, position: a.position }, ambiguousPerson: a.ambiguousPerson, later: glance });
        continue;
      }
      const e = only.get(a.authorId) ?? { author: { id: a.authorId, slug: a.slug, name: a.name }, ambiguousPerson: a.ambiguousPerson, later: hits[0], papers: [] };
      if (!e.papers.some((p) => p.paperId === pp.frame.paperId)) e.papers.push({ paperId: pp.frame.paperId, title: pp.frame.title, date });
      only.set(a.authorId, e);
    }
    if (persons.length > 0) {
      persons.sort((x, y) => x.author.position - y.author.position || cmpStr(x.author.id, y.author.id));
      rows.push({ paperId: pp.frame.paperId, title: pp.frame.title, date, persons });
    }
  }
  const verifiedOnly = [...only.values()]
    .map((e) => ({ ...e, papers: [...e.papers].sort(byPaperDateDesc) }))
    .sort((x, y) => cmpStr(x.author.name, y.author.name) || cmpStr(x.author.id, y.author.id));
  return { institutionId, familyWide, rows: rows.sort((x, y) => byPaperDateDesc(x, y)), verifiedOnly };
}

// ── 로더 ──────────────────────────────────────────────────────────────────────────────────────

/** 관찰 읽기 한 번에 넘기는 저자 id 수(postgres 바인드 인자 상한 65,535보다 넉넉히 작게). */
const OBSERVATION_CHUNK = 5000;
/** 신원 검증을 지난 판정. */
const VERIFIED_VERDICTS: readonly string[] = ["confirmed", "corrected"];

/** 칸 열 재료 한 벌 — 열(접기 전)과 그 열을 읽는 데 필요한 기관 지식·사람 표지. */
type ColumnMaterial = {
  columns: AuthorColumn[];
  insts: Map<string, InstitutionRow>;
  family: InstitutionFamily;
  ctx: PositionContext;
  identity: Map<string, PersonIdentity>;
  unfolded: Map<string, UnfoldedName[]>;
};

/**
 * 칸 열 재료 읽기 — 별칭 원장(그때 이름 · 지금 기관 두 맵을 한 번에) · 흡수 날짜(entity_relations merged_into) · 첫 쪽 소속(paper_authors ⋈ papers —
 * 논문 날짜에 쓰는 읽기 기록 칸만) · 저자(현 소속 · 신원) · 관찰(relations.ts 읽기 — 서 있는 것만). authorIds를 주면 그 저자들의 열만 읽는다
 * (논문 페이지 — 흔한 이름 판정은 그래도 서재 전체 이름을 센다). pre.insts를 주면 기관 전량을 다시 읽지 않는다(별칭 맵은 늘 여기서 읽는다 —
 * 그때 이름 맵이 같은 읽기에서 나온다).
 */
async function loadColumnMaterial(db: Db, opts: { tail: boolean; authorIds?: readonly string[] }, pre?: InstitutionPreload): Promise<ColumnMaterial> {
  const insts = pre?.insts ?? (await loadInstitutionsById(db));
  const family = institutionFamily(insts);
  const mergedInto = new Map([...insts.values()].map((i) => [i.id, i.mergedIntoId] as const));
  const aliasRows = await db.select({ raw: institutionAliases.raw, institutionId: institutionAliases.institutionId })
    .from(institutionAliases).where(isNotNull(institutionAliases.institutionId));
  const aliasLevel = new Map(aliasRows.map((r) => [r.raw, r.institutionId!] as const));
  const aliasMap = new Map(aliasRows.map((r) => [r.raw, resolveMerged(r.institutionId!, mergedInto)] as const));
  const since = new Map<string, string | null>();
  for (const r of await loadInstitutionRelations(db)) {
    if (r.kind === "merged_into" && r.current && insts.get(r.subjectId)?.mergedIntoId === r.objectId) since.set(r.subjectId, r.validFrom);
  }
  const merges = new Map<string, MergeStep>();
  for (const i of insts.values()) if (i.mergedIntoId != null) merges.set(i.id, { into: i.mergedIntoId, since: since.get(i.id) ?? null });
  const fold = (raw: string): string | undefined => (raw.trim() === "" ? undefined : aliasMap.get(aliasKey(raw)));
  const then = (raw: string, date: string | null): string | undefined => {
    const id = raw.trim() === "" ? undefined : aliasLevel.get(aliasKey(raw));
    return id == null ? undefined : thenInstitution(id, date, merges);
  };
  const ctx: PositionContext = {
    topOf: family.topOf,
    nowOf: (thenId) => { const m = merges.get(thenId); return m ? { id: resolveMerged(thenId, mergedInto), since: m.since } : null; },
  };
  const empty = (): ColumnMaterial => ({ columns: [], insts, family, ctx, identity: new Map(), unfolded: new Map() });
  const only = opts.authorIds ? [...new Set(opts.authorIds)] : null;
  if (only != null && only.length === 0) return empty();

  const rows = await db
    .select({
      authorId: paperAuthors.authorId, paperId: paperAuthors.paperId, affiliation: paperAuthors.affiliation, affiliations: paperAuthors.affiliations,
      publicationDate: papers.publicationDate, title: papers.title,
      readStatus: sql<string | null>`${papers.printedAffiliations} ->> 'status'`,
      readVersion: sql<string | null>`${papers.printedAffiliations} ->> 'version'`,
      readVersionDate: sql<string | null>`${papers.printedAffiliations} ->> 'versionDate'`,
    })
    .from(paperAuthors)
    .innerJoin(papers, eq(papers.id, paperAuthors.paperId))
    .where(and(isNotNull(paperAuthors.affiliation), only ? inArray(paperAuthors.authorId, only) : undefined));
  // 논문 칸 — 주 소속(affiliation = affiliations[0])이 원장으로 접히고 논문 날짜가 있는 행만. 둘째 소속부터는 같은 쪽 기관(함께 적힘).
  const cells: DatedCell[] = [];
  for (const r of rows) {
    const main = r.affiliation?.trim() ?? "";
    const instId = main === "" ? undefined : fold(main);
    const date = paperDateFromMeta(r.publicationDate, { status: r.readStatus, version: r.readVersion, versionDate: r.readVersionDate })?.date;
    if (!instId || !date) continue;
    const mates: PageMate[] = [];
    for (const name of r.affiliations) {
      const id = fold(name);
      if (!id || id === instId || mates.some((m) => m.id === id)) continue;
      mates.push({ id, thenId: then(name, date) ?? id, raw: name.trim() });
    }
    cells.push({
      authorId: r.authorId, instId, thenId: then(main, date) ?? instId, date, paperId: r.paperId, title: r.title ?? "", raw: main,
      alongside: mates.map((m) => m.id), pageMates: mates,
    });
  }

  const authorList = await db
    .select({
      id: authors.id, slug: authors.slug, name: authors.name, currentAffiliation: authors.currentAffiliation,
      verdict: authors.identityVerdict, s2AuthorId: authors.s2AuthorId,
    })
    .from(authors)
    // 합쳐진 행(merged_into_id — 저자 스펙 §17)은 사람이 아니다: 논문 행·관찰은 정본으로 옮겨졌다. 서재 논문 행이 하나도 없는 행도 사람 수에 들지
    // 않는다(저자 스펙 §17.7) — 팀·기관 이름으로 만들어졌던 행("Qwen Team" — 검증기가 확인 칸까지 적었다)은 정리 뒤 논문 행이 없고, 수확이 다른 S2 id로
    // 옮겨 간 옛 행도 같다. 남은 확인 칸 하나로 "지금 X에 있다고 확인된 사람"이 되지 않게 한다(팔레트·검증 대상·스포트라이트와 같은 "서재 저자").
    .where(and(
      isNull(authors.mergedIntoId), sql`exists (select 1 from ${paperAuthors} where ${paperAuthors.authorId} = ${authors.id})`,
      only ? inArray(authors.id, only) : undefined,
    ))
    .orderBy(authors.slug);
  // 흔한 이름 — 서재에 같은 이름의 저자 행이 둘 이상(이 열의 저자만 읽어도 서재 전체를 센다 · 합쳐진 행은 세지 않는다)
  const commonNames = new Set((await db.select({ name: authors.name }).from(authors).where(isNull(authors.mergedIntoId)).groupBy(authors.name)
    .having(sql`count(*) > 1`)).map((r) => r.name));
  // 날짜 붙은 저자 관찰(relations.ts 읽기 — 서 있는 것만): 논문 출처 관찰은 칸, 현 소속 관찰은 확인 칸의 날짜·근거. 저자 id는 묶음으로 나눠 묻는다.
  const observations: AuthorObservation[] = [];
  for (let i = 0; i < authorList.length; i += OBSERVATION_CHUNK) {
    observations.push(...(await loadAuthorObservations(db, authorList.slice(i, i + OBSERVATION_CHUNK).map((a) => a.id))));
  }
  const obsPaperIds = [...new Set(observations.flatMap((o) => (o.paperId == null ? [] : [o.paperId])))];
  const paperMeta = new Map(obsPaperIds.length === 0 ? [] : (await db
    .select({ id: papers.id, title: papers.title, publicationDate: papers.publicationDate })
    .from(papers)
    .where(inArray(papers.id, obsPaperIds))).map((p) => [p.id, p] as const));
  const obs = observationCells(observations, fold, (id) => paperMeta.get(id), then);
  cells.push(...obs.cells);
  const unfolded = new Map<string, UnfoldedName[]>();
  const noteUnfolded = (u: UnfoldedName) => unfolded.set(u.authorId, [...(unfolded.get(u.authorId) ?? []), u]);
  obs.unfolded.forEach(noteUnfolded);
  const checksByAuthor = new Map<string, AuthorObservation[]>();
  for (const o of observations) {
    if (!(CURRENT_AFFILIATION_SOURCES as readonly string[]).includes(o.source)) continue;
    checksByAuthor.set(o.authorId, [...(checksByAuthor.get(o.authorId) ?? []), o]);
  }
  const identity = new Map<string, PersonIdentity>();
  const authorRows: ColumnAuthor[] = authorList.map((a) => {
    const verified = a.verdict != null && VERIFIED_VERDICTS.includes(a.verdict);
    identity.set(a.id, { verified, ambiguousVerdict: a.verdict === "ambiguous", commonName: !verified && (commonNames.has(a.name) || a.s2AuthorId == null) });
    const cur = a.currentAffiliation?.trim() ?? "";
    if (cur === "") return { id: a.id, slug: a.slug, name: a.name, currentInstId: null };
    const seen = confirmedObservationOf(checksByAuthor.get(a.id) ?? [], a.id, cur);
    const date = seen?.validFrom != null && yearStr(seen.validFrom) ? seen.validFrom : null;
    const currentInstId = fold(cur) ?? null;
    if (currentInstId == null) noteUnfolded({ authorId: a.id, raw: aliasKey(cur), date, source: seen?.source ?? "author_verify", paperId: null });
    return {
      id: a.id, slug: a.slug, name: a.name, currentInstId, currentDate: date,
      currentThenId: currentInstId == null ? null : then(cur, date) ?? currentInstId, currentRaw: cur,
      currentCheck: seen ? checkNoteOf(seen) : null,
    };
  });
  return { columns: buildAuthorColumns(cells, authorRows, { tail: opts.tail }), insts, family, ctx, identity, unfolded };
}

/** 칸 열 — 접기 none(지금 그 기관) 또는 family(계열 맨 위) · tail이면 확인 칸. pre: 같은 요청에서 이미 읽은 기관 전량(InstitutionPreload — 결과 동일). */
export async function loadAuthorColumns(db: Db, opts: MoveOptions, pre?: InstitutionPreload): Promise<AuthorColumn[]> {
  const m = await loadColumnMaterial(db, { tail: opts.tail }, pre);
  return opts.fold === "family" ? foldColumns(m.columns, m.family) : m.columns;
}

/** 자리 책 — 저자마다 자리 한 벌(slug 순)과 그것을 읽는 기관 지식. */
export type PositionsBook = {
  authors: AuthorPositions[];
  byId: Map<string, AuthorPositions>;
  /** 접기 none 열(확인 칸 = opts.checks) — 같은 재료를 열로 읽는 소비처(이동 그래프 등)용 */
  columns: AuthorColumn[];
  insts: Map<string, InstitutionRow>;
  family: InstitutionFamily;
  ctx: PositionContext;
};

/** 자리 책 읽기 — checks = 확인 칸(현 소속)을 넣나(스포트라이트 "기관을 옮긴 저자"는 넣지 않는다 — 논문 근거만) · authorIds = 그 저자들만. */
export async function loadPositionsBook(
  db: Db, opts: { checks: boolean; authorIds?: readonly string[] }, pre?: InstitutionPreload,
): Promise<PositionsBook> {
  const m = await loadColumnMaterial(db, { tail: opts.checks, authorIds: opts.authorIds }, pre);
  const list = m.columns.map((c) => positionsOf(c, m.ctx, { identity: m.identity.get(c.authorId), unfolded: m.unfolded.get(c.authorId) }));
  return { authors: list, byId: new Map(list.map((p) => [p.authorId, p] as const)), columns: m.columns, insts: m.insts, family: m.family, ctx: m.ctx };
}

/** 논문들의 틀·저자 목록(서재 저자 — 위치 순). onlyAuthors를 주면 그 저자만 싣는다(기관 도우미 — 후보 저자). */
async function paperPositionsFor(
  db: Db, paperIds: readonly string[], book: PositionsBook, onlyAuthors?: ReadonlySet<string>,
): Promise<PaperPositions[]> {
  const ids = [...new Set(paperIds)];
  if (ids.length === 0) return [];
  const paperRows = await db
    .select({ id: papers.id, title: papers.title, publicationDate: papers.publicationDate, printed: papers.printedAffiliations })
    .from(papers).where(inArray(papers.id, ids));
  const authorRows = await db
    .select({
      paperId: paperAuthors.paperId, id: authors.id, slug: authors.slug, name: authors.name, position: paperAuthors.position,
      affiliations: paperAuthors.affiliations,
    })
    .from(paperAuthors).innerJoin(authors, eq(authors.id, paperAuthors.authorId))
    .where(inArray(paperAuthors.paperId, ids))
    .orderBy(asc(paperAuthors.paperId), asc(paperAuthors.position));
  const linkRows = await db.select({ paperId: paperInstitutions.paperId, institutionId: paperInstitutions.institutionId })
    .from(paperInstitutions).where(inArray(paperInstitutions.paperId, ids));
  const authorsByPaper = new Map<string, PaperAuthorRef[]>();
  for (const r of authorRows) {
    if (onlyAuthors && !onlyAuthors.has(r.id)) continue;
    authorsByPaper.set(r.paperId, [...(authorsByPaper.get(r.paperId) ?? []), { id: r.id, slug: r.slug, name: r.name, position: r.position, affiliations: r.affiliations }]);
  }
  const linksByPaper = new Map<string, string[]>();
  for (const l of linkRows) linksByPaper.set(l.paperId, [...(linksByPaper.get(l.paperId) ?? []), l.institutionId]);
  return paperRows
    .map((p) => paperPositionsOf(
      paperFrameOf({ id: p.id, title: p.title, publicationDate: p.publicationDate, printed: p.printed ?? null, linkedInstitutionIds: linksByPaper.get(p.id) ?? [] }, book.ctx.topOf),
      authorsByPaper.get(p.id) ?? [], book.byId, book.ctx,
    ))
    .sort((a, b) => cmpStr(a.frame.paperId, b.frame.paperId));
}

/** 논문 도우미 읽기 — 넘긴 논문 중 서재에 있는 것마다 항목(저자 전부의 자리 · 그 논문 뒤 자리). 자리는 그 논문 저자들 것만 읽는다. */
export async function loadPaperPositions(
  db: Db, paperIds: readonly string[], pre?: InstitutionPreload,
): Promise<{ papers: Map<string, PaperPositions>; book: PositionsBook }> {
  const ids = [...new Set(paperIds)];
  const authorIds = ids.length === 0 ? [] : (await db.select({ id: paperAuthors.authorId }).from(paperAuthors)
    .where(inArray(paperAuthors.paperId, ids))).map((r) => r.id);
  const book = await loadPositionsBook(db, { checks: true, authorIds }, pre);
  const list = await paperPositionsFor(db, ids, book);
  return { papers: new Map(list.map((p) => [p.frame.paperId, p] as const)), book };
}

/** 기관 도우미 읽기 — scope family는 산하를 둔 기관이면 계열 구성원 전부, 그 밖(잎·direct)은 이 기관 하나. 서재에 없는 기관이면 빈 결과. */
export async function loadInstitutionBefore(
  db: Db, institutionId: string, scope: "family" | "direct", pre?: InstitutionPreload,
): Promise<InstitutionBefore & { book: PositionsBook }> {
  const book = await loadPositionsBook(db, { checks: true }, pre);
  const familyWide = scope === "family" && book.family.isParent(institutionId);
  if (!book.insts.has(institutionId)) return { institutionId, familyWide, rows: [], verifiedOnly: [], book };
  const target = new Set(familyWide ? book.family.membersOf(institutionId) : [institutionId]);
  // 후보 = 이 기관(범위)에 자리나 함께 적힘이 있는 사람(검증기가 모호하다고 판정한 사람은 논문 도우미가 어차피 비운다)
  const candidates = new Set(book.authors
    .filter((p) => !p.identity.ambiguousVerdict && p.runs.some((r) => target.has(r.institutionId) || r.coListedWith.some((c) => target.has(c.institutionId))))
    .map((p) => p.authorId));
  if (candidates.size === 0) return { institutionId, familyWide, rows: [], verifiedOnly: [], book };
  const paperIds = (await db.select({ paperId: paperAuthors.paperId }).from(paperAuthors).where(inArray(paperAuthors.authorId, [...candidates]))).map((r) => r.paperId);
  const list = await paperPositionsFor(db, paperIds, book, candidates);
  return { ...institutionBeforeOf(target, list, familyWide, institutionId), book };
}

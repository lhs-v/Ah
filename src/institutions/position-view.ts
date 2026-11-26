/**
 * 자리 줄의 보이는 재료(기관 스펙 §17 — 방향 A "자리 줄" · 2026-11-16 사용자 승인). 재료는 자리 한 벌(positions.ts §16.6)뿐이다 — 여기는
 * 그 결과를 고르고 말(position-words.ts — §17.1 용어집)로 바꿀 뿐 저자 칸을 다시 접지 않는다. 그리는 부품은 app/position-line.tsx(자리 줄) ·
 * app/person-card.tsx(사람 카드 · 출처 줄)다.
 *   - 논문 저자 블록(§17.4 논문 · B 사람 미리보기 — 2026-11-18 사용자 결정): 저자 순서대로 `이름 · 그때 소속 · 길`. 길 = 이 논문 뒤 다른 계열
 *     자리(처음 적힌 해 · 확인 달 — 출처 있는 지금 소속 확인은 마지막 자리) · 누르면 사람 카드. 저자 7명 이상이면 요약 줄(기관별 수 · 이 논문 뒤
 *     다른 기관 · 지금 소속이 확인된 저자) 뒤로 줄을 접는다. 팀 이름만 적힌 논문은 `저자 N명 · 논문에는 팀 이름 X만 적힘`.
 *   - 기관 페이지(§17.4 기관): 논문 목록 둘(X가 소속으로 적힌 논문 · 저자가 X로 오기 전에 쓴 논문 — 기관 도우미 institutionBeforeOf) ·
 *     사람 표 한 벌(고르기 넷 — 사람 수 peopleAt와 같은 셈 · 사람마다 사람 카드) · 흐름 요약 · 머리 수(아래 블록과 같은 값).
 *     단계(peopleLevel): 산하 없는 맨 위 기관과 산하를 둔 기관의 기본 범위는 계열(family — 산하는 같은 기관으로 접는다), 산하 기관 페이지와
 *     "X 자체" 범위는 기관(institution) 단계다(§16.6 "산하 기관 페이지는 institution 단계를 읽는다").
 *   - 출처 줄(§17.3): 그 자리의 근거 — 판·개정판(arXiv 판 링크)·각주의 원문 인용 · 다른 논문(제목 링크) · 확인(출처 페이지의 문장 또는
 *     "출처 페이지 기록 없음") · 덧말(함께 적힘 · 동명이인 의심) · Semantic Scholar 프로필(날짜 없음 — 저자 머리만).
 *   - 그때 이름(§17.1 규칙 6): 줄·칸은 그때 이름만 — 합쳐진 사실은 줄마다 사실(MergeFact)로 싣고 블록 끝 덧말 한 번(position-words mergeNoteTexts).
 * 링크는 경로만 싣는다 — ?from=은 그리는 부품이 단다(이 모듈은 화면 층을 모른다). 순수 코어(DB 0 — 테스트가 바로 부른다) + 로더 셋
 * (loadPaperAuthorBlock · loadInstitutionPositions · loadAuthorPositions).
 */
import { asc, eq, inArray } from "drizzle-orm";
import { authors, paperAuthors, papers, type PrintedAffiliations } from "@/db/schema";
import type { Db } from "@/db/client";
import { cmpStr } from "@/lib/cmp";
import { yearStr } from "@/lib/year";
import type { InstitutionPreload, InstitutionRow } from "./rebuild";
import { authorListMismatch, bylineEntries, readOf } from "./printed-shape";
import {
  evidenceOf, loadInstitutionBefore, loadPaperPositions, loadPositionsBook, peopleAt,
  type AuthorPositions, type BeforeRow, type LaterPosition, type MoveCell, type PaperAuthorPositions, type PeopleAt,
  type PositionContext, type PositionEvidence, type PositionRun, type PositionsBook, type RunLevel,
} from "./positions";
import {
  AMBIGUOUS_NOTE, CO_LISTED_NOTE, EMPTY_CELL, NOW_AFFILIATION_HEAD, NOW_AFFILIATION_NONE, NO_AFFILIATION, PAPER_ORG_SUFFIX, PEOPLE_VIEWS,
  READING_STATE_TEXT, S2_PROFILE_TEXT, TEAM_ONLY_ROW, THEN_PREFIX, arrivedFlowHead, asideParts, authorSlotText, beforeRowText,
  bylineSuffix, bylineText, checkParen, checkSourceText, checkText, coauthorTail, departedFlowHead, laterSummaryHead, mismatchText, moreItems,
  morePeople, morePlaces, noAffiliationCount, nowCheckedText, otherPaperParts, ownFootnoteText, ownRevisionText, pageDateText,
  papersCount, printedInstitutionsText, teamAlsoText, teamOnlyText, yearOfDate, yearSpan, yearWhen,
  checkMonthsText, nowSummaryHead, unionMergeFacts,
  type MergeFact, type PeopleView, type ReadingState,
} from "./position-words";

// ── 보이는 재료(직렬화 가능 — 서버가 세우고 클라 부품이 그린다) ─────────────────────────────────

/** 줄 조각 — 글 하나. href = 링크(안 링크는 경로만 — 부품이 ?from=을 싣는다) · external = 밖 링크. tone 기본 = 칸의 기본 색
 *  (이름·기관 칸 --text · 해와 덧말 칸 --muted). fixed = 칸이 좁을 때 줄지 않는 꼬리(표 칸의 `(2017년)` — 기관 이름이 먼저 말줄임된다).
 *  join = 다음 조각과 한 덩이(요약·흐름의 `기관 이름 N명` — 줄은 덩이 사이에서만 바뀐다). */
/** unit = 한 덩이(안에서 줄을 바꾸지 않는다 — 덩이 앞뒤에서만, 덩이가 줄보다 길 때만 안에서). 사람 표 "적힌 해" 칸의 `2017–2022` ·
 *  `7편` · `2026년 11월 확인`과 논문 행 덧말이 쓴다 — 좁은 칸에서 확인 달이 말줄임으로 사라지지 않게(코디네이터 11-18). */
export type Seg = { text: string; href?: string; external?: boolean; tone?: "text" | "muted"; fixed?: boolean; join?: boolean; unit?: boolean };

/** 덩이 사이 구분 — `·`는 앞 덩이에 붙고(줄 머리에 `·`가 오지 않게) 줄은 그 뒤에서만 바뀐다. */
const UNIT_SEP = "\u00a0· ";

/** 덩이들을 `·`로 잇는다(muted). */
function unitSegs(parts: readonly string[]): Seg[] {
  return parts.flatMap((t, i) => [...(i > 0 ? [{ text: UNIT_SEP, tone: "muted" as const }] : []), { text: t, tone: "muted" as const, unit: true }]);
}
/** 출처 칸 한 항목 — 앞말(조각) · 원문 인용(따옴표 안 · 없으면 null) · 링크(arXiv 판 · 확인한 페이지 — aria = 글이 `↗`뿐인 링크의 이름).
 *  quoteJoin = 앞말과 인용 사이(기본 ` — ` · 확인은 `…의 문장 "…"`이라 빈칸 하나). */
export type SourceItem = {
  parts: Seg[]; quote: string | null; quoteJoin?: " " | " — ";
  links: { label: string; href: string; external: boolean; aria?: string }[];
  /** 항목 끝 덧말(확인의 `페이지에 적힌 날짜 2024년 3월`) */
  tail?: string;
};
export type SourcePanel = { items: SourceItem[]; notes: string[] };

/** 사람 카드의 한 줄 — 소속 이력 줄(§17.2 저자 꼴) + 그 줄의 가장 늦은 근거 한 줄 · 나머지 근거 수 · 덧말(함께 적힘). */
export type CardLine = { key: string; cells: Seg[][]; role?: "head" | "sub"; source: SourceItem | null; more: number; notes: string[] };
/** 사람 카드(§17.3 — B 사람 미리보기) — 제목(`P의 소속 이력`)과 도움말은 그리는 부품이 이름으로 짓는다(position-words). notes = 카드 덧말
 *  (동명이인 의심) · merged = 카드에 그때 이름으로 선 합쳐진 기관(카드 끝 덧말 한 번). */
export type PersonCard = { name: string; authorHref: string; lines: CardLine[]; notes: string[]; merged: MergeFact[] };

/** 자리 줄 한 줄 — cells[0] = 줄 머리(사람 이름 · 저자 페이지는 기관 이름), 그 뒤 칸들. compact = 좁은 칸의 둘째 줄(없으면 cells[1..]을 잇는다).
 *  role(줄 꼴 — 저자 소속 이력): head = 묶음 머리(회사 이름 한 줄 · 출처 없음) · sub = 그 아래 줄(들여 쓴다).
 *  sources = 그 자리의 출처(저자 소속 이력 — 그 줄 바로 아래 펴는 칸) · card = 그 사람의 사람 카드(기관 사람 표 · 지도 카드 — 사슬을 누르면) ·
 *  merged = 이 줄에 그때 이름으로 선 합쳐진 기관(블록 끝 덧말 한 번의 재료 — §17.1 규칙 6). */
export type PositionLineView = {
  key: string; cells: Seg[][]; compact?: Seg[]; role?: "head" | "sub";
  sources?: SourcePanel | null; card?: PersonCard | null; merged?: MergeFact[];
};

// ── 공용 ─────────────────────────────────────────────────────────────────────────────────────

type Insts = ReadonlyMap<string, Pick<InstitutionRow, "id" | "slug" | "name">>;
const nameOf = (insts: Insts, id: string): string => insts.get(id)?.name ?? id;
const instHref = (insts: Insts, id: string): string | undefined => {
  const slug = insts.get(id)?.slug;
  return slug ? `/institutions/${slug}` : undefined;
};
const authorHref = (slug: string): string => `/authors/${slug}`;
const paperHref = (id: string): string => `/papers/${id}`;
/** 그때 이름의 링크 — 흡수된 기관 페이지는 흡수처로 넘기므로 지금 기관으로 바로 간다. */
const thenHref = (insts: Insts, ctx: PositionContext, thenId: string): string | undefined => instHref(insts, ctx.nowOf(thenId)?.id ?? thenId);

/** 그때 이름 조각 — `Google Brain` 하나(§17.1 규칙 6 — 그때 이름만. 합쳐진 사실은 mergeFactsOf → 블록 끝 덧말 한 번 · 옛 `, 지금은 X`는 그 사람이
 *  지금 X에 있다는 말로 읽혀 걷었다, 사용자 11-18). 링크는 지금 그 기관(흡수된 기관 페이지는 흡수처로 넘긴다). */
function thenSegs(insts: Insts, ctx: PositionContext, thenId: string): Seg[] {
  return [{ text: nameOf(insts, thenId), href: thenHref(insts, ctx, thenId), tone: "text" }];
}

/** 합쳐진 기관 사실 — 그때 이름들 중 그 뒤 다른 기관에 흡수된 것마다 하나(처음 나온 순서 · 중복 없이). */
export function mergeFactsOf(insts: Insts, ctx: PositionContext, thenIds: Iterable<string>): MergeFact[] {
  const out: MergeFact[] = [];
  for (const id of new Set(thenIds)) {
    const now = ctx.nowOf(id);
    if (!now || now.id === id) continue;
    const name = nameOf(insts, id);
    if (!out.some((f) => f.name === name)) out.push({ name, into: nameOf(insts, now.id), since: now.since });
  }
  return out;
}

/** 출처 줄에 쓰는 논문 정보(제목 · arXiv 번호 — 판 링크). */
export type SourcePaper = { title: string | null; arxivId: string | null };

const hostOf = (url: string): string => {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
};
const arxivLinks = (arxivId: string | null | undefined, version: string | null): SourceItem["links"] => {
  const id = arxivId?.trim();
  return id && version && /^v\d+$/.test(version) ? [{ label: `arXiv ${version} ↗`, href: `https://arxiv.org/abs/${id}${version}`, external: true }] : [];
};

/** 확인의 보이는 달 — 우리가 확인한 날(CheckNote.confirmedAt — 페이지를 받은 날), 모르면 칸 날짜. 페이지가 밝힌 날(asOf)은 출처 줄 덧말로만
 *  (사용자 11-18: "2024년 3월 확인"은 그때 우리가 확인한 것처럼 읽힌다). */
export const checkedOn = (e: Pick<PositionEvidence, "date" | "check">): string | null => e.check?.confirmedAt ?? e.date;

/**
 * 근거 하나 → 출처 줄 항목(§17.3). ownPaperId = 지금 보는 논문(그 논문 자신의 개정판·각주는 "개정판 · 판 각주"로 짧게, 다른 논문은 제목 링크).
 * 다른 논문 첫 판의 인용은 그 논문에 그 저자로 적힌 이름, 개정판·각주는 인쇄 원문 조각(없으면 이름).
 */
export function evidenceItem(e: PositionEvidence, ownPaperId: string | null, papersById: ReadonlyMap<string, SourcePaper>): SourceItem {
  if (e.kind === "check") {
    const url = e.check?.url ?? null;
    const sourced = url != null && e.check?.quote != null;
    const host = sourced ? hostOf(url) : null;
    const asOf = e.check?.asOf ?? null;
    return {
      parts: [{ text: checkSourceText(checkedOn(e), host) }],
      quote: sourced ? e.check!.quote : null, quoteJoin: " ",
      links: sourced ? [{ label: "↗", href: url, external: true, aria: `${host} 열기` }] : [],
      tail: asOf && /^\d{4}/.test(asOf) ? pageDateText(asOf) : undefined,
    };
  }
  const date = e.date ?? "";
  const quote = (e.kind === "paper" ? e.raw : e.printed ?? e.raw) ?? null;
  const paper = e.paperId ? papersById.get(e.paperId) : undefined;
  const links = e.kind === "paper" ? [] : arxivLinks(paper?.arxivId, e.version);
  if (e.paperId != null && e.paperId === ownPaperId && e.kind !== "paper") {
    return { parts: [{ text: e.kind === "footnote" ? ownFootnoteText(date) : ownRevisionText(date) }], quote, links };
  }
  const { before, after } = otherPaperParts(e.kind, date);
  const title = paper?.title ?? (e.title !== "" ? e.title : null) ?? "제목 없는 논문";
  return {
    parts: [{ text: before }, { text: title, href: e.paperId ? paperHref(e.paperId) : undefined, tone: "text" }, { text: after }],
    quote, links,
  };
}

/** 근거 목록 → 항목(앞에서 max개 · 나머지는 수 한 줄). */
function evidenceItems(list: readonly PositionEvidence[], max: number, ownPaperId: string | null, papersById: ReadonlyMap<string, SourcePaper>): SourceItem[] {
  const items = list.slice(0, max).map((e) => evidenceItem(e, ownPaperId, papersById));
  if (list.length > max) items.push({ parts: [{ text: moreItems(list.length - max).trim() }], quote: null, links: [] });
  return items;
}

/** 이름과 수 여럿 → `A 7명 · B 2명` + ` 외 N곳`(앞에서 max개). */
function countSegs(entries: readonly { text: string; href?: string; n: number }[], max: number): Seg[] {
  const segs: Seg[] = [];
  entries.slice(0, max).forEach((e, i) => {
    if (i > 0) segs.push({ text: " · ", tone: "muted" });
    segs.push({ text: e.text, href: e.href, tone: "text", join: true }, { text: `\u00a0${e.n}명`, tone: "muted" });
  });
  if (entries.length > max) segs.push({ text: morePlaces(entries.length - max), tone: "muted" });
  return segs;
}

/** 열쇠마다 서로 다른 사람 수 — 많은 순 → 이름(코드유닛). key = 기관 id(원장 밖 글자는 `raw:` 앞붙임 — 합쳐진 기관 덧말의 재료). */
function countBy<T>(list: readonly T[], keysOf: (x: T) => { key: string; text: string; href?: string }[]): { key: string; text: string; href?: string; n: number }[] {
  const m = new Map<string, { text: string; href?: string; who: Set<number> }>();
  list.forEach((x, idx) => {
    for (const k of keysOf(x)) {
      const e = m.get(k.key) ?? { text: k.text, href: k.href, who: new Set<number>() };
      e.who.add(idx);
      m.set(k.key, e);
    }
  });
  return [...m].map(([key, e]) => ({ key, text: e.text, href: e.href, n: e.who.size })).sort((a, b) => b.n - a.n || cmpStr(a.text, b.text));
}

/** 근거 논문의 제목·arXiv 번호. */
async function loadSourcePapers(db: Db, ids: readonly string[]): Promise<Map<string, SourcePaper>> {
  const uniq = [...new Set(ids)];
  if (uniq.length === 0) return new Map();
  const rows = await db.select({ id: papers.id, title: papers.title, arxivId: papers.arxivId }).from(papers).where(inArray(papers.id, uniq));
  return new Map(rows.map((r) => [r.id, { title: r.title, arxivId: r.arxivId }] as const));
}

// ── 논문 저자 블록(§17.4 논문 · B 사람 미리보기 — 2026-11-18 사용자 결정) ─────────────────────────────────────────
// 줄은 짧게(이름 · 그때 소속 · 길) · 길을 누르면 사람 카드(그 사람의 소속 이력 + 줄마다 출처). 출처(페이지 주소 · 문장)가 있는 지금 소속 확인은 그
// 저자의 마지막 자리로 길에 선다 — §16.6 "저자 검증뿐인 자리는 한눈 자리에 서지 않는다"를 길에서는 푼다. 출처 없는 확인은 길 · 카드 · 요약 어디에도
// 서지 않는다(§17.1 "출처 보이기 — B").

/** 저자 7명 이상이면 요약 줄 뒤로 줄을 접는다(§17.4). */
export const AUTHOR_SUMMARY_MIN = 7;
const SUMMARY_PLACES = 4;
const LATER_PLACES = 3;
/** 길의 점 수 — 앞에서 셋(지금 소속 점은 늘 남긴다). */
const TRAIL_POINTS = 3;
/** 사람 카드 한 줄의 근거 — 전부 읽어 가장 늦은 것 하나 + 나머지 수(`외 N건`). */
const CARD_EVIDENCE = 99;

/** 논문에 적힌 소속을 읽은 사실(논문 허브 paper-hub-data printedState의 투영). */
export type PaperReadingFacts = { state: ReadingState; mismatch: boolean; refetching: boolean };

/** 길의 한 점 — 계열 하나: 그때 이름 · 처음 적힌 해(인쇄 근거) · 확인 달(checkText의 글 — 우리가 확인한 달) · 함께 적힘 · 이 논문의 그때 소속과
 *  같은 계열(맨 앞이면 이름을 되풀이하지 않는다 — `OpenAI (2026년 11월 확인)`). 말은 position-words trailWhenText. */
export type TrailPoint = { name: string; year: string | null; check: string | null; coListed: boolean; sameAsThen: boolean };

/** 저자 한 줄 — 이름(저자 페이지 링크) · 그때 소속(그때 이름만 — 기관 칸을 비우는 논문이면 null) · 길 · 길에 서지 못한 계열 수(` 외 N곳`) ·
 *  사람 카드(길이 있을 때만 — 길이 누르는 곳이다). */
export type PaperAuthorRow = { key: string; name: Seg[]; then: Seg[] | null; trail: TrailPoint[]; trailMore: number; card: PersonCard | null };

export type PaperAuthorBlock = {
  total: number;
  /** 블록 위 한 줄씩(팀 이름도 적힘 · 저자 표시 없이 적힌 기관 · 저자 목록 어긋남 · 읽기 상태) */
  notes: string[];
  /** 요약 줄(저자 7명 이상 또는 팀 이름만 적힌 논문) — 기관별 수 · 이 논문 뒤 다른 기관 · 지금 소속이 확인된 저자(줄마다 조각) */
  summary: Seg[][];
  /** 요약이 있고 저자가 7명 이상이면 줄은 `저자 N명 모두 보기` 뒤에 접힌다 */
  collapsed: boolean;
  rows: PaperAuthorRow[];
  /** 블록에 그때 이름으로 선 합쳐진 기관(줄의 그때 소속 · 길의 점 · 요약의 기관) — 블록 끝 덧말 한 번(§17.1 규칙 6) */
  merged: MergeFact[];
};

export type PaperBlockInput = {
  paperId: string;
  printed: PrintedAffiliations | null;
  facts: PaperReadingFacts;
  /** 자리 한 벌의 논문 도우미 결과(저자 순서) */
  authors: readonly PaperAuthorPositions[];
  insts: Insts;
  ctx: PositionContext;
  /** 근거 논문(제목 · arXiv 번호) — 사람 카드의 출처 줄 */
  papersById: ReadonlyMap<string, SourcePaper>;
  /** 저자 id → 그 사람의 자리 한 벌(지금 소속 확인 · 사람 카드의 소속 이력) */
  people: ReadonlyMap<string, AuthorPositions>;
};

/** 요약 둘째 줄에 서는 뒤 자리 — 저자 검증뿐이 아닌 것(§16.6) · 논문 날짜 뒤 가까운 순(같은 날이면 자리 순서 그대로). */
export function glanceLater(a: Pick<PaperAuthorPositions, "later">): LaterPosition[] {
  return a.later
    .map((l, i) => ({ l, i }))
    .filter(({ l }) => !l.verifiedOnly)
    .sort((x, y) => cmpStr(x.l.firstSeen.date ?? "9999", y.l.firstSeen.date ?? "9999") || x.i - y.i)
    .map(({ l }) => l);
}

/** 이 논문 칸(그 저자의 이 논문 소속)과 그 칸의 그때 이름들(주 소속 → 같은 쪽에 함께 적힌 기관). */
function paperCellOf(a: PaperAuthorPositions, paperId: string) {
  const cell = a.atPaper?.cells.find((c) => c.paperId === paperId && c.source === "paper") ?? null;
  return { cell, thenIds: cell ? [...new Set([cell.thenId, ...cell.pageMates.map((m) => m.thenId)])] : [] };
}

/** 그때 소속 칸 — 이 논문 칸의 그때 이름(같은 쪽에 함께 적힌 기관까지 — 이름만 잇는다 · 규칙 6) · 원장에 없는 이름은 적힌 그대로 ·
 *  quiet면 칸을 비운다(null). */
function thenCellOf(a: PaperAuthorPositions, input: PaperBlockInput, quiet: boolean): Seg[] | null {
  const { insts, ctx, paperId } = input;
  const { thenIds } = paperCellOf(a, paperId);
  if (thenIds.length > 0) return thenIds.flatMap((id, i): Seg[] => [...(i > 0 ? [{ text: ", ", tone: "muted" as const }] : []), ...thenSegs(insts, ctx, id)]);
  if (a.printed.length > 0 && !input.facts.mismatch) return [{ text: a.printed.join(", "), tone: "text" }];
  return quiet ? null : [{ text: NO_AFFILIATION, tone: "muted" }];
}

const nonEmpty = (s: string | null | undefined): boolean => s != null && s.trim() !== "";
/** 출처가 있는 확인 — 주소와 문장이 둘 다 있다(relations.ts observationAffiliationSource와 같은 규칙). */
export const isSourcedCheck = (e: Pick<PositionEvidence, "kind" | "check">): boolean =>
  e.kind === "check" && nonEmpty(e.check?.url) && nonEmpty(e.check?.quote);

/** 그 사람의 지금 소속 확인 — 마지막 자리(계열 단계) 안의 마지막 확인이 출처 있는 것일 때만(저자 머리 authorNow와 같은 셈). 검증기가 모호하다고
 *  판정한 사람은 없다(논문 도우미가 그 사람의 뒤 자리를 세우지 않는 것과 같다). */
export function sourcedNowOf(p: AuthorPositions | null | undefined): PositionEvidence | null {
  if (!p || p.identity.ambiguousVerdict) return null;
  const lastRun = p.familyRuns[p.familyRuns.length - 1];
  const nowCheck = lastRun ? [...lastRun.evidence].reverse().find((e) => e.kind === "check") ?? null : null;
  return nowCheck && isSourcedCheck(nowCheck) ? nowCheck : null;
}

/** 사람 카드의 자리 한 벌 — 출처 없는 확인 칸을 뺀다(카드에도 서지 않는다). */
function withoutUnsourcedChecks(p: AuthorPositions): AuthorPositions {
  const keep = (rs: readonly PositionRun[]): PositionRun[] => rs
    .map((r) => ({ ...r, cells: r.cells.filter((c) => c.basis !== "confirmed" || (nonEmpty(c.check?.url) && nonEmpty(c.check?.quote))), evidence: r.evidence.filter((e) => e.kind !== "check" || isSourcedCheck(e)) }))
    .filter((r) => r.cells.length > 0);
  return { ...p, runs: keep(p.runs), familyRuns: keep(p.familyRuns) };
}

/**
 * 사람 카드(§17.3 — 한 벌: 논문 저자 줄 · 기관 사람 표 · 지도 오간 사람 카드) — 저자 소속 이력(§17.2 저자 꼴)과 같은 줄 + 줄마다 가장 늦은 근거
 * 한 줄(확인이 있으면 그 확인 · 나머지는 수) · 동명이인 의심 덧말 · 카드에 그때 이름으로 선 합쳐진 기관. ownPaperId = 지금 보는 논문(그 논문 자신의
 * 개정판·각주는 "개정판 · 판 각주"로 짧게 — 다른 자리는 null).
 */
export function personCardOf(
  p: AuthorPositions, input: { insts: Insts; ctx: PositionContext; papersById: ReadonlyMap<string, SourcePaper> }, ownPaperId: string | null = null,
): PersonCard {
  const lines = authorHistory({ positions: withoutUnsourcedChecks(p), insts: input.insts, ctx: input.ctx, papersById: input.papersById }, CARD_EVIDENCE, ownPaperId);
  return {
    name: p.name, authorHref: authorHref(p.slug),
    lines: lines.map((l) => {
      const items = l.sources?.items ?? [];
      return { key: l.key, cells: l.cells, role: l.role, source: items[items.length - 1] ?? null, more: Math.max(0, items.length - 1), notes: l.sources?.notes ?? [] };
    }),
    notes: p.ambiguousPerson ? [AMBIGUOUS_NOTE] : [],
    merged: unionMergeFacts(lines.map((l) => l.merged)),
  };
}

/**
 * 저자 한 명의 줄(순수) — 그때 소속 · 길(이 논문 뒤 다른 계열 자리 + 출처 있는 지금 소속 확인 — 마지막 자리) · 사람 카드. quiet = 기관 칸을 비운다
 * (팀 이름만·저자 목록 어긋남·아직 못 읽음 — 블록 위 한 줄이 까닭을 말한다). shown = 줄에 그때 이름으로 선 기관 id(블록 끝 합쳐진 기관 덧말의 재료).
 */
export function paperAuthorRow(a: PaperAuthorPositions, input: PaperBlockInput, quiet: boolean): { row: PaperAuthorRow; shown: string[] } {
  const { insts, ctx, paperId } = input;
  const p = input.people.get(a.authorId);
  const now = sourcedNowOf(p);
  const nowObs = now?.observationId ?? null;
  const isNow = (e: PositionEvidence): boolean => now != null && e.kind === "check" && e.observationId === nowObs;
  // 다른 때 소속 — 인쇄 근거가 있는 뒤 자리 + 출처 있는 확인뿐인 뒤 자리(지금 소속이 아닌 것) · 인쇄 근거의 첫 날짜(확인뿐이면 확인한 날) 순
  const firstPrinted = (l: LaterPosition) => l.evidence.find((e) => e.kind !== "check") ?? null;
  const later = a.later
    .map((l, i) => ({ l, i, printed: firstPrinted(l) }))
    .filter(({ l, printed }) => printed != null || (l.evidence.every((e) => e.kind === "check") && l.evidence.some((e) => isSourcedCheck(e) && !isNow(e))))
    .sort((x, y) => cmpStr((x.printed ?? x.l.evidence[0]).date ?? "9999", (y.printed ?? y.l.evidence[0]).date ?? "9999") || x.i - y.i);
  // 길 — 뒤 계열마다 한 점(처음 적힌 해 · 함께 적힘) · 지금 소속 확인은 같은 계열 점에 붙이거나 새 점(이 논문의 그때 소속과 같은 계열이면 이름 없이)
  const { thenIds } = paperCellOf(a, paperId);
  const thenFamilies = new Set(thenIds.map((id) => ctx.topOf(ctx.nowOf(id)?.id ?? id)));
  const points: (TrailPoint & { familyId: string; thenId: string })[] = [];
  for (const { l, printed } of later) {
    if (points.some((pt) => pt.familyId === l.familyId)) continue;
    const check = printed ? null : l.evidence.find((e) => isSourcedCheck(e) && !isNow(e)) ?? null;
    const thenId = printed ? printed.thenId : l.thenId;
    points.push({
      familyId: l.familyId, thenId, name: nameOf(insts, thenId), year: printed ? yearOfDate(printed.date) : null,
      check: check ? checkText(checkedOn(check)) : null, coListed: l.kind === "coListed", sameAsThen: thenFamilies.has(l.familyId),
    });
  }
  if (now) {
    const fam = ctx.topOf(ctx.nowOf(now.thenId)?.id ?? now.thenId);
    const at = points.find((pt) => pt.familyId === fam);
    if (at) at.check = checkText(checkedOn(now));
    else points.push({ familyId: fam, thenId: now.thenId, name: nameOf(insts, now.thenId), year: null, check: checkText(checkedOn(now)), coListed: false, sameAsThen: thenFamilies.has(fam) });
  }
  // 길은 앞에서 셋 — 지금 소속 점은 늘 남긴다(마지막 자리)
  let trail = points;
  if (points.length > TRAIL_POINTS) trail = now ? [...points.slice(0, TRAIL_POINTS - 1), points[points.length - 1]] : points.slice(0, TRAIL_POINTS);
  const then = thenCellOf(a, input, quiet);
  // 줄에 그때 이름으로 선 기관 — 그때 소속 칸(비우지 않았으면) · 이름이 보이는 길의 점(맨 앞의 같은 계열 점은 이름 없이 선다)
  const shown = [...(then ? thenIds : []), ...trail.filter((pt, i) => !(i === 0 && pt.sameAsThen)).map((pt) => pt.thenId)];
  return {
    row: {
      key: a.authorId, name: [{ text: a.name, href: authorHref(a.slug) }], then,
      trail: trail.map(({ familyId: _f, thenId: _t, ...pt }) => pt), trailMore: points.length - trail.length,
      card: trail.length > 0 && p ? personCardOf(p, input, paperId) : null,
    },
    shown,
  };
}

/** 논문 저자 블록(순수). */
export function paperAuthorBlock(input: PaperBlockInput): PaperAuthorBlock {
  const { insts, ctx, paperId } = input;
  const total = input.authors.length;
  const reading = readOf(input.printed);
  const mismatch = input.facts.mismatch || (reading != null && authorListMismatch(reading));
  const facts = { ...input.facts, mismatch };
  const byline = reading ? bylineEntries(reading) : [];
  const teams = [...new Set(byline.filter((i) => i.kind === "team").map((i) => i.name.trim()))];
  const others = [...new Set(byline.filter((i) => i.kind !== "team").map((i) => i.name.trim()))];
  const affiliated = (a: PaperAuthorPositions): boolean => paperCellOf(a, paperId).cell != null || (a.printed.length > 0 && !mismatch);
  const anyAffiliation = input.authors.some(affiliated);
  const teamOnly = !mismatch && !anyAffiliation && teams.length > 0;
  const notes: string[] = [];
  if (mismatch) {
    notes.push(mismatchText(facts.refetching));
    if (byline.length > 0) notes.push(printedInstitutionsText([...new Set(byline.map((i) => i.name.trim()))]));
  } else {
    if (!teamOnly && teams.length > 0) notes.push(teamAlsoText(teams));
    if (others.length > 0) notes.push(bylineText(others));
    if (!anyAffiliation && !teamOnly && facts.state !== "read") notes.push(READING_STATE_TEXT[facts.state]);
  }
  const quiet = teamOnly || mismatch || (!anyAffiliation && facts.state !== "read");
  const blockInput = { ...input, facts };
  const built = input.authors.map((a) => paperAuthorRow(a, blockInput, quiet));
  const shown = built.flatMap((b) => b.shown);

  const summary: Seg[][] = [];
  /** 요약에 이름이 선 기관(앞에서 max개) — 합쳐진 기관 덧말의 재료(원장 밖 글자는 뺀다). */
  const shownIn = (entries: readonly { key: string }[], max: number) => shown.push(...entries.slice(0, max).map((e) => e.key).filter((k) => !k.startsWith("raw:")));
  // 사람이 없는 논문(Semantic Scholar 저자 목록이 팀 이름뿐 — 팀 이름은 저자 행이 아니다, 저자 스펙 §17.7)은 수 없이 팀 이름만(§17.1).
  if (teamOnly) summary.push([{ text: total > 0 ? `저자 ${total}명 · ${teamOnlyText(teams)}` : teamOnlyText(teams), tone: "muted" }]);
  else if (total >= AUTHOR_SUMMARY_MIN) {
    const byInst = countBy(input.authors, (a) => {
      const { thenIds } = paperCellOf(a, paperId);
      if (thenIds.length > 0) return thenIds.map((id) => ({ key: id, text: nameOf(insts, id), href: thenHref(insts, ctx, id) }));
      return mismatch ? [] : a.printed.map((n) => ({ key: `raw:${n}`, text: n }));
    });
    const none = quiet ? 0 : input.authors.filter((a) => !affiliated(a)).length;
    const first = countSegs(byInst, SUMMARY_PLACES);
    if (none > 0) first.push({ text: `${first.length > 0 ? " · " : ""}${noAffiliationCount(none)}`, tone: "muted" });
    summary.push(first.length > 0 ? first : [{ text: `저자 ${total}명`, tone: "muted" }]);
    shownIn(byInst, SUMMARY_PLACES);
  }
  if (summary.length > 0) {
    const nearest = input.authors.map((a) => glanceLater(a)[0]).filter((l): l is LaterPosition => l != null);
    if (nearest.length > 0) {
      const places = countBy(nearest, (l) => [{ key: l.thenId, text: nameOf(insts, l.thenId), href: thenHref(insts, ctx, l.thenId) }]);
      summary.push([{ text: `${laterSummaryHead(nearest.length)} — `, tone: "muted" }, ...countSegs(places, LATER_PLACES)]);
      shownIn(places, LATER_PLACES);
    }
    // 셋째 줄 — 지금 소속이 확인된 저자(길의 지금 소속 점과 같은 셈 · 출처 있는 확인만)
    const nows = input.authors.flatMap((a) => { const n = sourcedNowOf(input.people.get(a.authorId)); return n ? [n] : []; });
    if (nows.length > 0) {
      const places = countBy(nows, (n) => [{ key: n.thenId, text: nameOf(insts, n.thenId), href: thenHref(insts, ctx, n.thenId) }]);
      const months = checkMonthsText(nows.map((n) => checkedOn(n))).trim();
      summary.push([
        { text: `${nowSummaryHead(nows.length)} — `, tone: "muted" }, ...countSegs(places, SUMMARY_PLACES),
        ...(months ? [{ text: " ", tone: "muted" as const }, { text: months, tone: "muted" as const, unit: true }] : []),
      ]);
      shownIn(places, SUMMARY_PLACES);
    }
  }
  return {
    total, notes, summary, collapsed: summary.length > 0 && total >= AUTHOR_SUMMARY_MIN, rows: built.map((b) => b.row),
    merged: mergeFactsOf(insts, ctx, shown),
  };
}

/** 논문 저자 블록 로더 — 자리 한 벌의 논문 도우미(그 논문 저자들의 자리 책) + 그 논문의 읽기 원본 + 사람 카드의 근거 논문(제목 · arXiv 번호 —
 *  사람 카드는 그 사람의 소속 이력 전부를 보이므로 근거 논문도 전부). */
export async function loadPaperAuthorBlock(db: Db, paperId: string, facts: PaperReadingFacts, pre?: InstitutionPreload): Promise<PaperAuthorBlock> {
  const { papers: list, book } = await loadPaperPositions(db, [paperId], pre);
  const pp = list.get(paperId);
  const [row] = await db.select({ printed: papers.printedAffiliations }).from(papers).where(inArray(papers.id, [paperId]));
  if (!pp || !row) return { total: 0, notes: [], summary: [], collapsed: false, rows: [], merged: [] };
  const evidencePapers = pp.authors.flatMap((a) => (book.byId.get(a.authorId)?.runs ?? []).flatMap((r) => r.evidence.flatMap((e) => (e.paperId ? [e.paperId] : []))));
  return paperAuthorBlock({
    paperId, printed: row.printed ?? null, facts, authors: pp.authors, insts: book.insts, ctx: book.ctx,
    papersById: await loadSourcePapers(db, [paperId, ...evidencePapers]), people: book.byId,
  });
}

// ── 기관 페이지 ───────────────────────────────────────────────────────────────────────────────

/** 기관 페이지 논문 한 행 — 해 · 제목(두 줄까지) / 둘째 줄(사람 셋 + 외 N명 · 팀 이름으로만 적힘 · 오기 전 사람의 자리). */
export type InstitutionPaperRowView = { paperId: string; year: string | null; title: string; href: string; second: Seg[] };
/** 사람 표 한 행 — 자리 줄(표 꼴: 사람 · 적힌 해 · 오기 전 · 떠난 뒤 — 사슬을 누르면 사람 카드) + 이 행이 서는 고르기. */
export type PeopleRowView = PositionLineView & { views: PeopleView[] };

export type InstitutionPositionsView = {
  /** 이 페이지의 기관 이름(말의 X) */
  name: string;
  level: RunLevel;
  ownPapers: InstitutionPaperRowView[];
  beforePapers: InstitutionPaperRowView[];
  /** 첫째 목록 중 팀 이름으로만 적힌 논문 수(사람 표 아래 설명 · 머리) */
  teamOnlyPapers: number;
  people: PeopleRowView[];
  counts: Record<PeopleView, number>;
  /** 흐름 요약 두 줄(없으면 null) */
  flows: { departed: Seg[] | null; arrived: Seg[] | null };
  /** 머리 수 — 아래 블록과 같은 값(서재 논문 = 첫째 목록 · 사람 = 표 기본 고르기 · 해 = 첫째 목록의 해) */
  header: { papers: number; people: number; years: string | null; allTeamOnly: boolean };
};

/** 첫째 목록 재료 — 기관 링크 논문(lens-queries InstitutionPaperRow의 일부). fallbackAuthors = 링크가 고른 그 기관 저자(자리 칸이 없는 —
 *  날짜 모르는 — 논문에서만 쓴다). */
export type OwnPaperInput = {
  id: string; title: string | null; year: string | null; via: "author_affiliation" | "paper_byline" | "paper_org";
  fallbackAuthors?: readonly { slug: string; name: string }[];
};

/** 범위와 페이지 기관 → 사람 단위 단계(머리주석). */
export function peopleLevel(family: { isParent(id: string): boolean; topOf(id: string): string }, institutionId: string, scope: "family" | "direct"): RunLevel {
  if (family.topOf(institutionId) !== institutionId) return "institution"; // 산하 기관 페이지
  return family.isParent(institutionId) && scope === "direct" ? "institution" : "family";
}

const FLOW_PLACES = 4;
const ROW_PEOPLE = 3;

const runsAt = (p: AuthorPositions, level: RunLevel): PositionRun[] => (level === "family" ? p.familyRuns : p.runs);
const transitionsAt = (p: AuthorPositions, level: RunLevel) => (level === "family" ? p.familyTransitions : p.transitions);
const coKey = (c: PositionRun["coListedWith"][number], level: RunLevel): string => (level === "family" ? c.familyId : c.institutionId);
const byEvidenceDate = (a: PositionEvidence, b: PositionEvidence): number => cmpStr(a.date ?? "9999", b.date ?? "9999");
/** 앞뒤 자리의 때 — 인쇄 근거면 해, 확인이면 우리가 확인한 달(checkedOn). 근거 하나(앞 자리의 마지막 · 뒤 자리의 첫)를 받는다. */
const whenOf = (e: PositionEvidence): string => (e.kind === "check" ? checkText(checkedOn(e)) : yearWhen(yearOfDate(e.date) ?? "?"));
/** 좁은 칸 사슬의 때 — 해, 확인이면 괄호 안 확인 달(화살 뒤에서 옮긴 달로 읽히지 않게 — 사용자 11-18). */
const shortWhen = (e: PositionEvidence): string => (e.kind === "check" ? checkParen(checkText(checkedOn(e))) : yearOfDate(e.date) ?? "");

type PeopleCtx = { x: string; insts: Insts; positions: PositionContext; papersById: ReadonlyMap<string, SourcePaper> };
/** 정렬 재료 — 그 기관 소속으로 적힌 논문 수 · 마지막으로 적힌 날(없으면 확인한 날) · 이름. */
type PeopleSort = { papers: number; last: string; name: string };

/** 사람 한 명의 표 행(순수) — key 기관(단계)의 자리 · 앞뒤 자리 · 사람 카드 · 합쳐진 기관. sort = 표 순서의 재료(사용자 11-18: 편수 많은 순 →
 *  최근 해 → 이름). */
export function peopleRow(
  p: AuthorPositions, key: string, level: RunLevel, views: PeopleView[], ctx: PeopleCtx,
): PeopleRowView & { sort: PeopleSort } {
  const { insts, positions } = ctx;
  const runs = runsAt(p, level);
  const atKey = runs.filter((r) => r.id === key);
  const coAt = runs.flatMap((r) => r.coListedWith.filter((c) => coKey(c, level) === key));
  const printedEvidence = [...atKey.flatMap((r) => r.evidence.filter((e) => e.kind !== "check")), ...coAt.flatMap((c) => c.evidence)].sort(byEvidenceDate);
  const dates = printedEvidence.map((e) => e.date).filter((d): d is string => d != null).sort(cmpStr);
  const paperCount = new Set(printedEvidence.map((e) => e.paperId).filter((id): id is string => id != null)).size;
  const checks = atKey.flatMap((r) => r.evidence.filter((e) => e.kind === "check"));
  const lastCheck = checks[checks.length - 1] ?? null;
  const span = yearSpan(yearOfDate(dates[0]), yearOfDate(dates[dates.length - 1]));
  const yearsParts = [
    span, paperCount > 0 ? papersCount(paperCount) : null, views.includes("confirmed") && lastCheck ? checkText(checkedOn(lastCheck)) : null,
  ].filter((t): t is string => t != null && t !== "");
  const yearsText = yearsParts.join(" · ") || EMPTY_CELL;
  // 앞뒤 자리 — 그 기관의 첫 자리 바로 앞 · 마지막 자리 바로 뒤(그때 이름 · 해 또는 확인 달)
  const firstAt = runs.findIndex((r) => r.id === key);
  const lastAt = runs.map((r) => r.id).lastIndexOf(key);
  const prev = firstAt > 0 ? runs[firstAt - 1] : null;
  const next = lastAt >= 0 && lastAt < runs.length - 1 ? runs[lastAt + 1] : null;
  const prevEv = prev ? prev.evidence[prev.evidence.length - 1] : null;
  const nextEv = next ? next.evidence[0] : null;
  const prevThen = prev ? prev.names[prev.names.length - 1].thenId : null;
  const nextThen = next ? next.names[0].thenId : null;
  const neighbor = (thenId: string | null, e: PositionEvidence | null): Seg[] =>
    thenId && e ? [...thenSegs(insts, positions, thenId), { text: ` (${whenOf(e)})`, tone: "muted", fixed: true }] : [{ text: EMPTY_CELL, tone: "muted" }];
  const cells: Seg[][] = [
    [{ text: p.name, href: authorHref(p.slug) }],
    yearsParts.length > 0 ? unitSegs(yearsParts) : [{ text: EMPTY_CELL, tone: "muted" }],
    neighbor(prevThen, prevEv),
    neighbor(nextThen, nextEv),
  ];
  // 좁은 칸 둘째 줄 — 오기 전 → X(적힌 해) → 떠난 뒤(있는 것만). 때는 덩이(unit)라 두 줄로 접힐 때 `2026년 11월 확인`이 갈리지 않는다(2단계).
  const compact: Seg[] = [];
  const when = (text: string): Seg[] => (text === "" ? [] : [{ text: " ", tone: "muted" }, { text, tone: "muted", unit: true }]);
  if (prevEv && prevThen) compact.push({ text: nameOf(insts, prevThen), tone: "text" }, ...when(shortWhen(prevEv)), { text: " → ", tone: "muted" });
  compact.push({ text: ctx.x, tone: "text" }, ...when(yearsText === EMPTY_CELL ? "" : yearsText));
  if (nextEv && nextThen) compact.push({ text: " → ", tone: "muted" }, { text: nameOf(insts, nextThen), tone: "text" }, ...when(shortWhen(nextEv)));
  // 출처는 사람 카드(그 사람의 소속 이력 + 줄마다 근거 — §17.3) · 합쳐진 기관 = 이 행의 그때 이름(그 기관 자리 · 앞뒤 자리) — 표 끝 덧말 한 번의 재료
  const merged = mergeFactsOf(insts, positions, [...atKey.flatMap((r) => r.names.map((n) => n.thenId)), ...(prevThen ? [prevThen] : []), ...(nextThen ? [nextThen] : [])]);
  const card = personCardOf(p, { insts, ctx: positions, papersById: ctx.papersById });
  const last = dates[dates.length - 1] ?? (lastCheck ? checkedOn(lastCheck) ?? "" : "");
  return { key: p.authorId, cells, compact, card, merged, views, sort: { papers: paperCount, last, name: p.name } };
}

/** 흐름 요약 한 줄 — 머리 + 상대 기관마다 서로 다른 사람 수(앞에서 넷 · 나머지는 곳 수). */
function flowSegs(head: string, byPlace: ReadonlyMap<string, Set<string>>, insts: Insts): Seg[] | null {
  if (byPlace.size === 0) return null;
  const entries = [...byPlace].map(([id, who]) => ({ text: nameOf(insts, id), href: instHref(insts, id), n: who.size }))
    .sort((a, b) => b.n - a.n || cmpStr(a.text, b.text));
  return [{ text: `${head} — `, tone: "muted" }, ...countSegs(entries, FLOW_PLACES)];
}

export type InstitutionViewInput = {
  institutionId: string;
  name: string;
  level: RunLevel;
  /** 첫째 목록 사람을 고를 기관 id들(산하를 둔 기관의 기본 범위면 계열 구성원 전부) */
  targetIds: ReadonlySet<string>;
  ownPapers: readonly OwnPaperInput[];
  /** 첫째 목록 논문의 저자 순서와 소속 유무(paper_authors ⋈ authors) */
  paperAuthorOrder: ReadonlyMap<string, readonly { authorId: string; slug: string; name: string; hasAffiliation: boolean }[]>;
  /** 첫째 목록의 바이라인 논문 중 바이라인이 팀 이름인 것 */
  teamBylinePapers: ReadonlySet<string>;
  before: readonly BeforeRow[];
  book: Pick<PositionsBook, "authors" | "byId" | "insts" | "ctx">;
  papersById: ReadonlyMap<string, SourcePaper>;
};

/** 기관 페이지 재료(순수). */
export function institutionPositionsView(input: InstitutionViewInput): InstitutionPositionsView {
  const { name: x, level, book, institutionId: key } = input;
  const insts = book.insts;
  // ① 사람 — 사람 수(peopleAt)와 같은 셈 · 행은 그 사람들(넷 중 하나라도 해당)
  const at: PeopleAt = peopleAt(book.authors, level).get(key) ?? { printed: [], arrived: [], departed: [], confirmedNow: [] };
  const confirmed = new Set(at.confirmedNow.map((c) => c.authorId));
  const membership = new Map<string, PeopleView[]>();
  const mark = (ids: Iterable<string>, view: PeopleView) => { for (const id of ids) membership.set(id, [...(membership.get(id) ?? []), view]); };
  mark(at.printed, "printed");
  mark(at.arrived, "arrived");
  mark(at.departed, "departed");
  mark(confirmed, "confirmed");
  const pctx: PeopleCtx = { x, insts, positions: book.ctx, papersById: input.papersById };
  // 순서(사용자 11-18) — 그 기관 소속으로 적힌 논문이 많은 사람 먼저 → 마지막으로 적힌 해가 늦은 사람 → 이름(코드유닛) · 고르기 넷이 같은 순서
  const people = [...membership]
    .flatMap(([id, views]) => {
      const p = book.byId.get(id);
      return p ? [peopleRow(p, key, level, views, pctx)] : [];
    })
    .sort((a, b) => b.sort.papers - a.sort.papers || cmpStr(yearOfDate(b.sort.last) ?? "", yearOfDate(a.sort.last) ?? "") || cmpStr(a.sort.name, b.sort.name) || cmpStr(a.key, b.key))
    .map((row): PeopleRowView => ({ key: row.key, cells: row.cells, compact: row.compact, card: row.card, merged: row.merged, views: row.views }));
  const counts = Object.fromEntries(PEOPLE_VIEWS.map((v) => [v, people.filter((r) => r.views.includes(v)).length])) as Record<PeopleView, number>;

  // ② 흐름 요약 — 그 단계 옮김의 상대 기관마다 서로 다른 사람
  const gone = new Map<string, Set<string>>();
  const came = new Map<string, Set<string>>();
  for (const p of book.authors) {
    for (const t of transitionsAt(p, level)) {
      if (t.from.id === key) gone.set(t.to.id, (gone.get(t.to.id) ?? new Set<string>()).add(p.authorId));
      if (t.to.id === key) came.set(t.from.id, (came.get(t.from.id) ?? new Set<string>()).add(p.authorId));
    }
  }
  const flows = { departed: flowSegs(departedFlowHead(x), gone, insts), arrived: flowSegs(arrivedFlowHead(x), came, insts) };

  // ③ 첫째 목록 — 그 논문에 X(범위)로 적힌 사람(자리 한 벌의 논문 칸 — 주 소속·함께 적힘) · 저자 순서
  const ownIds = new Set(input.ownPapers.map((p) => p.id));
  const xAuthors = new Map<string, Set<string>>();
  for (const p of book.authors) {
    for (const r of p.runs) {
      for (const c of r.cells) {
        if (c.source !== "paper" || c.paperId == null || !ownIds.has(c.paperId)) continue;
        if (input.targetIds.has(c.ownId) || c.pageMates.some((m) => input.targetIds.has(m.id))) {
          xAuthors.set(c.paperId, (xAuthors.get(c.paperId) ?? new Set<string>()).add(p.authorId));
        }
      }
    }
  }
  let teamOnlyPapers = 0;
  /** 사람 셋 + 외 N명(이름은 저자 페이지 링크). */
  const peopleSegs = (persons: readonly { slug: string; name: string }[]): Seg[] => {
    const segs: Seg[] = [];
    persons.slice(0, ROW_PEOPLE).forEach((p, i) => {
      if (i > 0) segs.push({ text: " · ", tone: "muted" });
      segs.push({ text: p.name, href: authorHref(p.slug), tone: "text" });
    });
    if (persons.length > ROW_PEOPLE) segs.push({ text: morePeople(persons.length - ROW_PEOPLE), tone: "muted" });
    return segs;
  };
  const ownPapers: InstitutionPaperRowView[] = input.ownPapers.map((paper) => {
    const order = input.paperAuthorOrder.get(paper.id) ?? [];
    const mine = xAuthors.get(paper.id) ?? new Set<string>();
    const persons = order.filter((o) => mine.has(o.authorId));
    const teamOnly = paper.via !== "paper_org" && input.teamBylinePapers.has(paper.id) && !order.some((o) => o.hasAffiliation);
    let second: Seg[];
    if (persons.length > 0) second = peopleSegs(persons);
    else if (teamOnly) {
      teamOnlyPapers++;
      second = [{ text: TEAM_ONLY_ROW, tone: "muted" }];
    } else if (paper.via === "author_affiliation" && (paper.fallbackAuthors?.length ?? 0) > 0) {
      second = peopleSegs(paper.fallbackAuthors!); // 날짜 모르는 논문 — 자리 칸이 없어 링크의 저자로
    } else if (paper.via === "author_affiliation") {
      second = [{ text: NO_AFFILIATION, tone: "muted" }]; // 링크가 고른 저자도 없다(드묾) — 사람을 지어내지 않는다
    } else {
      // 논문 단위 기관 · 저자 표시 없이 적힌 기관 — 그래도 사람을 보이고(행 꼴은 같다) 묶인 까닭을 덧말로(사용자 11-18)
      const why = paper.via === "paper_org" ? PAPER_ORG_SUFFIX : bylineSuffix(x);
      second = order.length > 0 ? [...peopleSegs(order), { text: UNIT_SEP, tone: "muted" }, { text: why, tone: "muted", unit: true }] : [{ text: why, tone: "muted" }];
    }
    return { paperId: paper.id, year: paper.year, title: paper.title ?? "(제목 인식 중)", href: paperHref(paper.id), second };
  });

  // ④ 둘째 목록 — 저자가 X로 오기 전에 쓴 논문(논문 근거만 — 확인뿐인 자리는 사람 표에서 보인다) · 해 오름(첫째 목록과 같은 순서)
  const beforePapers: InstitutionPaperRowView[] = [];
  const sortedBefore = [...input.before].sort((a, b) => cmpStr(a.date.date, b.date.date) || cmpStr(a.title ?? "", b.title ?? "") || cmpStr(a.paperId, b.paperId));
  for (const r of sortedBefore) {
    const persons = r.persons.flatMap((p) => {
      const l = p.later.find((lp) => lp.evidence.some((e) => e.kind !== "check"));
      return l ? [{ p, l }] : [];
    });
    if (persons.length === 0) continue;
    const { p, l } = persons[0];
    const e = l.evidence.find((ev) => ev.kind !== "check")!;
    beforePapers.push({
      paperId: r.paperId, year: yearStr(r.date.date), title: r.title ?? "(제목 인식 중)", href: paperHref(r.paperId),
      second: [
        { text: p.author.name, href: authorHref(p.author.slug), tone: "text" },
        { text: ` · ${beforeRowText(l.kind, e.kind, e.date ?? "", nameOf(insts, l.thenId))}${morePeople(persons.length - 1)}`, tone: "muted" },
      ],
    });
  }

  const years = input.ownPapers.map((p) => p.year).filter((y): y is string => y != null).sort(cmpStr);
  return {
    name: x, level, ownPapers, beforePapers, teamOnlyPapers, people, counts, flows,
    header: {
      papers: ownPapers.length, people: counts.printed, years: yearSpan(years[0] ?? null, years[years.length - 1] ?? null),
      allTeamOnly: ownPapers.length > 0 && teamOnlyPapers === ownPapers.length,
    },
  };
}

/** 기관 페이지 로더 — 기관 도우미(자리 책을 한 번 읽는다) + 첫째 목록 논문의 저자 순서·바이라인 + 근거 논문. */
export async function loadInstitutionPositions(
  db: Db,
  args: { institutionId: string; name: string; scope: "family" | "direct"; ownPapers: readonly OwnPaperInput[] },
  pre?: InstitutionPreload,
): Promise<InstitutionPositionsView> {
  const before = await loadInstitutionBefore(db, args.institutionId, args.scope, pre);
  const book = before.book;
  const level = peopleLevel(book.family, args.institutionId, args.scope);
  const targetIds = new Set(before.familyWide ? book.family.membersOf(args.institutionId) : [args.institutionId]);
  const ids = args.ownPapers.map((p) => p.id);
  const orderRows = ids.length === 0 ? [] : await db
    .select({ paperId: paperAuthors.paperId, authorId: paperAuthors.authorId, slug: authors.slug, name: authors.name, affiliation: paperAuthors.affiliation })
    .from(paperAuthors).innerJoin(authors, eq(authors.id, paperAuthors.authorId))
    .where(inArray(paperAuthors.paperId, ids)).orderBy(asc(paperAuthors.paperId), asc(paperAuthors.position));
  const paperAuthorOrder = new Map<string, { authorId: string; slug: string; name: string; hasAffiliation: boolean }[]>();
  for (const r of orderRows) {
    paperAuthorOrder.set(r.paperId, [...(paperAuthorOrder.get(r.paperId) ?? []), { authorId: r.authorId, slug: r.slug, name: r.name, hasAffiliation: r.affiliation != null }]);
  }
  const bylineIds = args.ownPapers.filter((p) => p.via === "paper_byline").map((p) => p.id);
  const bylineRows = bylineIds.length === 0 ? [] : await db.select({ id: papers.id, printed: papers.printedAffiliations }).from(papers).where(inArray(papers.id, bylineIds));
  const teamBylinePapers = new Set(bylineRows.flatMap((r) => {
    const read = readOf(r.printed);
    return read != null && bylineEntries(read).some((i) => i.kind === "team") ? [r.id] : [];
  }));
  // 근거 논문 — 사람 표 출처 칸이 제목·판 링크를 달 수 있게(그 기관에 닿은 사람의 근거만)
  const touches = (p: AuthorPositions) => runsAt(p, level).some((r) => r.id === args.institutionId || r.coListedWith.some((c) => coKey(c, level) === args.institutionId));
  const evidencePapers = book.authors.filter(touches).flatMap((p) => runsAt(p, level).flatMap((r) => r.evidence.flatMap((e) => (e.paperId ? [e.paperId] : []))));
  return institutionPositionsView({
    institutionId: args.institutionId, name: args.name, level, targetIds, ownPapers: args.ownPapers, paperAuthorOrder, teamBylinePapers,
    before: before.rows, book, papersById: await loadSourcePapers(db, evidencePapers),
  });
}

// ── 저자 페이지(§17.4 저자 · 2단계) ─────────────────────────────────────────────────────────────

/** 서재 논문 행(저자) — 기관 페이지 논문 행과 같은 꼴(해 · 제목 / 둘째 줄). */
export type AuthorPaperRowView = InstitutionPaperRowView;

export type AuthorPositionsView = {
  /** 머리 한 줄 — `지금 소속: X (2026년 11월 확인)` · `지금 소속: 확인된 기록 없음` + 그 자리에서 펴는 출처(확인 · 가장 늦은 논문에 적힌 소속 ·
   *  Semantic Scholar 프로필) */
  now: { segs: Seg[]; checked: boolean; sources: SourcePanel | null };
  /** 소속 이력 — 자리 줄(줄 꼴 · 저자 페이지는 기관 이름으로 시작 · 줄마다 그 자리에서 펴는 출처) · 회사 토막 안에 그때 이름이 둘 이상이면 머리 한 줄 +
   *  들여 쓴 줄 */
  history: PositionLineView[];
  /** 소속 이력에 그때 이름으로 선 합쳐진 기관 — 블록 끝 덧말 한 번(§17.1 규칙 6) */
  merged: MergeFact[];
  papers: AuthorPaperRowView[];
};

/** 서재 논문 한 편(저자 상세 libraryPapers의 투영 — 공저자는 자기 제외 · 저자 순서). */
export type AuthorLibraryInput = {
  id: string; title: string | null; year: string | null; position: number; authorCount: number; affiliation: string | null;
  coauthors: readonly { slug: string; name: string }[];
};

/** 목록 줄의 소속 한 마디(지도 `기관·저자로 찾기` 저자 줄 · 2026-11-26) — 저자 페이지 머리·이력과 같은 함수에서: 지금 소속이 확인되면 그 기관(해 없이),
 *  아니면 소속 이력(authorHistory)의 마지막 줄의 그때 이름과 해. 자리가 없으면 null(줄에 아무것도 붙이지 않는다). */
export function affiliationGlance(input: Pick<AuthorViewInput, "positions" | "insts" | "ctx">): { name: string; years: string | null; checked: boolean } | null {
  const now = authorNow({ ...input, papersById: new Map(), s2Profile: [] });
  if (now.checked) {
    const name = now.segs.find((x) => x.href != null)?.text ?? null;
    if (name) return { name, years: null, checked: true };
  }
  const history = authorHistory({ ...input, papersById: new Map() }, 0);
  const last = history[history.length - 1];
  if (!last) return null;
  const text = (segs: readonly Seg[] | undefined) => (segs ?? []).map((x) => x.text).join("").trim();
  const years = text(last.cells[1]);
  return { name: text(last.cells[0]), years: years === "" || years === EMPTY_CELL ? null : years, checked: false };
}

/** 저자 상세(authorDetail) → 자리 한 벌 재료 — 저자 페이지와 지도 저자 카드(graph/entity-card.ts)가 같은 사상을 쓴다(2026-11-26 페이지에서 꺼냈다:
 *  카드가 페이지와 같은 지금 소속·소속 이력을 말하게). */
export function authorPositionsArgs(d: {
  authorId: string; name: string; s2Affiliations: readonly string[];
  libraryPapers: readonly (Omit<AuthorLibraryInput, "coauthors"> & { coauthors: readonly { slug: string; name: string }[] })[];
}): { authorId: string; name: string; s2Profile: readonly string[]; library: AuthorLibraryInput[] } {
  return {
    authorId: d.authorId, name: d.name, s2Profile: d.s2Affiliations,
    library: d.libraryPapers.map((p) => ({
      id: p.id, title: p.title, year: p.year, position: p.position, authorCount: p.authorCount, affiliation: p.affiliation,
      coauthors: p.coauthors.map((c) => ({ slug: c.slug, name: c.name })),
    })),
  };
}

/** 기관 상세의 논문 행 → 자리 한 벌의 그 기관 논문 — 기관 페이지와 지도 기관 카드가 같은 사상(2026-11-26 페이지에서 꺼냈다). */
export function ownPaperInputs(rows: readonly { id: string; title: string | null; year: string | null; via: OwnPaperInput["via"]; authors: readonly { slug: string; name: string }[] }[]): OwnPaperInput[] {
  return rows.map((p) => ({ id: p.id, title: p.title, year: p.year, via: p.via, fallbackAuthors: p.authors.map((a) => ({ slug: a.slug, name: a.name })) }));
}

export type AuthorViewInput = {
  name: string;
  /** 자리 한 벌(칸이 하나도 없는 저자는 null) */
  positions: AuthorPositions | null;
  insts: Insts;
  ctx: PositionContext;
  papersById: ReadonlyMap<string, SourcePaper>;
  library: readonly AuthorLibraryInput[];
  /** Semantic Scholar 프로필 소속(날짜 없음 — 머리 지금 소속의 출처에만) */
  s2Profile: readonly string[];
};

const HISTORY_EVIDENCE = 6;
const isCheck = (e: PositionEvidence): boolean => e.kind === "check";

/** 자리 한 벌의 근거 중 인쇄 근거(논문·개정판·각주)의 가장 늦은 것 — 머리 출처의 "가장 늦은 서재 논문에 적힌 소속". */
function latestPrinted(p: AuthorPositions): PositionEvidence | null {
  const all = p.runs.flatMap((r) => r.evidence.filter((e) => !isCheck(e) && e.date != null));
  return all.sort((a, b) => cmpStr(b.date!, a.date!))[0] ?? null;
}

/** 머리의 지금 소속 — 마지막 자리(계열 단계)에 확인이 있으면 그 확인(기관 페이지 "지금 X에 있다고 확인된 사람"과 같은 셈 — peopleAt confirmedNow).
 *  확인한 날 뒤에 다른 기관 논문이 나왔으면 지금 소속으로 말하지 않는다(그 확인은 출처에 남는다). 확인은 그 확인한 날의 이름이라 그때 이름이
 *  흡수되기 전 이름일 일이 없다(합쳐진 기관 덧말은 바로 아래 소속 이력이 한 번 쓴다). */
export function authorNow(input: Pick<AuthorViewInput, "positions" | "insts" | "ctx" | "papersById" | "s2Profile">): AuthorPositionsView["now"] {
  const { positions: p, insts, ctx } = input;
  const lastRun = p?.familyRuns[p.familyRuns.length - 1] ?? null;
  const nowCheck = lastRun ? [...lastRun.evidence].reverse().find(isCheck) ?? null : null;
  const anyCheck = p ? [...p.runs.flatMap((r) => r.evidence.filter(isCheck))].pop() ?? null : null;
  const printed = p ? latestPrinted(p) : null;
  const items: SourceItem[] = [];
  const check = nowCheck ?? anyCheck;
  if (check) items.push(evidenceItem(check, null, input.papersById));
  if (printed) items.push(evidenceItem(printed, null, input.papersById));
  if (input.s2Profile.length > 0) items.push({ parts: [{ text: S2_PROFILE_TEXT }], quote: input.s2Profile.join(", "), links: [] });
  const sources = items.length > 0 ? { items, notes: [] } : null;
  if (!nowCheck) return { segs: [{ text: NOW_AFFILIATION_NONE, tone: "text" }], checked: false, sources };
  return {
    segs: [
      { text: NOW_AFFILIATION_HEAD, tone: "text" },
      { text: nameOf(insts, nowCheck.thenId), href: thenHref(insts, ctx, nowCheck.thenId), tone: "text" },
      { text: nowCheckedText(checkedOn(nowCheck)), tone: "muted" },
    ],
    checked: true, sources,
  };
}

/**
 * 소속 이력(§17.2 저자 꼴) — `기관(그때 이름) · 논문에 적힌 해 · 함께 적힌 기관`, 회사(계열 맨 위) 단위로 묶는다(LinkedIn Experience). 줄마다 그 자리의
 * 출처(저자 페이지는 그 줄 바로 아래 편다 · 사람 카드는 가장 늦은 한 줄)와 그때 이름으로 선 합쳐진 기관(블록 끝 덧말 한 번의 재료).
 * 계열 단계 자리마다(시간 순) 그 칸들을 그때 이름으로 모은다(같은 이름의 떨어진 칸도 한 줄 — 첫 등장 순). 줄이 둘 이상이면 회사 이름 머리 한 줄 + 들여 쓴 줄.
 * 함께 적힌 기관은 다른 회사의 것만(같은 회사의 부서 이름 — PaLM "Google Research, Google" — 은 옮김도 함께 적힘도 아니다). 확인은 그 줄에 `YYYY년 M월 확인`.
 * ownPaperId = 지금 보는 논문(사람 카드를 논문 페이지에서 띄울 때 — 그 논문 자신의 개정판·각주를 짧게).
 */
export function authorHistory(
  input: Pick<AuthorViewInput, "positions" | "insts" | "ctx" | "papersById">, maxEvidence = HISTORY_EVIDENCE, ownPaperId: string | null = null,
): PositionLineView[] {
  const { positions: p, insts, ctx } = input;
  if (!p) return [];
  const out: PositionLineView[] = [];
  p.familyRuns.forEach((run, ri) => {
    const byThen = new Map<string, MoveCell[]>();
    for (const c of run.cells) byThen.set(c.thenId, [...(byThen.get(c.thenId) ?? []), c]);
    const lines: PositionLineView[] = [...byThen].map(([thenId, cells]) => {
      const evidence = cells.map(evidenceOf);
      const printed = evidence.filter((e) => !isCheck(e) && e.date != null);
      const checks = evidence.filter(isCheck);
      const dates = printed.map((e) => e.date!).sort(cmpStr);
      const span = yearSpan(yearOfDate(dates[0]), yearOfDate(dates[dates.length - 1]));
      const lastCheck = checks[checks.length - 1] ?? null;
      const when = [span, lastCheck ? checkText(checkedOn(lastCheck)) : null].filter((t): t is string => t != null);
      // 함께 적힌 다른 회사 — 칸의 같은 쪽 기관 중 계열 맨 위가 이 회사가 아닌 것(첫 쪽 순서 · 회사마다 하나)
      const mates: { thenId: string; family: string; date: string }[] = [];
      for (const c of cells) {
        for (const m of c.pageMates) {
          const family = ctx.topOf(m.id);
          if (family === run.familyId || mates.some((x) => x.family === family) || c.date == null) continue;
          mates.push({ thenId: m.thenId, family, date: c.date });
        }
      }
      const cellsOut: Seg[][] = [thenSegs(insts, ctx, thenId), when.length > 0 ? unitSegs(when) : [{ text: EMPTY_CELL, tone: "muted" }]];
      const first = mates[0];
      if (first) {
        const { before, after } = asideParts("coListed", first.date);
        cellsOut.push([
          { text: before, tone: "muted" },
          { text: nameOf(insts, first.thenId), href: thenHref(insts, ctx, first.thenId), tone: "text" },
          { text: `${after}${morePlaces(mates.length - 1)}`, tone: "muted" },
        ]);
      }
      const ordered = [...printed, ...(lastCheck ? [lastCheck] : [])];
      const items = evidenceItems(ordered, maxEvidence, ownPaperId, input.papersById);
      const notes = mates.length > 0 ? [CO_LISTED_NOTE] : [];
      const merged = mergeFactsOf(insts, ctx, [thenId, ...mates.map((m) => m.thenId)]);
      return { key: `${ri}:${thenId}`, cells: cellsOut, sources: items.length + notes.length > 0 ? { items, notes } : null, merged };
    });
    if (lines.length > 1) {
      out.push({ key: `${ri}:head`, cells: [[{ text: nameOf(insts, run.familyId), href: instHref(insts, run.familyId), tone: "text" }]], sources: null, role: "head", merged: [] });
      out.push(...lines.map((l) => ({ ...l, role: "sub" as const })));
    } else out.push(...lines);
  });
  return out;
}

/** 서재 논문 행(§17.4 저자) — 해 · 제목 / `그때 University of Amsterdam · 1저자 · Jimmy Ba와`. 그때 이름은 그 논문 칸(같은 쪽에 함께 적힌 기관까지),
 *  칸이 없으면 적힌 글자 그대로(원장에 없는 이름 · 날짜 모르는 논문). 함께 쓴 사람은 저자 순서의 첫 사람 하나 + 나머지 수(칩 벽 대신). */
export function authorPaperRows(input: Pick<AuthorViewInput, "positions" | "insts" | "ctx" | "library">): AuthorPaperRowView[] {
  const { positions: p, insts, ctx } = input;
  const cellOf = new Map<string, MoveCell>();
  for (const r of p?.runs ?? []) for (const c of r.cells) if (c.source === "paper" && c.paperId != null && !cellOf.has(c.paperId)) cellOf.set(c.paperId, c);
  return input.library.map((paper) => {
    const second: Seg[] = [];
    const cell = cellOf.get(paper.id);
    const thenIds = cell ? [...new Set([cell.thenId, ...cell.pageMates.map((m) => m.thenId)])] : [];
    if (thenIds.length > 0) {
      second.push({ text: THEN_PREFIX, tone: "muted" });
      thenIds.forEach((id, i) => {
        if (i > 0) second.push({ text: ", ", tone: "muted" });
        second.push({ text: nameOf(insts, id), href: thenHref(insts, ctx, id), tone: "text" });
      });
    } else if (paper.affiliation) {
      second.push({ text: THEN_PREFIX, tone: "muted" }, { text: paper.affiliation, tone: "text" });
    }
    const slot = authorSlotText(paper.position, paper.authorCount);
    if (second.length > 0) second.push({ text: UNIT_SEP, tone: "muted" });
    second.push({ text: slot, tone: "muted", unit: true });
    const co = paper.coauthors[0];
    if (co) {
      second.push({ text: UNIT_SEP, tone: "muted" });
      second.push({ text: co.name, href: authorHref(co.slug), tone: "text", join: true }, { text: coauthorTail(co.name, paper.coauthors.length - 1), tone: "muted" });
    }
    return { paperId: paper.id, year: paper.year, title: paper.title ?? "(제목 인식 중)", href: paperHref(paper.id), second };
  });
}

/** 저자 페이지 재료(순수). */
export function authorPositionsView(input: AuthorViewInput): AuthorPositionsView {
  const history = authorHistory(input);
  return { now: authorNow(input), history, merged: unionMergeFacts(history.map((l) => l.merged)), papers: authorPaperRows(input) };
}

/** 저자 페이지 로더 — 그 저자만 읽는 자리 책(확인 칸 포함) + 근거 논문(제목 · arXiv 번호). */
export async function loadAuthorPositions(
  db: Db, args: { authorId: string; name: string; library: readonly AuthorLibraryInput[]; s2Profile: readonly string[] }, pre?: InstitutionPreload,
): Promise<AuthorPositionsView> {
  const book = await loadPositionsBook(db, { checks: true, authorIds: [args.authorId] }, pre);
  const positions = book.byId.get(args.authorId) ?? null;
  const evidencePapers = (positions?.runs ?? []).flatMap((r) => r.evidence.flatMap((e) => (e.paperId ? [e.paperId] : [])));
  return authorPositionsView({
    name: args.name, positions, insts: book.insts, ctx: book.ctx, papersById: await loadSourcePapers(db, evidencePapers),
    library: args.library, s2Profile: args.s2Profile,
  });
}

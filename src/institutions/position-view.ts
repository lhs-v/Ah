/**
 * 자리 줄의 보이는 재료(기관 스펙 §17 — 방향 A "자리 줄" · 2026-11-16 사용자 승인). 재료는 자리 한 벌(positions.ts §16.6)뿐이다 — 여기는
 * 그 결과를 고르고 말(position-words.ts — §17.1 용어집)로 바꿀 뿐 저자 칸을 다시 접지 않는다. 그리는 부품은 하나(app/position-line.tsx)다.
 *   - 논문 저자 블록(§17.4 논문): 저자 순서대로 `이름 · 그때 소속 · 다른 때 소속 한 마디 · 출처 ▾`. 다른 때 소속은 논문 날짜 뒤 가장 가까운 것
 *     하나(+ ` 외 N곳`) — 저자 검증뿐인 자리(verifiedOnly)는 서지 않는다(§16.6). 저자 7명 이상이면 요약 두 줄(기관별 수 · 이 논문 뒤 다른 기관)
 *     뒤로 줄을 접는다. 팀 이름만 적힌 논문은 `저자 N명 · 논문에는 팀 이름 X만 적힘`.
 *   - 기관 페이지(§17.4 기관): 논문 목록 둘(X가 소속으로 적힌 논문 · 저자가 X로 오기 전에 쓴 논문 — 기관 도우미 institutionBeforeOf) ·
 *     사람 표 한 벌(고르기 넷 — 사람 수 peopleAt와 같은 셈) · 흐름 요약 · 머리 수(아래 블록과 같은 값).
 *     단계(peopleLevel): 산하 없는 맨 위 기관과 산하를 둔 기관의 기본 범위는 계열(family — 산하는 같은 기관으로 접는다), 산하 기관 페이지와
 *     "X 자체" 범위는 기관(institution) 단계다(§16.6 "산하 기관 페이지는 institution 단계를 읽는다").
 *   - 출처 칸(§17.3): 그 자리의 근거 — 판·개정판(arXiv 판 링크)·각주의 원문 인용 · 다른 논문(제목 링크) · 확인(출처 페이지의 문장 또는
 *     "출처 페이지 기록 없음") · 덧말(함께 적힘 · 합쳐진 기관 · 동명이인 의심) · Semantic Scholar 프로필(날짜 없음).
 * 링크는 경로만 싣는다 — ?from=은 그리는 부품이 단다(이 모듈은 화면 층을 모른다). 순수 코어(DB 0 — 테스트가 바로 부른다) + 로더 둘
 * (loadPaperAuthorBlock · loadInstitutionPositions).
 */
import { asc, eq, inArray } from "drizzle-orm";
import { authors, paperAuthors, papers, PAPER_TIME_KINDS, type PrintedAffiliations, type PrintedInstitution } from "@/db/schema";
import type { Db } from "@/db/client";
import { cmpStr } from "@/lib/cmp";
import { yearStr } from "@/lib/year";
import type { InstitutionPreload, InstitutionRow } from "./rebuild";
import { authorListMismatch, bylineEntries, readOf } from "./printed-shape";
import {
  evidenceOf, loadInstitutionBefore, loadPaperPositions, loadPositionsBook, paperDateOf, peopleAt,
  type AuthorPositions, type BeforeRow, type EvidenceKind, type LaterPosition, type MoveCell, type PaperAuthorPositions, type PaperDate, type PeopleAt,
  type PositionContext, type PositionEvidence, type PositionRun, type PositionsBook, type RunLevel,
} from "./positions";
import {
  AMBIGUOUS_NOTE, CO_LISTED_NOTE, EMPTY_CELL, NOW_AFFILIATION_HEAD, NOW_AFFILIATION_NONE, NO_AFFILIATION, PAPER_ORG_SUFFIX, PEOPLE_VIEWS,
  PRINTED_WORD, READING_STATE_TEXT, S2_PROFILE_TEXT, TEAM_ONLY_ROW, THEN_PREFIX, arrivedFlowHead, asideParts, authorSlotText, beforeRowText,
  bylineSuffix, bylineText, checkSourceText, checkText, coauthorTail, departedFlowHead, laterSummaryHead, mergedNote, mismatchText, moreItems,
  morePeople, morePlaces, noAffiliationCount, nowCheckedText, otherPaperParts, ownFootnoteText, ownPrintedText, ownRevisionText, pageDateText,
  papersCount, printedInstitutionsText, teamAlsoText, teamOnlyText, yearOfDate, yearSpan, yearWhen,
  asideWordsParts, checkMonthsText, historyHelp, nowPointTail, nowSummaryHead, nowWordsTail, personCardTitle, sinceNowJoin, versionInline,
  type AsideKind, type EvidenceWord, type PeopleView, type ReadingState,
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
/** 자리 줄 한 줄 — cells[0] = 줄 머리(사람 이름 · 저자 페이지는 기관 이름), 그 뒤 칸들. compact = 좁은 칸의 둘째 줄(없으면 cells[1..]을 잇는다).
 *  role(줄 꼴 — 저자 소속 이력): head = 묶음 머리(회사 이름 한 줄 · 출처 없음) · sub = 그 아래 줄(들여 쓴다). */
export type PositionLineView = { key: string; cells: Seg[][]; compact?: Seg[]; sources: SourcePanel | null; role?: "head" | "sub" };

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

/** 그때 이름 조각 — `Google Brain` + `, 지금은 Google DeepMind`(지금 묶음이 다를 때 — §17.1 규칙 6). since = 출처 보이기 시안 A(말 속 출처)의
 *  꼴 `, 2023년 4월부터 Google DeepMind`(출처 칸이 없어 합쳐진 날을 말 안에 쓴다). */
function thenSegs(insts: Insts, ctx: PositionContext, thenId: string, since = false): Seg[] {
  const now = ctx.nowOf(thenId);
  const segs: Seg[] = [{ text: nameOf(insts, thenId), href: thenHref(insts, ctx, thenId), tone: "text" }];
  if (now && now.id !== thenId) segs.push({ text: since ? sinceNowJoin(now.since) : ", 지금은 ", tone: "muted" }, { text: nameOf(insts, now.id), tone: "text" });
  return segs;
}

/** 합쳐진 기관 덧말 — 그때 이름들 중 그 뒤 흡수된 것마다 한 줄(중복 없이). */
function mergedNotes(insts: Insts, ctx: PositionContext, thenIds: Iterable<string>): string[] {
  const out: string[] = [];
  for (const id of new Set(thenIds)) {
    const now = ctx.nowOf(id);
    if (!now || now.id === id) continue;
    const note = mergedNote(nameOf(insts, id), nameOf(insts, now.id), now.since);
    if (!out.includes(note)) out.push(note);
  }
  return out;
}

/** 출처 칸에 쓰는 논문 정보(제목 · arXiv 번호 — 판 링크). */
export type SourcePaper = { title: string | null; arxivId: string | null };

const hostOf = (url: string): string => {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
};
const arxivLinks = (arxivId: string | null | undefined, version: string | null): SourceItem["links"] => {
  const id = arxivId?.trim();
  return id && version && /^v\d+$/.test(version) ? [{ label: `arXiv ${version} ↗`, href: `https://arxiv.org/abs/${id}${version}`, external: true }] : [];
};

/** 확인의 보이는 달 — 우리가 확인한 날(CheckNote.confirmedAt — 페이지를 받은 날), 모르면 칸 날짜. 페이지가 밝힌 날(asOf)은 출처 칸 덧말로만
 *  (사용자 11-18: "2024년 3월 확인"은 그때 우리가 확인한 것처럼 읽힌다). */
export const checkedOn = (e: Pick<PositionEvidence, "date" | "check">): string | null => e.check?.confirmedAt ?? e.date;

/**
 * 근거 하나 → 출처 칸 항목(§17.3). ownPaperId = 지금 보는 논문(그 논문 자신의 개정판·각주는 "개정판 · 판 각주"로 짧게, 다른 논문은 제목 링크).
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

/** 열쇠마다 서로 다른 사람 수 — 많은 순 → 이름(코드유닛). */
function countBy<T>(list: readonly T[], keysOf: (x: T) => { key: string; text: string; href?: string }[]): { text: string; href?: string; n: number }[] {
  const m = new Map<string, { text: string; href?: string; who: Set<number> }>();
  list.forEach((x, idx) => {
    for (const k of keysOf(x)) {
      const e = m.get(k.key) ?? { text: k.text, href: k.href, who: new Set<number>() };
      e.who.add(idx);
      m.set(k.key, e);
    }
  });
  return [...m.values()].map((e) => ({ text: e.text, href: e.href, n: e.who.size })).sort((a, b) => b.n - a.n || cmpStr(a.text, b.text));
}

/** 근거 논문의 제목·arXiv 번호. */
async function loadSourcePapers(db: Db, ids: readonly string[]): Promise<Map<string, SourcePaper>> {
  const uniq = [...new Set(ids)];
  if (uniq.length === 0) return new Map();
  const rows = await db.select({ id: papers.id, title: papers.title, arxivId: papers.arxivId }).from(papers).where(inArray(papers.id, uniq));
  return new Map(rows.map((r) => [r.id, { title: r.title, arxivId: r.arxivId }] as const));
}

// ── 논문 저자 블록 ────────────────────────────────────────────────────────────────────────────

/** 저자 7명 이상이면 요약 두 줄 뒤로 줄을 접는다(§17.4). */
export const AUTHOR_SUMMARY_MIN = 7;
const SUMMARY_PLACES = 4;
const LATER_PLACES = 3;
const LATER_EVIDENCE = 3;

/** 논문에 적힌 소속을 읽은 사실(논문 허브 paper-hub-data printedState의 투영). */
export type PaperReadingFacts = { state: ReadingState; mismatch: boolean; refetching: boolean };

export type PaperAuthorBlock = {
  total: number;
  /** 블록 위 한 줄씩(팀 이름도 적힘 · 저자 표시 없이 적힌 기관 · 저자 목록 어긋남 · 읽기 상태) */
  notes: string[];
  /** 요약 줄(저자 7명 이상 또는 팀 이름만 적힌 논문) — 줄마다 조각 */
  summary: Seg[][];
  /** 요약이 있고 저자가 7명 이상이면 줄은 `저자 N명 모두 보기` 뒤에 접힌다 */
  collapsed: boolean;
  lines: PositionLineView[];
  /** 출처 보이기 시안(`?src=words|card|notes`)의 재료 — 시안을 고른 요청에서만 싣는다(기본 화면은 그대로) */
  variants?: PaperSourceRows;
};

export type PaperBlockInput = {
  paperId: string;
  publicationDate: string | null;
  printed: PrintedAffiliations | null;
  facts: PaperReadingFacts;
  /** 자리 한 벌의 논문 도우미 결과(저자 순서) */
  authors: readonly PaperAuthorPositions[];
  insts: Insts;
  ctx: PositionContext;
  /** 근거 논문(제목 · arXiv 번호) */
  papersById: ReadonlyMap<string, SourcePaper>;
  /** 저자 id → Semantic Scholar 프로필 소속(날짜 없음 — 출처 칸에만) */
  s2Profiles?: ReadonlyMap<string, readonly string[]>;
  /** 출처 보이기 시안 — 저자 id → 그 사람의 자리 한 벌(지금 소속 확인 · 사람 카드의 소속 이력). 주면 블록에 variants를 싣는다 */
  people?: ReadonlyMap<string, AuthorPositions>;
};

/** 메일 주소 원문 → 도메인만(개인 주소를 출처 칸에 늘어놓지 않는다). */
function mailDomains(printed: string): string {
  const out: string[] = [];
  for (const m of printed.matchAll(/@([\w-]+(?:\.[\w-]+)+)/g)) {
    const d = m[1].toLowerCase();
    if (!out.includes(d)) out.push(d);
  }
  return out.join(", ");
}

/** 그 논문 자신의 판에 그 저자로 적힌 항목 → 출처 항목(판 날짜를 알면 "판", 아니면 "논문"). */
function ownPrintedItems(entries: readonly PrintedInstitution[], date: PaperDate): SourceItem[] {
  return entries.map((i) => {
    const printed = i.printed.trim() || i.name.trim();
    const quote = i.kind === "email_domain" ? (mailDomains(printed) || i.name.trim()) : printed;
    return { parts: [{ text: ownPrintedText(date.date, date.basis === "v1", PRINTED_WORD[i.kind] ?? "소속") }], quote, links: [] };
  });
}

/** 뒤 자리의 보이는 종류 — 함께 적힘 · 확인으로만 · 다른 기관에 적힘. */
const asideKindOf = (l: LaterPosition): AsideKind => (l.kind === "coListed" ? "coListed" : l.firstSeen.kind === "check" ? "check" : "run");

/** 한 저자의 줄에 서는 뒤 자리 — 저자 검증뿐이 아닌 것(§16.6) · 논문 날짜 뒤 가까운 순(같은 날이면 자리 순서 그대로). */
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

/** 그때 소속 칸 — 이 논문 칸의 그때 이름(같은 쪽에 함께 적힌 기관까지 — 여럿이면 지금 이름은 출처 칸) · 원장에 없는 이름은 적힌 그대로 ·
 *  quiet면 칸을 비운다(null). since = 시안 A 꼴(thenSegs). */
function thenCellOf(a: PaperAuthorPositions, input: PaperBlockInput, quiet: boolean, since = false): Seg[] | null {
  const { insts, ctx, paperId } = input;
  const { thenIds } = paperCellOf(a, paperId);
  if (thenIds.length === 1) return thenSegs(insts, ctx, thenIds[0], since);
  if (thenIds.length > 1) {
    return thenIds.flatMap((id, i): Seg[] => [...(i > 0 ? [{ text: ", ", tone: "muted" as const }] : []), { text: nameOf(insts, id), href: thenHref(insts, ctx, id), tone: "text" }]);
  }
  if (a.printed.length > 0 && !input.facts.mismatch) return [{ text: a.printed.join(", "), tone: "text" }];
  return quiet ? null : [{ text: NO_AFFILIATION, tone: "muted" }];
}

/** 저자 한 명의 자리 줄(순수). quiet = 기관 칸을 비운다(팀 이름만·저자 목록 어긋남·아직 못 읽음 — 블록 위 한 줄이 까닭을 말한다). */
export function paperAuthorLine(a: PaperAuthorPositions, input: PaperBlockInput, opts: { quiet: boolean }): PositionLineView {
  const { insts, ctx, paperId } = input;
  const { cell, thenIds } = paperCellOf(a, paperId);
  const cells: Seg[][] = [[{ text: a.name, href: authorHref(a.slug) }]];
  // ① 그때 소속
  const then = thenCellOf(a, input, opts.quiet);
  if (then) cells.push(then);
  // ② 다른 때 소속 한 마디 — 가장 가까운 것 하나 + 나머지 기관 수(계열로 센다 — 산하는 같은 곳)
  const glance = glanceLater(a);
  const first = glance[0];
  if (first) {
    const kind = asideKindOf(first);
    const { before, after } = asideParts(kind, (kind === "check" ? checkedOn(first.evidence[0]) : first.firstSeen.date) ?? "");
    const rest = new Set(glance.slice(1).map((l) => l.familyId).filter((f) => f !== first.familyId));
    cells.push([
      { text: before, tone: "muted" },
      { text: nameOf(insts, first.thenId), href: thenHref(insts, ctx, first.thenId), tone: "text" },
      { text: `${after}${morePlaces(rest.size)}`, tone: "muted" },
    ]);
  }
  // ③ 출처 칸 — 이 논문에 적힌 것 · 다른 때 소속의 근거 · Semantic Scholar 프로필 · 덧말
  const reading = readOf(input.printed);
  const date = paperDateOf(input.publicationDate, input.printed);
  const ownEntries = reading && !input.facts.mismatch
    ? reading.institutions.filter((i) => PAPER_TIME_KINDS.includes(i.kind) && i.authorPositions.includes(a.position) && i.name.trim() !== "")
    : [];
  const items: SourceItem[] = date ? ownPrintedItems(ownEntries, date) : [];
  if (items.length === 0 && date && (cell || (a.printed.length > 0 && !input.facts.mismatch))) {
    items.push({ parts: [{ text: ownPrintedText(date.date, date.basis === "v1") }], quote: cell?.raw ?? a.printed.join(", "), links: [] });
  }
  for (const l of glance) items.push(...evidenceItems(l.evidence, LATER_EVIDENCE, paperId, input.papersById));
  const s2 = input.s2Profiles?.get(a.authorId) ?? [];
  if (s2.length > 0) items.push({ parts: [{ text: S2_PROFILE_TEXT }], quote: s2.join(", "), links: [] });
  const notes: string[] = [];
  if (glance.some((l) => l.kind === "coListed")) notes.push(CO_LISTED_NOTE);
  notes.push(...mergedNotes(insts, ctx, [...thenIds, ...glance.map((l) => l.thenId)]));
  if (a.ambiguousPerson) notes.push(AMBIGUOUS_NOTE);
  return { key: a.authorId, cells, sources: items.length + notes.length > 0 ? { items, notes } : null };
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
  const lines = input.authors.map((a) => paperAuthorLine(a, blockInput, { quiet }));

  const summary: Seg[][] = [];
  if (teamOnly) summary.push([{ text: `저자 ${total}명 · ${teamOnlyText(teams)}`, tone: "muted" }]);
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
  }
  if (summary.length > 0) {
    const nearest = input.authors.map((a) => glanceLater(a)[0]).filter((l): l is LaterPosition => l != null);
    if (nearest.length > 0) {
      const places = countBy(nearest, (l) => [{ key: l.thenId, text: nameOf(insts, l.thenId), href: thenHref(insts, ctx, l.thenId) }]);
      summary.push([{ text: `${laterSummaryHead(nearest.length)} — `, tone: "muted" }, ...countSegs(places, LATER_PLACES)]);
    }
  }
  const block: PaperAuthorBlock = { total, notes, summary, collapsed: summary.length > 0 && total >= AUTHOR_SUMMARY_MIN, lines };
  if (input.people) block.variants = paperSourceRows(blockInput, input.people, { quiet, summary: summary.length > 0 });
  return block;
}

/** 논문 저자 블록 로더 — 자리 한 벌의 논문 도우미 + 그 논문의 읽기 원본 · 근거 논문 · Semantic Scholar 프로필.
 *  opts.variants = 출처 보이기 시안의 재료도 싣는다(그 저자들의 자리 한 벌 · 사람 카드의 근거 논문 — 기본 화면은 읽지 않는다). */
export async function loadPaperAuthorBlock(
  db: Db, paperId: string, facts: PaperReadingFacts, pre?: InstitutionPreload, opts: { variants?: boolean } = {},
): Promise<PaperAuthorBlock> {
  const { papers: list, book } = await loadPaperPositions(db, [paperId], pre);
  const pp = list.get(paperId);
  const [row] = await db.select({ publicationDate: papers.publicationDate, printed: papers.printedAffiliations }).from(papers).where(inArray(papers.id, [paperId]));
  if (!pp || !row) return { total: 0, notes: [], summary: [], collapsed: false, lines: [] };
  const authorIds = pp.authors.map((a) => a.authorId);
  const s2 = authorIds.length === 0 ? [] : await db.select({ id: authors.id, s2: authors.s2Affiliations }).from(authors).where(inArray(authors.id, authorIds));
  const s2Profiles = new Map(s2.filter((r) => r.s2.length > 0).map((r) => [r.id, r.s2] as const));
  const evidencePapers = pp.authors.flatMap((a) => a.later.flatMap((l) => l.evidence.flatMap((e) => (e.paperId ? [e.paperId] : []))));
  // 시안 — 사람 카드는 그 사람의 소속 이력 전부를 보이므로 근거 논문도 전부(제목 · arXiv 번호)
  const people = opts.variants ? book.byId : undefined;
  const variantPapers = people
    ? authorIds.flatMap((id) => (people.get(id)?.runs ?? []).flatMap((r) => r.evidence.flatMap((e) => (e.paperId ? [e.paperId] : []))))
    : [];
  return paperAuthorBlock({
    paperId, publicationDate: row.publicationDate, printed: row.printed ?? null, facts, authors: pp.authors,
    insts: book.insts, ctx: book.ctx, papersById: await loadSourcePapers(db, [paperId, ...evidencePapers, ...variantPapers]), s2Profiles, people,
  });
}

// ── 출처 보이기 시안(§17.1 "출처 보이기 시안에서 더한 말" — 논문 저자 블록 `?src=words|card|notes` · 사용자가 하나를 고르면 나머지를 걷는다) ──
// 세 시안 모두 출처(페이지 주소 · 문장)가 있는 지금 소속 확인을 그 저자의 마지막 자리로 세운다 — §16.6 "저자 검증뿐인 자리는 한눈 자리에 서지
// 않는다"를 시안 안에서만 푼다. 출처 없는 확인은 어디에도 서지 않는다(덧말 · 길 · 카드 · 각주 · 요약).
//   A words — 덧말이 근거 종류를 말하고 그 덧말이 단추(작은 칸: 기관 · 원문 · 때와 종류 · ↗).
//   B card  — 줄은 짧게(이름 · 그때 소속 · 뒤 계열의 길) · 길을 누르면 사람 카드(소속 이력 + 줄마다 근거 한 줄 + 저자 페이지).
//   C notes — 덧말 뒤 작은 숫자 · 블록 아래 번호 목록.

/** 덧말 하나의 근거 — 때와 근거 종류(head — 다른 논문은 제목 링크) · 원문 · 밖 링크(arXiv 판 `arXiv v9` · 확인한 페이지 host) · 판 · 덧말
 *  (페이지에 적힌 날짜). 시안마다 다르게 그린다(A 작은 칸은 원문 먼저 · C 각주는 한 줄). 출처 없는 확인은 만들지 않는다. */
export type ClaimEvidence = {
  kind: EvidenceKind;
  /** 때와 근거 종류(A 작은 칸 — 원문 아래 한 줄) — `2017년 1월 개정판에 적힌 소속` · `2026년 11월 확인` */
  head: Seg[];
  /** 한 줄 꼴(C 각주) — 판 이름을 말 안에 `2017년 1월 개정판(arXiv v9)에 적힌 소속` · 확인은 §17.3 꼴 `2026년 11월 확인 — noamshazeer.com의 문장` */
  line: Seg[];
  /** 한 줄 꼴에서 앞말과 원문 사이(확인은 `…의 문장 "…"`이라 빈칸 하나) */
  quoteJoin: " " | " — ";
  quote: string | null;
  link: { label: string; href: string } | null;
  version: string | null;
  tail?: string;
};

/** 줄의 덧말 하나 — later(다른 때 소속 한 마디 · 이 논문 뒤 가장 가까운 것 + 외 N곳) · now(지금 소속 — 마지막 자리). */
export type SourceClaim = {
  kind: "later" | "now";
  /** B·C 꼴 — `2017년엔 OpenAI에도 소속 외 1곳` · `OpenAI (2026년 11월 확인)`(기관 이름은 링크) */
  segs: Seg[];
  /** A 꼴 — 근거 종류를 말하는 글(통째로 단추라 링크가 없다 · 기관 이름만 --text) — `2017년 개정판엔 OpenAI에도 소속 외 1곳` ·
   *  `OpenAI (2026년 11월 noamshazeer.com에서 확인)` */
  words: Seg[];
  /** A 작은 칸 머리의 기관(링크 — 줄에서 단추가 된 이름의 1차 링크) */
  place: Seg;
  evidence: ClaimEvidence[];
  /** 함께 적힘 · 동명이인 의심 덧말 */
  notes: string[];
};

/** B 길의 한 점 — 계열 하나: 그때 이름 · 처음 적힌 해(인쇄 근거) · 확인 달 · 함께 적힘 · 이 논문의 그때 소속과 같은 계열(이름을 되풀이하지 않는다). */
export type TrailPoint = { name: string; year: string | null; check: string | null; coListed: boolean; sameAsThen: boolean };

/** B 사람 카드의 한 줄 — 소속 이력 줄(§17.2 저자 꼴 · 출처 칸은 떼고) + 그 줄의 가장 늦은 근거 한 줄 · 나머지 근거 수 · 덧말. */
export type CardLine = { key: string; cells: Seg[][]; role?: "head" | "sub"; source: SourceItem | null; more: number; notes: string[] };
export type PersonCard = { title: string; help: string; authorHref: string; lines: CardLine[] };

export type SourceRow = {
  key: string;
  name: Seg[];
  /** 그때 소속(B·C — 기본과 같은 꼴) · A 꼴(합쳐진 날을 말 안에) — 기관 칸을 비우는 논문(quiet)이면 null */
  then: Seg[] | null;
  thenWords: Seg[] | null;
  claims: SourceClaim[];
  trail: TrailPoint[];
  /** 길에 서지 못한 계열 수(` 외 N곳`) */
  trailMore: number;
  /** 길이 있을 때만 */
  card: PersonCard | null;
  /** C — 합쳐진 기관 덧말(목록 끝에 번호 없이 한 번) */
  merged: string[];
};
export type PaperSourceRows = {
  rows: SourceRow[];
  /** 요약 셋째 줄(요약이 있는 논문만) — `지금 소속이 확인된 저자 7명 — Anthropic 5명 · … (2026년 11월 확인)` */
  nowSummary: Seg[] | null;
};

const TRAIL_POINTS = 3;
/** 괄호 덧말(` (2026년 11월 확인)`) → 빈칸 + 한 덩이(안에서 줄을 바꾸지 않는다 — 덩이 앞에서만). */
const tailUnit = (tail: string): Seg[] => [{ text: " ", tone: "muted" }, { text: tail.trim(), tone: "muted", unit: true }];
const CARD_EVIDENCE = 99;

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

/** 근거 하나 → 덧말의 근거(출처 없는 확인은 null). 인쇄 근거는 출처 칸 항목(evidenceItem)과 같은 말이다. */
export function claimEvidence(e: PositionEvidence, ownPaperId: string | null, papersById: ReadonlyMap<string, SourcePaper>): ClaimEvidence | null {
  if (e.kind === "check") {
    if (!isSourcedCheck(e)) return null;
    const url = e.check!.url!.trim();
    const asOf = e.check!.asOf;
    return {
      kind: "check", head: [{ text: checkText(checkedOn(e)) }], line: [{ text: checkSourceText(checkedOn(e), hostOf(url)) }], quoteJoin: " ",
      quote: e.check!.quote!.trim(), link: { label: hostOf(url), href: url }, version: null,
      tail: asOf && /^\d{4}/.test(asOf) ? pageDateText(asOf) : undefined,
    };
  }
  const it = evidenceItem(e, ownPaperId, papersById);
  const arxiv = it.links[0] ?? null;
  const version = arxiv ? e.version : null;
  // 한 줄 꼴 — 판 이름은 마지막 글 조각(`…개정판에 적힌 소속` · `…의 각주`) 안에
  const line = version ? it.parts.map((sg, i) => (i === it.parts.length - 1 && sg.href == null ? { ...sg, text: versionInline(sg.text, version) } : sg)) : it.parts;
  return {
    kind: e.kind, head: it.parts, line, quoteJoin: " — ", quote: it.quote,
    link: arxiv ? { label: arxiv.label.replace(/ ↗$/, ""), href: arxiv.href } : null, version,
  };
}

/** 사람 카드의 자리 한 벌 — 출처 없는 확인 칸을 뺀다(카드에도 서지 않는다). */
function withoutUnsourcedChecks(p: AuthorPositions): AuthorPositions {
  const keep = (rs: readonly PositionRun[]): PositionRun[] => rs
    .map((r) => ({ ...r, cells: r.cells.filter((c) => c.basis !== "confirmed" || (nonEmpty(c.check?.url) && nonEmpty(c.check?.quote))), evidence: r.evidence.filter((e) => e.kind !== "check" || isSourcedCheck(e)) }))
    .filter((r) => r.cells.length > 0);
  return { ...p, runs: keep(p.runs), familyRuns: keep(p.familyRuns) };
}

/** 사람 카드(B) — 저자 소속 이력(§17.2 저자 꼴)과 같은 줄 + 줄마다 가장 늦은 근거 한 줄(확인이 있으면 그 확인). */
function personCardOf(p: AuthorPositions, input: Pick<PaperBlockInput, "insts" | "ctx" | "papersById">): PersonCard {
  const lines = authorHistory({ positions: withoutUnsourcedChecks(p), insts: input.insts, ctx: input.ctx, papersById: input.papersById }, CARD_EVIDENCE);
  return {
    title: personCardTitle(p.name), help: historyHelp(p.name), authorHref: authorHref(p.slug),
    lines: lines.map((l) => {
      const items = l.sources?.items ?? [];
      return { key: l.key, cells: l.cells, role: l.role, source: items[items.length - 1] ?? null, more: Math.max(0, items.length - 1), notes: l.sources?.notes ?? [] };
    }),
  };
}

/** 저자 한 명의 시안 재료(순수). */
export function paperSourceRow(a: PaperAuthorPositions, input: PaperBlockInput, p: AuthorPositions | undefined, quiet: boolean): SourceRow {
  const { insts, ctx, paperId, papersById } = input;
  const now = sourcedNowOf(p);
  const nowObs = now?.observationId ?? null;
  const isNow = (e: PositionEvidence): boolean => now != null && e.kind === "check" && e.observationId === nowObs;
  // 다른 때 소속 — 인쇄 근거가 있는 뒤 자리 + 출처 있는 확인뿐인 뒤 자리(지금 소속이 아닌 것) · 인쇄 근거의 첫 날짜(확인뿐이면 확인한 날) 순
  const firstPrinted = (l: LaterPosition) => l.evidence.find((e) => e.kind !== "check") ?? null;
  const later = a.later
    .map((l, i) => ({ l, i, printed: firstPrinted(l) }))
    .filter(({ l, printed }) => printed != null || (l.evidence.every((e) => e.kind === "check") && l.evidence.some((e) => isSourcedCheck(e) && !isNow(e))))
    .sort((x, y) => cmpStr((x.printed ?? x.l.evidence[0]).date ?? "9999", (y.printed ?? y.l.evidence[0]).date ?? "9999") || x.i - y.i);
  const claims: SourceClaim[] = [];
  const notesFor = (coListed: boolean): string[] => [...(coListed ? [CO_LISTED_NOTE] : []), ...(a.ambiguousPerson ? [AMBIGUOUS_NOTE] : [])];
  const first = later[0];
  if (first) {
    const { l, printed } = first;
    const rest = new Set(later.slice(1).map((x) => x.l.familyId).filter((f) => f !== l.familyId));
    const more = morePlaces(rest.size);
    const name = nameOf(insts, printed ? printed.thenId : l.thenId);
    const place: Seg = { text: name, href: thenHref(insts, ctx, printed ? printed.thenId : l.thenId), tone: "text" };
    const kind: "run" | "coListed" = l.kind;
    let segs: Seg[];
    let words: Seg[];
    if (printed) {
      const base = asideParts(kind, printed.date ?? "");
      segs = [{ text: base.before, tone: "muted" }, place, { text: `${base.after}${more}`, tone: "muted" }];
      const w = asideWordsParts(kind, printed.kind as Exclude<EvidenceWord, "check">, printed.date ?? "");
      words = [{ text: w.before, tone: "muted" }, { text: name, tone: "text" }, { text: `${w.after}${more}`, tone: "muted" }];
    } else {
      const check = l.evidence.find((e) => isSourcedCheck(e) && !isNow(e))!;
      const base = asideParts("check", checkedOn(check) ?? "");
      segs = [{ text: base.before, tone: "muted" }, place, { text: `${base.after}${more}`, tone: "muted" }];
      words = [{ text: name, tone: "text" }, ...tailUnit(nowWordsTail(checkedOn(check), hostOf(check.check!.url!.trim()))), ...(more ? [{ text: more, tone: "muted" as const }] : [])];
    }
    const evidence = later.flatMap(({ l: x }) => x.evidence
      .filter((e) => !isNow(e))
      .slice(0, LATER_EVIDENCE)
      .flatMap((e) => { const c = claimEvidence(e, paperId, papersById); return c ? [c] : []; }));
    claims.push({ kind: "later", segs, words, place, evidence, notes: notesFor(later.some((x) => x.l.kind === "coListed")) });
  }
  if (now) {
    const name = nameOf(insts, now.thenId);
    const place: Seg = { text: name, href: thenHref(insts, ctx, now.thenId), tone: "text" };
    const ev = claimEvidence(now, paperId, papersById)!;
    claims.push({
      kind: "now", segs: [place, ...tailUnit(nowPointTail(checkedOn(now)))],
      words: [{ text: name, tone: "text" }, ...tailUnit(nowWordsTail(checkedOn(now), ev.link!.label))], place, evidence: [ev], notes: notesFor(false),
    });
  }
  // B 길 — 뒤 계열마다 한 점(처음 적힌 해 · 함께 적힘) · 지금 소속 확인은 같은 계열 점에 붙이거나 새 점(이 논문의 그때 소속과 같은 계열이면 이름 없이)
  const { thenIds } = paperCellOf(a, paperId);
  const thenFamilies = new Set(thenIds.map((id) => ctx.topOf(ctx.nowOf(id)?.id ?? id)));
  const points: (TrailPoint & { familyId: string })[] = [];
  for (const { l, printed } of later) {
    if (points.some((pt) => pt.familyId === l.familyId)) continue;
    const check = printed ? null : l.evidence.find((e) => isSourcedCheck(e) && !isNow(e)) ?? null;
    points.push({
      familyId: l.familyId, name: nameOf(insts, printed ? printed.thenId : l.thenId), year: printed ? yearOfDate(printed.date) : null,
      check: check ? checkText(checkedOn(check)) : null, coListed: l.kind === "coListed", sameAsThen: thenFamilies.has(l.familyId),
    });
  }
  if (now) {
    const fam = ctx.topOf(ctx.nowOf(now.thenId)?.id ?? now.thenId);
    const at = points.find((pt) => pt.familyId === fam);
    if (at) at.check = checkText(checkedOn(now));
    else points.push({ familyId: fam, name: nameOf(insts, now.thenId), year: null, check: checkText(checkedOn(now)), coListed: false, sameAsThen: thenFamilies.has(fam) });
  }
  // 길은 앞에서 셋 — 지금 소속 점은 늘 남긴다(마지막 자리)
  let trail = points;
  if (points.length > TRAIL_POINTS) trail = now ? [...points.slice(0, TRAIL_POINTS - 1), points[points.length - 1]] : points.slice(0, TRAIL_POINTS);
  const thenWords = thenCellOf(a, input, quiet, true);
  const merged = mergedNotes(insts, ctx, [...thenIds, ...later.map((x) => (x.printed ?? x.l.evidence[0]).thenId), ...(now ? [now.thenId] : [])]);
  return {
    key: a.authorId, name: [{ text: a.name, href: authorHref(a.slug) }], then: thenCellOf(a, input, quiet), thenWords,
    claims, trail: trail.map(({ familyId: _f, ...pt }) => pt), trailMore: points.length - trail.length,
    card: trail.length > 0 && p ? personCardOf(p, input) : null, merged,
  };
}

/** 논문 한 편의 시안 재료(순수) — 줄마다 재료 + 요약 셋째 줄(요약이 있는 논문만). */
export function paperSourceRows(
  input: PaperBlockInput, people: ReadonlyMap<string, AuthorPositions>, opts: { quiet: boolean; summary: boolean },
): PaperSourceRows {
  const rows = input.authors.map((a) => paperSourceRow(a, input, people.get(a.authorId), opts.quiet));
  const nows = input.authors.flatMap((a) => { const n = sourcedNowOf(people.get(a.authorId)); return n ? [n] : []; });
  let nowSummary: Seg[] | null = null;
  if (opts.summary && nows.length > 0) {
    const places = countBy(nows, (n) => [{ key: n.thenId, text: nameOf(input.insts, n.thenId), href: thenHref(input.insts, input.ctx, n.thenId) }]);
    const months = checkMonthsText(nows.map((n) => checkedOn(n))).trim();
    nowSummary = [
      { text: `${nowSummaryHead(nows.length)} — `, tone: "muted" }, ...countSegs(places, SUMMARY_PLACES),
      ...(months ? [{ text: " ", tone: "muted" as const }, { text: months, tone: "muted" as const, unit: true }] : []),
    ];
  }
  return { rows, nowSummary };
}

// ── 기관 페이지 ───────────────────────────────────────────────────────────────────────────────

/** 기관 페이지 논문 한 행 — 해 · 제목(두 줄까지) / 둘째 줄(사람 셋 + 외 N명 · 팀 이름으로만 적힘 · 오기 전 사람의 자리). */
export type InstitutionPaperRowView = { paperId: string; year: string | null; title: string; href: string; second: Seg[] };
/** 사람 표 한 행 — 자리 줄(표 꼴: 사람 · 적힌 해 · 오기 전 · 떠난 뒤) + 이 행이 서는 고르기. */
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
const PANEL_EVIDENCE = 6;
const ROW_PEOPLE = 3;

const runsAt = (p: AuthorPositions, level: RunLevel): PositionRun[] => (level === "family" ? p.familyRuns : p.runs);
const transitionsAt = (p: AuthorPositions, level: RunLevel) => (level === "family" ? p.familyTransitions : p.transitions);
const coKey = (c: PositionRun["coListedWith"][number], level: RunLevel): string => (level === "family" ? c.familyId : c.institutionId);
const byEvidenceDate = (a: PositionEvidence, b: PositionEvidence): number => cmpStr(a.date ?? "9999", b.date ?? "9999");
/** 앞뒤 자리의 때 — 인쇄 근거면 해, 확인이면 우리가 확인한 달(checkedOn). 근거 하나(앞 자리의 마지막 · 뒤 자리의 첫)를 받는다. */
const whenOf = (e: PositionEvidence): string => (e.kind === "check" ? checkText(checkedOn(e)) : yearWhen(yearOfDate(e.date) ?? "?"));
const shortWhen = (e: PositionEvidence): string => (e.kind === "check" ? checkText(checkedOn(e)) : yearOfDate(e.date) ?? "");

type PeopleCtx = { x: string; insts: Insts; positions: PositionContext; papersById: ReadonlyMap<string, SourcePaper> };
/** 정렬 재료 — 그 기관 소속으로 적힌 논문 수 · 마지막으로 적힌 날(없으면 확인한 날) · 이름. */
type PeopleSort = { papers: number; last: string; name: string };

/** 사람 한 명의 표 행(순수) — key 기관(단계)의 자리 · 앞뒤 자리 · 출처. sort = 표 순서의 재료(사용자 11-18: 편수 많은 순 → 최근 해 → 이름). */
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
  // 출처 — 때 순서: 앞 자리의 마지막 근거 → 그 기관의 근거(인쇄 · 마지막 확인) → 뒤 자리의 첫 근거
  const items = [
    ...(prevEv ? [evidenceItem(prevEv, null, ctx.papersById)] : []),
    ...evidenceItems(printedEvidence, PANEL_EVIDENCE, null, ctx.papersById),
    ...(lastCheck ? [evidenceItem(lastCheck, null, ctx.papersById)] : []),
    ...(nextEv ? [evidenceItem(nextEv, null, ctx.papersById)] : []),
  ];
  const notes: string[] = [];
  if (coAt.length > 0 && atKey.length === 0) notes.push(CO_LISTED_NOTE);
  notes.push(...mergedNotes(insts, positions, [...atKey.flatMap((r) => r.names.map((n) => n.thenId)), ...(prevThen ? [prevThen] : []), ...(nextThen ? [nextThen] : [])]));
  if (p.ambiguousPerson) notes.push(AMBIGUOUS_NOTE);
  const last = dates[dates.length - 1] ?? (lastCheck ? checkedOn(lastCheck) ?? "" : "");
  return { key: p.authorId, cells, compact, sources: items.length + notes.length > 0 ? { items, notes } : null, views, sort: { papers: paperCount, last, name: p.name } };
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
    .map((row): PeopleRowView => ({ key: row.key, cells: row.cells, compact: row.compact, sources: row.sources, views: row.views }));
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
  /** 머리 한 줄 — `지금 소속: X (2026년 11월 확인)` · `지금 소속: 확인된 기록 없음` + 출처 칸(확인 · 가장 늦은 논문에 적힌 소속 · Semantic Scholar 프로필) */
  now: { segs: Seg[]; checked: boolean; sources: SourcePanel | null };
  /** 소속 이력 — 자리 줄(줄 꼴 · 저자 페이지는 기관 이름으로 시작) · 회사 토막 안에 그때 이름이 둘 이상이면 머리 한 줄 + 들여 쓴 줄 */
  history: PositionLineView[];
  papers: AuthorPaperRowView[];
};

/** 서재 논문 한 편(저자 상세 libraryPapers의 투영 — 공저자는 자기 제외 · 저자 순서). */
export type AuthorLibraryInput = {
  id: string; title: string | null; year: string | null; position: number; authorCount: number; affiliation: string | null;
  coauthors: readonly { slug: string; name: string }[];
};

export type AuthorViewInput = {
  name: string;
  /** 자리 한 벌(칸이 하나도 없는 저자는 null) */
  positions: AuthorPositions | null;
  insts: Insts;
  ctx: PositionContext;
  papersById: ReadonlyMap<string, SourcePaper>;
  library: readonly AuthorLibraryInput[];
  /** Semantic Scholar 프로필 소속(날짜 없음 — 출처 칸에만) */
  s2Profile: readonly string[];
};

const HISTORY_EVIDENCE = 6;
const isCheck = (e: PositionEvidence): boolean => e.kind === "check";

/** 자리 한 벌의 근거 중 인쇄 근거(논문·개정판·각주)의 가장 늦은 것 — 머리 출처 칸의 "가장 늦은 서재 논문에 적힌 소속". */
function latestPrinted(p: AuthorPositions): PositionEvidence | null {
  const all = p.runs.flatMap((r) => r.evidence.filter((e) => !isCheck(e) && e.date != null));
  return all.sort((a, b) => cmpStr(b.date!, a.date!))[0] ?? null;
}

/** 머리의 지금 소속 — 마지막 자리(계열 단계)에 확인이 있으면 그 확인(기관 페이지 "지금 X에 있다고 확인된 사람"과 같은 셈 — peopleAt confirmedNow).
 *  확인한 날 뒤에 다른 기관 논문이 나왔으면 지금 소속으로 말하지 않는다(그 확인은 출처 칸에 남는다). */
export function authorNow(input: Pick<AuthorViewInput, "positions" | "insts" | "ctx" | "papersById" | "s2Profile">): AuthorPositionsView["now"] {
  const { positions: p, insts, ctx } = input;
  const lastRun = p?.familyRuns[p.familyRuns.length - 1] ?? null;
  const nowCheck = lastRun ? [...lastRun.evidence].reverse().find(isCheck) ?? null : null;
  const anyCheck = p ? [...p.runs.flatMap((r) => r.evidence.filter(isCheck))].pop() ?? null : null;
  const printed = p ? latestPrinted(p) : null;
  const items: SourceItem[] = [];
  const notes: string[] = [];
  const check = nowCheck ?? anyCheck;
  if (check) {
    items.push(evidenceItem(check, null, input.papersById));
    notes.push(...mergedNotes(insts, ctx, [check.thenId]));
  }
  if (printed) items.push(evidenceItem(printed, null, input.papersById));
  if (input.s2Profile.length > 0) items.push({ parts: [{ text: S2_PROFILE_TEXT }], quote: input.s2Profile.join(", "), links: [] });
  const sources = items.length + notes.length > 0 ? { items, notes } : null;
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
 * 소속 이력(§17.2 저자 꼴) — `기관(그때 이름) · 논문에 적힌 해 · 함께 적힌 기관 · 출처 ▾`, 회사(계열 맨 위) 단위로 묶는다(LinkedIn Experience).
 * 계열 단계 자리마다(시간 순) 그 칸들을 그때 이름으로 모은다(같은 이름의 떨어진 칸도 한 줄 — 첫 등장 순). 줄이 둘 이상이면 회사 이름 머리 한 줄 + 들여 쓴 줄.
 * 함께 적힌 기관은 다른 회사의 것만(같은 회사의 부서 이름 — PaLM "Google Research, Google" — 은 옮김도 함께 적힘도 아니다). 확인은 그 줄에 `YYYY년 M월 확인`.
 */
export function authorHistory(input: Pick<AuthorViewInput, "positions" | "insts" | "ctx" | "papersById">, maxEvidence = HISTORY_EVIDENCE): PositionLineView[] {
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
      const items = evidenceItems(ordered, maxEvidence, null, input.papersById);
      const notes: string[] = [];
      if (mates.length > 0) notes.push(CO_LISTED_NOTE);
      notes.push(...mergedNotes(insts, ctx, [thenId, ...mates.map((m) => m.thenId)]));
      return { key: `${ri}:${thenId}`, cells: cellsOut, sources: items.length + notes.length > 0 ? { items, notes } : null };
    });
    if (lines.length > 1) {
      out.push({ key: `${ri}:head`, cells: [[{ text: nameOf(insts, run.familyId), href: instHref(insts, run.familyId), tone: "text" }]], sources: null, role: "head" });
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
  return { now: authorNow(input), history: authorHistory(input), papers: authorPaperRows(input) };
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

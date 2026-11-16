/**
 * 저자의 뒤 기록 — 논문 첫 쪽(논문 당시) 밖에서 날짜와 함께 보인 저자 소속을 논문·기관 화면에 붙이는 자리(기관 스펙 §16 "이후 소속" · §16.6).
 * 사용자 11-16: Adam(2014-12-22) v1 첫 쪽은 Kingma를 University of Amsterdam으로, v9(2017-01-30) 첫 쪽은 "University of Amsterdam, OpenAI"로
 * 적는다 — 논문 페이지에선 펼치지 않아도 "어? Adam과 OpenAI가?"가 보여야 하되 페이지의 핵심이 되지 않고, OpenAI 페이지에선 Adam이 OpenAI
 * 논문으로 서지 않되(편수·궤적·순위에 세지 않는다) 확실히 다른 표시로 보여야 한다. 화면 근거: reports/institutions/2026-11-16-later-affiliation-ux/sources.md.
 *
 * 규칙은 자리 한 벌(positions.ts — "사람 · 기관 · 때"를 세우는 유일한 자리)의 것이다. 여기는 그 결과를 뒤 기록 모양(사실·묶음·행)과 말로 바꾼다:
 *   - 논문 쪽 = positions.ts 논문 도우미(laterPositionsAt): 그 논문 뒤 다른 계열의 자리(다른 논문 첫 쪽 · 뒤 판 첫 쪽 · 각주 · 확인)와 함께 적힘
 *     (Adam v9의 OpenAI). 전엔 관찰 표만 읽어 다른 논문의 첫 쪽(Kingma 2020 Google Brain · Kaiser 2021 OpenAI)을 보지 못했다(감사 §3-2).
 *     사실 하나 = 그 자리의 근거 하나(AfterwardsFact). 논문 날짜·따지지 않는 논문·같은 계열·첫 쪽 같은 이름·정체성 모호는 그 도우미의 ①~④다.
 *   - 기관 쪽 = positions.ts 기관 도우미(institutionBeforeOf): 저자가 그 뒤 이 기관(범위)에 자리가 있는데 첫 쪽엔 없는 논문. 한 논문은 한 행 ·
 *     논문 날짜 내림. 편수·궤적·순위·스포트라이트에는 넣지 않는다.
 * 저자 검증만으로 선 사실(사용자 11-16 승인 — isGlanceFact): 근거가 저자 검증(author_verify)뿐인 (사람, 계열) 사실은 한눈 줄(논문 줄·머리 꼬리)과
 * 기관 페이지 "오기 전" 행·들어온 사람에 서지 않는다 — 검증기의 현 소속은 그 소속의 출처를 따로 적지 않고 정체성 사유만 남긴다. 논문 쪽은 그런
 * 사실을 verifiedOnly로 따로 묶어 펼친 칸에만 "저자 확인만 · 줄에 세지 않음"으로 싣고, 기관 쪽은 사람마다 한 줄로 따로 둔다(verifiedOnly — 한
 * 확인이 여러 논문 행을 세우지 않게). 같은 사람에게 논문 근거나 사람 확인이 있으면 그 사실이 줄에 서고, 저자 검증 근거는 펼친 칸의 덧줄로 남는다.
 *
 * 화면 말(사용자 결정 11-16) — 상대 시간 낱말("나중에"·"이전"·날짜 없는 "지금")만으로 쓰지 않는다: 날짜, 그 날짜가 무엇인지(판 첫 쪽 · 각주 ·
 * 확인 · 다른 논문 첫 쪽), 누구의 사실인지를 적는다(`OpenAI · 2017년 1월 Kingma 소속 · v9 첫 쪽`). 기관은 그때 이름으로 쓰고, 그 이름이 그 뒤
 * 흡수됐으면 펼친 칸에 "(2023년 4월부터 Google DeepMind)"를 단다(Wikipedia 지명 규칙 — 감사 §5 15번 · 날짜 없는 "지금"은 쓰지 않는다). 저자 이름
 * 옆에 기호(†·*·위첨자)를 달지 않는다. 함께 적힘(Kingma —
 * Amsterdam과 OpenAI)은 그 쪽에 그 저자로 적힌 다른 기관(칸의 같은 쪽 기관 — 뒤 판은 근거 samePage)으로만 가르고, 짐작하지 않는다.
 * 순수 코어(DB 0) + 작은 로더 둘(loadPapersAfterwards · loadInstitutionAfterwards). 말 만들기도 여기 한 벌이다(두 화면이 같은 말을 쓴다).
 */
import { inArray } from "drizzle-orm";
import { paperInstitutions, papers, type AuthorObservationSource, type PrintedAffiliations } from "@/db/schema";
import type { Db } from "@/db/client";
import { cmpStr } from "@/lib/cmp";
import { aliasKey, type InstitutionPreload, type InstitutionRow } from "./rebuild";
import { familyPaperSets, institutionFamily } from "./family";
import {
  loadInstitutionBefore, loadPaperPositions, paperFrameOf, paperPositionsOf,
  type AuthorPositions, type InstitutionBefore, type LaterEvidence, type LaterPosition, type PaperDate, type PaperPositions,
  type PaperSkip, type PositionContext,
} from "./positions";
import { gwa, euro } from "@/lib/ko-particle";

// 논문 날짜·"뒤" 판정은 자리 한 벌의 것이다(positions.ts) — 화면과 테스트가 이 이름으로도 읽는다.
export { isAfterPaper, paperDateOf, type PaperDate } from "./positions";

// ── 사실 ─────────────────────────────────────────────────────────────────────────────────────

/** 사실의 근거 — first_page(다른 논문의 첫 쪽 — 논문 칸) · 관찰 출처 넷(paper_version 뒤 판 첫 쪽 · now_at 각주 · user 사람 확인 · author_verify 저자 검증). */
export type AfterwardsSource = "first_page" | AuthorObservationSource;

/** 근거의 앞뒤(조사 §4-5) — 판 첫 쪽(이 논문의 뒤 판 · 다른 논문 첫 쪽)이 각주보다, 각주가 확인보다 먼저, 사람 확인(user)이 저자 검증
 *  (author_verify)보다 먼저(저자 검증만으로 선 사실은 줄에 서지 않는다 — 머리주석). 줄에 올릴 기관·사실을 고르는 첫 기준. */
export const AFTERWARDS_SOURCE_RANK: Record<AfterwardsSource, number> = { paper_version: 0, first_page: 1, now_at: 2, user: 3, author_verify: 4 };

/** 한눈 줄·기관 페이지 행에 설 수 있는 근거인가 — 저자 검증(author_verify)은 아니다(머리주석 "저자 검증만으로 선 사실"). */
export const isGlanceSource = (source: AfterwardsSource): boolean => source !== "author_verify";

/** 사실이 나온 논문 — 근거 낱말("Adam v9 첫 쪽")·arXiv 판 링크의 재료. */
export type AfterwardsSourcePaper = { id: string; title: string | null; arxivId: string | null };

/** 사실 하나 — 그 논문 뒤 자리(positions.ts LaterPosition)의 근거 하나. */
export type AfterwardsFact = {
  /** 근거 행 — 관찰 id(뒤 판·각주·확인) · 논문 칸이면 "paper:<논문 id>" */
  observationId: string;
  /** 지금 기관(흡수 해소 — 기관 페이지 대상 판정) · 계열 맨 위 */
  institutionId: string;
  topId: string;
  /** 그때 이름(그 근거의 쪽에 적힌 기관 — 화면 말·링크) — 이름·slug */
  thenId: string;
  institutionName: string;
  institutionSlug: string;
  /** 그때 이름이 그 뒤 흡수됐으면 지금 이름(Google Brain → Google DeepMind) · 아니면 null */
  nowName: string | null;
  /** 그 흡수의 날짜(entity_relations — 출처를 댈 수 있는 것만) · 모르면 null */
  nowSince: string | null;
  /** 적힌 표기 그대로(aliasKey) */
  raw: string;
  /** 근거 날짜 YYYY-MM-DD */
  date: string;
  source: AfterwardsSource;
  /** 판 "v9" — 뒤 판·각주만(스탬프 없는 쪽이면 null) */
  version: string | null;
  /** 근거가 나온 논문(확인이면 null) */
  sourcePaper: AfterwardsSourcePaper | null;
  /** 이 논문 자신의 근거인가(이 논문의 뒤 판 첫 쪽·각주) */
  ofThisPaper: boolean;
  /** 인쇄 원문 조각(뒤 판·각주) */
  printed: string | null;
  /** 같은 쪽에 그 저자로 함께 적힌 다른 기관 이름(그 사실의 기관과 같은 계열은 빼고) */
  alongside: string[];
  /** 뒤 자리의 종류 — run(그 기관의 자리) · coListed(그 사람의 어느 자리의 쪽에 함께 적힘 — 옮김이 아니다) */
  position: LaterPosition["kind"];
};

/** 사실 하나가 한눈 줄·기관 페이지 행에 설 수 있나(isGlanceSource). */
export const isGlanceFact = (f: Pick<AfterwardsFact, "source">): boolean => isGlanceSource(f.source);

/** ambiguous = 정체성이 모호한 저자(검증기 판정 — 그 사람의 뒤 자리는 따지지 않는다). */
export type AfterwardsAuthor = { id: string; slug: string; name: string; position: number; ambiguous: boolean };

/** 한 논문의 재료 — 저자는 서재 저자 목록(위치 순). */
export type AfterwardsPaperInput = {
  id: string;
  title: string | null;
  publicationDate: string | null;
  printed: PrintedAffiliations | null;
  /** paper_institutions 링크 기관 id(재구축 파생 — 흡수처로 접힌 뒤) */
  linkedInstitutionIds: readonly string[];
  authors: readonly AfterwardsAuthor[];
};

/** 짝을 따지지 않은 까닭 — positions.ts PaperSkip(no_reading · no_paper_time · author_list_mismatch · no_date). */
export type AfterwardsSkip = PaperSkip;

export type AfterwardsContext = {
  insts: ReadonlyMap<string, InstitutionRow>;
  /** 자리 한 벌의 기관 지식(계열 맨 위 · 그때 이름의 지금 기관) */
  positions: PositionContext;
  /** 근거 논문의 제목·arXiv 번호 — 없으면 근거 칸의 제목만 */
  sourcePapers: ReadonlyMap<string, AfterwardsSourcePaper>;
};

export type AfterwardsPairs = {
  paperDate: PaperDate | null;
  skipped: AfterwardsSkip | null;
  pairs: { author: AfterwardsAuthor; fact: AfterwardsFact }[];
  /** 날짜는 맞는데 원장에 없거나 아직 못 접은 표기(aliasKey · 정렬 · 중복 제거) — 화면이 "세지 않음"으로 수만 말한다 */
  unfolded: string[];
};

const SOURCE_OF: Record<LaterEvidence["kind"], AfterwardsSource> = { paper: "first_page", version: "paper_version", footnote: "now_at", check: "author_verify" };

/** 뒤 자리의 근거 하나 → 사실. 함께 적힌 이름은 그 사실의 기관과 같은 계열을 뺀다(같은 곳이다). */
export function factOf(lp: LaterPosition, e: LaterEvidence, ctx: AfterwardsContext): AfterwardsFact {
  const then = ctx.insts.get(e.thenId) ?? ctx.insts.get(lp.institutionId);
  const merged = e.thenId !== lp.institutionId ? ctx.positions.nowOf(e.thenId) : null;
  const fromPaper = e.kind !== "check";
  const alongside: string[] = [];
  for (const id of e.with) {
    if (ctx.positions.topOf(id) === lp.familyId) continue;
    const name = ctx.insts.get(id)?.name ?? id;
    if (!alongside.includes(name)) alongside.push(name);
  }
  return {
    observationId: e.observationId ?? `paper:${e.paperId ?? ""}`,
    institutionId: lp.institutionId, topId: lp.familyId,
    thenId: e.thenId, institutionName: then?.name ?? e.thenId, institutionSlug: then?.slug ?? "",
    nowName: e.thenId !== lp.institutionId ? ctx.insts.get(lp.institutionId)?.name ?? null : null,
    nowSince: merged?.since ?? null,
    raw: aliasKey(e.raw ?? ""), date: e.date ?? "",
    source: e.kind === "check" ? e.check?.source ?? "author_verify" : SOURCE_OF[e.kind],
    version: e.kind === "version" || e.kind === "footnote" ? e.version : null,
    sourcePaper: fromPaper && e.paperId != null ? ctx.sourcePapers.get(e.paperId) ?? { id: e.paperId, title: e.title || null, arxivId: null } : null,
    ofThisPaper: e.ofThisPaper,
    printed: e.kind === "version" || e.kind === "footnote" ? e.printed : null,
    alongside,
    position: lp.kind,
  };
}

/** 논문 도우미의 결과(PaperPositions) → 짝. 정체성이 모호한 저자(검증기 판정 · 입력의 ambiguous)의 짝은 없다. */
function pairsOf(pp: PaperPositions, ctx: AfterwardsContext, ambiguous: ReadonlySet<string> = new Set()): AfterwardsPairs {
  if (pp.frame.skipped != null) return { paperDate: null, skipped: pp.frame.skipped, pairs: [], unfolded: [] };
  const pairs: AfterwardsPairs["pairs"] = [];
  for (const a of pp.authors) {
    if (ambiguous.has(a.authorId)) continue;
    const author: AfterwardsAuthor = { id: a.authorId, slug: a.slug, name: a.name, position: a.position, ambiguous: a.identity.ambiguousVerdict };
    for (const lp of a.later) for (const e of lp.evidence) pairs.push({ author, fact: factOf(lp, e, ctx) });
  }
  return { paperDate: pp.frame.date, skipped: null, pairs, unfolded: pp.unfolded };
}

/** 한 논문의 짝(순수) — 자리 책(positions.ts AuthorPositions — 그 논문 저자들의 것)에서 그 논문 뒤 자리를 고른다. */
export function afterwardsPairs(paper: AfterwardsPaperInput, book: ReadonlyMap<string, AuthorPositions>, ctx: AfterwardsContext): AfterwardsPairs {
  const frame = paperFrameOf(paper, ctx.positions.topOf);
  const pp = paperPositionsOf(frame, paper.authors.map((a) => ({ id: a.id, slug: a.slug, name: a.name, position: a.position })), book, ctx.positions);
  return pairsOf(pp, ctx, new Set(paper.authors.filter((a) => a.ambiguous).map((a) => a.id)));
}

/** 사실의 앞뒤 — 이 논문 자신의 근거 → 출처 순(AFTERWARDS_SOURCE_RANK) → 이른 날짜 → 표기 → id(결정론). */
export function compareFacts(a: AfterwardsFact, b: AfterwardsFact): number {
  return Number(b.ofThisPaper) - Number(a.ofThisPaper)
    || AFTERWARDS_SOURCE_RANK[a.source] - AFTERWARDS_SOURCE_RANK[b.source]
    || cmpStr(a.date, b.date) || cmpStr(a.raw, b.raw) || cmpStr(a.observationId, b.observationId) || cmpStr(a.thenId, b.thenId);
}

// ── 논문 쪽(계열마다 묶음) ─────────────────────────────────────────────────────────────────────

export type AfterwardsPerson = { authorId: string; slug: string; name: string; position: number; facts: AfterwardsFact[] };

/** 한 계열 묶음 — 표시 기관은 보이는 사실의 그때 이름이 하나면 그 기관(OpenAI · Google Brain), 지금 기관이 하나면 그 기관, 둘 이상이면 계열 맨 위(Google). */
export type AfterwardsGroup = {
  topId: string;
  institutionId: string;
  name: string;
  slug: string | null;
  /** 표시 기관이 그때 이름이고 그 이름이 그 뒤 흡수됐으면 지금 이름과 그 흡수의 날짜(펼친 칸 "Google Brain(2023년 4월부터 Google DeepMind)") · 아니면 null */
  nowName: string | null;
  nowSince: string | null;
  /** 계열 서재 편수 — 근거가 같을 때 줄에 먼저 올릴 기관의 둘째 기준(조사 12번 — 가중 상위) */
  libraryPapers: number;
  persons: AfterwardsPerson[];
};

export type PaperAfterwards = {
  paperId: string;
  paperDate: PaperDate | null;
  skipped: AfterwardsSkip | null;
  /** 한눈 줄에 서는 묶음 — 사람마다 줄에 설 수 있는 사실(isGlanceFact)이 하나 이상(그 사람의 첫 사실이 그것이다). 저자 검증 근거도 덧사실로 든다. */
  groups: AfterwardsGroup[];
  /** 근거가 저자 검증뿐인 사람의 묶음(머리주석) — 펼친 칸에만 선다. 같은 계열이 groups에도 있으면 펼친 칸이 한 묶음으로 잇는다. */
  verifiedOnly: AfterwardsGroup[];
  unfolded: string[];
};

/** 묶음 순서 — 첫 사람의 첫 사실 근거(이 논문 자신 → 출처 순) → 서재 편수 내림 → 이른 날짜 → 이름 → 계열 id. */
function compareGroups(a: AfterwardsGroup, b: AfterwardsGroup): number {
  const fa = a.persons[0].facts[0];
  const fb = b.persons[0].facts[0];
  return Number(fb.ofThisPaper) - Number(fa.ofThisPaper)
    || AFTERWARDS_SOURCE_RANK[fa.source] - AFTERWARDS_SOURCE_RANK[fb.source]
    || b.libraryPapers - a.libraryPapers
    || cmpStr(fa.date, fb.date) || cmpStr(a.name, b.name) || cmpStr(a.topId, b.topId);
}

/** 짝 → 계열 묶음 두 벌(groups·verifiedOnly). 사람은 첫 사실 순 → 위치, 묶음은 compareGroups. 묶음의 표시 기관은 그 묶음이 보이는 사실(groups는
 *  줄에 설 수 있는 사실, verifiedOnly는 전부)의 그때 이름이 하나면 그 기관, 지금 기관이 하나면 그 기관, 둘 이상이면 계열 맨 위. */
export function groupPaperAfterwards(
  paperId: string, core: AfterwardsPairs, ctx: { insts: ReadonlyMap<string, InstitutionRow>; libraryPapers?: ReadonlyMap<string, number> },
): PaperAfterwards {
  const byTop = new Map<string, Map<string, AfterwardsPerson>>();
  for (const { author, fact } of core.pairs) {
    const persons = byTop.get(fact.topId) ?? new Map<string, AfterwardsPerson>();
    const p = persons.get(author.id) ?? { authorId: author.id, slug: author.slug, name: author.name, position: author.position, facts: [] };
    p.facts.push(fact);
    persons.set(author.id, p);
    byTop.set(fact.topId, persons);
  }
  const groupOf = (topId: string, list: AfterwardsPerson[], shows: (f: AfterwardsFact) => boolean): AfterwardsGroup => {
    list.sort((a, b) => compareFacts(a.facts[0], b.facts[0]) || a.position - b.position || cmpStr(a.authorId, b.authorId));
    const shown = list.flatMap((p) => p.facts.filter(shows));
    const thens = new Set(shown.map((f) => f.thenId));
    const nows = new Set(shown.map((f) => f.institutionId));
    const shownId = thens.size === 1 ? [...thens][0] : nows.size === 1 ? [...nows][0] : topId;
    const inst = ctx.insts.get(shownId) ?? ctx.insts.get(topId);
    const nowId = thens.size === 1 && nows.size === 1 && shownId !== [...nows][0] ? [...nows][0] : null;
    return {
      topId, institutionId: shownId, name: inst?.name ?? shownId, slug: inst?.slug ?? null,
      nowName: nowId == null ? null : ctx.insts.get(nowId)?.name ?? null,
      nowSince: nowId == null ? null : shown[0]?.nowSince ?? null,
      libraryPapers: ctx.libraryPapers?.get(topId) ?? 0, persons: list,
    };
  };
  const groups: AfterwardsGroup[] = [];
  const verifiedOnly: AfterwardsGroup[] = [];
  for (const [topId, persons] of byTop) {
    const list = [...persons.values()];
    for (const p of list) p.facts.sort(compareFacts);
    const seen = list.filter((p) => p.facts.some(isGlanceFact));
    const only = list.filter((p) => !p.facts.some(isGlanceFact));
    if (seen.length > 0) groups.push(groupOf(topId, seen, isGlanceFact));
    if (only.length > 0) verifiedOnly.push(groupOf(topId, only, () => true));
  }
  return {
    paperId, paperDate: core.paperDate, skipped: core.skipped,
    groups: groups.sort(compareGroups), verifiedOnly: verifiedOnly.sort(compareGroups), unfolded: core.unfolded,
  };
}

// ── 기관 쪽(역방향) ──────────────────────────────────────────────────────────────────────────

/** 기관 페이지 한 행 = 논문 하나 — 그 논문 저자 중 이 기관(범위)에 뒤 자리가 있는 사람(위치 순 · 사람마다 사실은 앞뒤 순 · 저자 검증 근거는 빠진다). */
export type InstitutionAfterwardsRow = {
  paperId: string;
  title: string | null;
  paperDate: PaperDate;
  persons: { author: AfterwardsAuthor; facts: AfterwardsFact[] }[];
};

/** 들어온 사람 하나(사람 단위 시안) — 이 기관 첫 기록(가장 이른 날짜 · 같으면 근거 순)과 그 기록으로 이어진 논문(논문 날짜 내림). */
export type InstitutionArrival = { author: AfterwardsAuthor; first: AfterwardsFact; facts: number; papers: { paperId: string; title: string | null; paperDate: PaperDate }[] };

/** 저자 검증으로만 아는 사람 하나(positions.ts VerifiedOnlyPerson) — 그 확인 사실과 그 전 서재 논문. 한눈 행에 서지 않는다. */
export type InstitutionVerifiedOnly = { author: AfterwardsAuthor; fact: AfterwardsFact; papers: { paperId: string; title: string | null; paperDate: PaperDate }[] };

export type InstitutionAfterwards = {
  institutionId: string;
  name: string;
  /** 산하를 둔 기관의 계열 전체 범위인가(말에 "계열"을 붙인다) */
  familyWide: boolean;
  rows: InstitutionAfterwardsRow[];
  arrivals: InstitutionArrival[];
  verifiedOnly: InstitutionVerifiedOnly[];
};

/** 기관 도우미의 결과(positions.ts InstitutionBefore) → 기관 페이지 행·들어온 사람·저자 검증뿐인 사람. 행의 사실은 한눈 근거만(isGlanceFact). */
export function institutionAfterwardsOf(before: InstitutionBefore, name: string, ctx: AfterwardsContext): InstitutionAfterwards {
  const author = (a: { id: string; slug: string; name: string; position?: number }): AfterwardsAuthor =>
    ({ id: a.id, slug: a.slug, name: a.name, position: a.position ?? 0, ambiguous: false });
  const rows: InstitutionAfterwardsRow[] = before.rows.map((r) => ({
    paperId: r.paperId, title: r.title, paperDate: r.date,
    persons: r.persons.map((p) => ({
      author: author(p.author),
      facts: p.later.flatMap((lp) => lp.evidence.map((e) => factOf(lp, e, ctx))).filter(isGlanceFact).sort(compareFacts),
    })),
  }));
  const verifiedOnly = before.verifiedOnly.map((v) => ({
    author: author(v.author),
    fact: factOf(v.later, v.later.evidence[0], ctx),
    papers: v.papers.map((p) => ({ paperId: p.paperId, title: p.title, paperDate: p.date })),
  }));
  return { institutionId: before.institutionId, name, familyWide: before.familyWide, rows, arrivals: institutionArrivals(rows), verifiedOnly };
}

/** 행 → 들어온 사람 — 첫 기록 날짜 내림 → 이름. 첫 기록 = 그 사람 사실 중 가장 이른 날짜(같으면 근거 순). */
export function institutionArrivals(rows: readonly InstitutionAfterwardsRow[]): InstitutionArrival[] {
  type Entry = { author: AfterwardsAuthor; facts: Map<string, AfterwardsFact>; papers: InstitutionArrival["papers"] };
  const byAuthor = new Map<string, Entry>();
  for (const r of rows) {
    for (const p of r.persons) {
      const e: Entry = byAuthor.get(p.author.id) ?? { author: p.author, facts: new Map(), papers: [] };
      for (const f of p.facts) e.facts.set(`${f.observationId}|${f.thenId}`, f);
      e.papers.push({ paperId: r.paperId, title: r.title, paperDate: r.paperDate });
      byAuthor.set(p.author.id, e);
    }
  }
  const earliest = (a: AfterwardsFact, b: AfterwardsFact) => cmpStr(a.date, b.date) || AFTERWARDS_SOURCE_RANK[a.source] - AFTERWARDS_SOURCE_RANK[b.source] || cmpStr(a.observationId, b.observationId);
  return [...byAuthor.values()]
    .map((e) => ({ author: e.author, first: [...e.facts.values()].sort(earliest)[0], facts: e.facts.size, papers: e.papers }))
    .sort((a, b) => cmpStr(b.first.date, a.first.date) || cmpStr(a.author.name, b.author.name) || cmpStr(a.author.id, b.author.id));
}

// ── 로더 ─────────────────────────────────────────────────────────────────────────────────────

/** 근거 논문의 제목·arXiv 번호 — 뒤 자리 근거가 가리키는 논문만 읽는다. */
async function sourcePapersOf(db: Db, later: readonly LaterPosition[]): Promise<Map<string, AfterwardsSourcePaper>> {
  const ids = [...new Set(later.flatMap((l) => l.evidence.flatMap((e) => (e.paperId == null ? [] : [e.paperId]))))];
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: papers.id, title: papers.title, arxivId: papers.arxivId }).from(papers).where(inArray(papers.id, ids));
  return new Map(rows.map((p) => [p.id, p] as const));
}

/** 논문들의 뒤 기록(논문 페이지 — 한 편 · 실DB 셈 — 전량). 넘긴 논문 중 서재에 있는 것마다 항목이 선다. */
export async function loadPapersAfterwards(db: Db, paperIds: readonly string[], pre?: InstitutionPreload): Promise<Map<string, PaperAfterwards>> {
  const { papers: list, book } = await loadPaperPositions(db, paperIds, pre);
  const all = [...list.values()];
  const sourcePapers = await sourcePapersOf(db, all.flatMap((pp) => pp.authors.flatMap((a) => a.later)));
  const ctx: AfterwardsContext = { insts: book.insts, positions: book.ctx, sourcePapers };
  const cores = all.map((pp) => ({ id: pp.frame.paperId, core: pairsOf(pp, ctx) }));
  // 서재 편수(묶음 순서의 둘째 기준)는 묶음이 둘 이상인 논문이 있을 때만 읽는다(링크 전량 — 계열 distinct, family.ts).
  const needCounts = cores.some(({ core }) => new Set(core.pairs.map((x) => x.fact.topId)).size > 1);
  let libraryPapers: Map<string, number> | undefined;
  if (needCounts) {
    const links = await db.select({ paperId: paperInstitutions.paperId, institutionId: paperInstitutions.institutionId }).from(paperInstitutions);
    const sets = familyPaperSets(institutionFamily(book.insts), links).family;
    libraryPapers = new Map([...sets].map(([top, s]) => [top, s.size] as const));
  }
  return new Map(cores.map(({ id, core }) => [id, groupPaperAfterwards(id, core, { insts: book.insts, libraryPapers })] as const));
}

/** 한 편(논문 페이지). 서재에 없는 id면 빈 결과(skipped no_reading). */
export async function loadPaperAfterwards(db: Db, paperId: string, pre?: InstitutionPreload): Promise<PaperAfterwards> {
  return (await loadPapersAfterwards(db, [paperId], pre)).get(paperId)
    ?? { paperId, paperDate: null, skipped: "no_reading", groups: [], verifiedOnly: [], unfolded: [] };
}

/** 기관 페이지의 "오기 전 논문" — scope family는 산하를 둔 기관이면 계열 구성원 전부, 그 밖(잎·direct)은 이 기관 하나(positions.ts 기관 도우미). */
export async function loadInstitutionAfterwards(
  db: Db, institutionId: string, scope: "family" | "direct", pre?: InstitutionPreload,
): Promise<InstitutionAfterwards> {
  const before = await loadInstitutionBefore(db, institutionId, scope, pre);
  const inst = before.book.insts.get(institutionId);
  if (!inst) return { institutionId, name: "", familyWide: before.familyWide, rows: [], arrivals: [], verifiedOnly: [] };
  const later = [...before.rows.flatMap((r) => r.persons.flatMap((p) => p.later)), ...before.verifiedOnly.map((v) => v.later)];
  const ctx: AfterwardsContext = { insts: before.book.insts, positions: before.book.ctx, sourcePapers: await sourcePapersOf(db, later) };
  return institutionAfterwardsOf(before, inst.name, ctx);
}

// ── 말(순수 — 두 화면이 같은 말을 쓴다) ──────────────────────────────────────────────────────────

/** "2017년 1월" — 날짜가 해만이면 "2017년". */
export function ymText(date: string): string {
  const [y, m] = date.split("-");
  return m ? `${Number(y)}년 ${Number(m)}월` : `${Number(y)}년`;
}

/** 날짜 범위 — 같은 달이면 "2017년 1월", 같은 해면 "2017년", 아니면 "2017~2019년". */
export function spanText(dates: readonly string[]): string {
  const sorted = [...dates].sort(cmpStr);
  const first = sorted[0] ?? "";
  const last = sorted[sorted.length - 1] ?? "";
  if (first.slice(0, 7) === last.slice(0, 7)) return ymText(first);
  const y1 = Number(first.slice(0, 4));
  const y2 = Number(last.slice(0, 4));
  return y1 === y2 ? `${y1}년` : `${y1}~${y2}년`;
}

/** 근거 낱말에 다는 짧은 제목 — 콜론 앞(40자 이하일 때 · "Adam: A Method…" → "Adam"), 아니면 앞 30자 안의 마지막 낱말 경계까지. */
export function shortTitle(title: string | null): string {
  const t = (title ?? "").trim();
  if (t === "") return "제목 없는 논문";
  const colon = t.indexOf(":");
  if (colon > 0 && colon <= 40) return t.slice(0, colon).trim();
  if (t.length <= 32) return t;
  const cut = t.slice(0, 31);
  const space = cut.lastIndexOf(" ");
  return `${(space >= 12 ? cut.slice(0, space) : cut.slice(0, 30)).trimEnd()}…`;
}

const NAME_SUFFIX = /^(jr\.?|sr\.?|ii|iii|iv)$/i;
/** 줄에 쓰는 사람 이름 — 성(마지막 낱말 · "Diederik P. Kingma" → "Kingma"). 펼친 칸·링크는 전체 이름이다. */
export function shortPersonName(name: string): string {
  const tokens = name.trim().split(/\s+/).filter(Boolean);
  while (tokens.length > 1 && NAME_SUFFIX.test(tokens[tokens.length - 1])) tokens.pop();
  const last = tokens[tokens.length - 1] ?? "";
  return last.length >= 2 ? last : name.trim();
}

/** 한 묶음 안에서 성이 겹치면 전체 이름(같은 줄의 두 사람이 한 이름으로 읽히지 않게). */
function shortNames(names: readonly string[]): Map<string, string> {
  const count = new Map<string, number>();
  for (const n of names) count.set(shortPersonName(n), (count.get(shortPersonName(n)) ?? 0) + 1);
  return new Map(names.map((n) => [n, (count.get(shortPersonName(n)) ?? 0) > 1 ? n.trim() : shortPersonName(n)] as const));
}

/** 조사 고르기는 공용 한 벌(lib/ko-particle.ts — `오간 사람` 렌즈와 같은 규칙). 이 모듈의 화면 말과 테스트가 이 이름으로 읽는다. */
export { finalSoundOf, gwa, euro, type FinalSound } from "@/lib/ko-particle";
/** 이름 여럿을 "A, B"로 잇고 끝에 과/와 — "University of Amsterdam과". */
const withGwa = (names: readonly string[]): string => `${names.join(", ")}${gwa(names[names.length - 1] ?? "")}`;

/** 출처 논문 앞말 — 이 논문에서 읽은 근거면 비고(titled면 그래도 단다), 다른 논문이면 짧은 제목. */
const sourcePrefix = (f: AfterwardsFact, titled: boolean): string =>
  f.sourcePaper && (titled || !f.ofThisPaper) ? `${shortTitle(f.sourcePaper.title)} ` : "";

/** 그 날짜가 무엇인지 — "v9 첫 쪽" · "Adam v9 첫 쪽" · "Score-Based… 첫 쪽"(다른 논문 첫 쪽) · "v1 각주" · "확인"(저자 검증) · "사람 확인". */
export function basisText(f: AfterwardsFact, opts: { titled?: boolean } = {}): string {
  const pre = sourcePrefix(f, opts.titled ?? false);
  switch (f.source) {
    case "paper_version": return `${pre}${f.version ?? "뒤 판"} 첫 쪽`;
    case "first_page": return `${pre}첫 쪽`;
    case "now_at": return `${pre}${f.version ? `${f.version} ` : ""}각주`;
    case "author_verify": return "확인";
    case "user": return "사람 확인";
  }
}

/** 행 꼴의 "어디에" — "v9에" · "Adam v9에" · "Score-Based… 첫 쪽에" · "v1 각주에" · "확인 기준" · "사람 확인 기준". */
function atPhrase(f: AfterwardsFact): string {
  const pre = sourcePrefix(f, false);
  switch (f.source) {
    case "paper_version": return `${pre}${f.version ?? "뒤 판"}에`;
    case "first_page": return `${pre}첫 쪽에`;
    case "now_at": return `${pre}${f.version ? `${f.version} ` : ""}각주에`;
    case "author_verify": return "확인 기준";
    case "user": return "사람 확인 기준";
  }
}

/** 근거가 여럿 섞인 줄의 근거 낱말 — 종류마다 한 번(출처 순): "v2·v3 첫 쪽, 다른 논문 첫 쪽, 각주, 확인". 제목은 싣지 않는다(펼친 칸이 사람마다 밝힌다). */
export function basisSummary(facts: readonly AfterwardsFact[]): string {
  const sources = [...new Set(facts.map((f) => f.source))].sort((a, b) => AFTERWARDS_SOURCE_RANK[a] - AFTERWARDS_SOURCE_RANK[b]);
  return sources.map((s) => {
    if (s === "paper_version") {
      const versions = [...new Set(facts.filter((f) => f.source === s).map((f) => f.version ?? ""))]
        .filter(Boolean).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
      return `${versions.length > 0 ? `${versions.join("·")} ` : ""}첫 쪽`;
    }
    return s === "first_page" ? "다른 논문 첫 쪽" : s === "now_at" ? "각주" : s === "author_verify" ? "확인" : "사람 확인";
  }).join(", ");
}

/** 행 꼴 꼬리(사람 뒤) — "2017년 1월 v9에 OpenAI" · "2022년 3월 v1 각주에 Anthropic" · "2026년 11월 확인 기준 OpenAI" ·
 *  함께 적힘이면 "2017년 1월 v9에 University of Amsterdam과 OpenAI 함께". */
export function factRowRest(f: AfterwardsFact): string {
  const inst = f.alongside.length > 0 ? `${withGwa(f.alongside)} ${f.institutionName} 함께` : f.institutionName;
  return `${ymText(f.date)} ${atPhrase(f)} ${inst}`;
}

/** 묶음마다 사람의 첫 사실(줄에 올리는 사실). */
function primaries(v: PaperAfterwards): { group: AfterwardsGroup; person: AfterwardsPerson; fact: AfterwardsFact }[] {
  return v.groups.flatMap((group) => group.persons.map((person) => ({ group, person, fact: person.facts[0] })));
}

/** 논문 페이지 한 줄(기관 먼저 — 조사 §3-1 B): lead = 기관 이름(--text로 밝힌다), rest = 날짜·누구·근거.
 *   한 사실: `OpenAI · 2017년 1월 Kingma 소속 · v9 첫 쪽` · 함께 적힘: `OpenAI · 2017년 1월 Kingma, University of Amsterdam과 OpenAI 함께 · v9 첫 쪽`
 *   여럿: `OpenAI 외 2곳 · 2017~2019년 저자 3명 소속 · 확인`(근거가 하나로 같으면 그 근거 `v3 첫 쪽`, 섞이면 종류마다 한 번 `각주, 확인` —
 *   날짜가 무엇인지는 늘 줄에 선다). 뒤 기록이 없으면 null. */
export function paperLaterLine(v: PaperAfterwards): { lead: string; rest: string } | null {
  const top = v.groups[0];
  if (!top) return null;
  const lead = v.groups.length > 1 ? `${top.name} 외 ${v.groups.length - 1}곳` : top.name;
  const ps = primaries(v);
  const names = shortNames([...new Set(ps.map((x) => x.person.name))]);
  if (ps.length === 1) {
    const { person, fact } = ps[0];
    const who = names.get(person.name) ?? shortPersonName(person.name);
    const mid = fact.alongside.length > 0
      ? `${ymText(fact.date)} ${who}, ${withGwa(fact.alongside)} ${top.name} 함께`
      : `${ymText(fact.date)} ${who} 소속`;
    return { lead, rest: `${mid} · ${basisText(fact)}` };
  }
  const people = new Set(ps.map((x) => x.person.authorId));
  const who = people.size > 1 ? `저자 ${people.size}명` : (names.get(ps[0].person.name) ?? shortPersonName(ps[0].person.name));
  const bases = new Set(ps.map((x) => basisText(x.fact)));
  const basis = bases.size === 1 ? [...bases][0] : basisSummary(ps.map((x) => x.fact));
  return { lead, rest: `${spanText(ps.map((x) => x.fact.date))} ${who} 소속 · ${basis}` };
}

/** 머리 저자 줄 꼬리(사람 먼저 — 조사 §3-2 B 행 꼴과 같은 말): `Kingma, 2017년 1월 v9에 OpenAI` · 여럿 `저자 3명, 2026년 9월 확인 기준 OpenAI 외 2곳`
 *  (근거가 하나로 같을 때) · 섞이면 `저자 8명, 2022~2026년 Anthropic 외 2곳 · 각주, 확인`. */
export function paperLaterHead(v: PaperAfterwards): string | null {
  const top = v.groups[0];
  if (!top) return null;
  const ps = primaries(v);
  const names = shortNames([...new Set(ps.map((x) => x.person.name))]);
  if (ps.length === 1) return `${names.get(ps[0].person.name) ?? shortPersonName(ps[0].person.name)}, ${factRowRest(ps[0].fact)}`;
  const people = new Set(ps.map((x) => x.person.authorId));
  const who = people.size > 1 ? `저자 ${people.size}명` : (names.get(ps[0].person.name) ?? shortPersonName(ps[0].person.name));
  const lead = v.groups.length > 1 ? `${top.name} 외 ${v.groups.length - 1}곳` : top.name;
  const uniform = new Set(ps.map((x) => atPhrase(x.fact))).size === 1;
  const span = spanText(ps.map((x) => x.fact.date));
  return uniform ? `${who}, ${span} ${atPhrase(ps[0].fact)} ${lead}` : `${who}, ${span} ${lead} · ${basisSummary(ps.map((x) => x.fact))}`;
}

/** 펼친 칸의 링크 — 출처가 다른 논문이면 그 논문(서재), 판이 있으면 arXiv 판(밖). */
export type LaterLink = { href: string; label: string; external: boolean };
export type LaterPanelFact = { text: string; quote: string | null; links: LaterLink[] };
export type LaterPanelPerson = { name: string; slug: string; facts: LaterPanelFact[] };
export type LaterPanelGroup = { name: string; slug: string | null; persons: LaterPanelPerson[] };
export type LaterPanel = { head: string; groups: LaterPanelGroup[]; unfoldedNote: string | null };

/** arXiv 판 링크 — https://arxiv.org/abs/1412.6980v9. 번호나 판이 없으면 null. */
export function arxivVersionHref(f: AfterwardsFact): string | null {
  const id = f.sourcePaper?.arxivId?.trim();
  if (!id || !f.version || !/^v\d+$/.test(f.version)) return null;
  return `https://arxiv.org/abs/${id}${f.version}`;
}

/** 펼친 칸에서 저자 검증뿐인 사람의 사실 말(머리주석 — 줄에 서지 않는 까닭을 그 자리에서 밝힌다). */
export const VERIFIED_ONLY_TEXT = "저자 확인만 · 줄에 세지 않음";

/** 그때 이름 + 그 뒤 이름 — "Google Brain(2023년 4월부터 Google DeepMind)"(날짜 없는 "지금"을 쓰지 않는다 — 11-16 낱말 규칙) · 흡수 날짜를
 *  모르면 "Google Brain(Google DeepMind에 합쳐짐)" · 흡수되지 않았으면 이름만. */
const withNow = (name: string, nowName: string | null, since: string | null): string =>
  nowName == null ? name : since ? `${name}(${ymText(since)}부터 ${nowName})` : `${name}(${nowName}에 합쳐짐)`;

/** 펼친 칸 — 사람마다 사실 줄("2017년 1월 v9 첫 쪽 · University of Amsterdam과 함께")·인쇄 원문·링크. 저자 확인의 원문은 적힌 값이 기관
 *  이름과 다를 때만 싣는다. 줄에 서는 묶음(groups)이 없으면 null — 펼친 칸은 줄을 눌러 여는 칸이다. 저자 검증뿐인 사람(verifiedOnly)은 같은 계열
 *  묶음의 뒤에, 그 계열이 줄에 없으면 묶음들 뒤에 따로 서고 사실 말이 VERIFIED_ONLY_TEXT다(한 계열은 한 묶음 — 화면이 slug를 열쇠로 쓴다).
 *  그때 이름이 그 뒤 흡수됐으면 묶음 이름·사실 줄에 "(지금 X)"를 단다. */
export function paperLaterPanel(v: PaperAfterwards): LaterPanel | null {
  if (v.groups.length === 0 || !v.paperDate) return null;
  const when = v.paperDate.basis === "v1" ? `${ymText(v.paperDate.date)} v1` : `발행일 ${ymText(v.paperDate.date)}`;
  const factOfPanel = (g: AfterwardsGroup, f: AfterwardsFact, verifiedOnly: boolean): LaterPanelFact => {
    const links: LaterLink[] = [];
    if (f.sourcePaper && !f.ofThisPaper) links.push({ href: `/papers/${f.sourcePaper.id}`, label: `${shortTitle(f.sourcePaper.title)} →`, external: false });
    const arxiv = arxivVersionHref(f);
    if (arxiv) links.push({ href: arxiv, label: `arXiv ${f.version} ↗`, external: true });
    const along = f.alongside.length > 0 ? ` · ${withGwa(f.alongside)} 함께` : "";
    const name = f.institutionName !== g.name ? ` · ${withNow(f.institutionName, f.nowName, f.nowSince)}` : "";
    return {
      text: `${ymText(f.date)} ${verifiedOnly ? VERIFIED_ONLY_TEXT : basisText(f)}${name}${along}`,
      quote: f.printed ?? (f.raw !== f.institutionName ? f.raw : null),
      links,
    };
  };
  const personOf = (g: AfterwardsGroup, p: AfterwardsPerson, verifiedOnly: boolean): LaterPanelPerson =>
    ({ name: p.name, slug: p.slug, facts: p.facts.map((f) => factOfPanel(g, f, verifiedOnly)) });
  const onlyByTop = new Map(v.verifiedOnly.map((g) => [g.topId, g] as const));
  const groups: LaterPanelGroup[] = v.groups.map((g) => ({
    name: withNow(g.name, g.nowName, g.nowSince),
    slug: g.slug,
    persons: [...g.persons.map((p) => personOf(g, p, false)), ...(onlyByTop.get(g.topId)?.persons ?? []).map((p) => personOf(g, p, true))],
  }));
  const shownTops = new Set(v.groups.map((g) => g.topId));
  for (const g of v.verifiedOnly) {
    if (!shownTops.has(g.topId)) groups.push({ name: withNow(g.name, g.nowName, g.nowSince), slug: g.slug, persons: g.persons.map((p) => personOf(g, p, true)) });
  }
  const unfoldedNote = v.unfolded.length > 0 ? `기관 목록에 아직 없는 이름 ${v.unfolded.length}개는 세지 않음 · ${v.unfolded.join(", ")}` : null;
  return { head: `첫 쪽엔 없는 기관 · ${when} 이후의 저자 기록`, groups, unfoldedNote };
}

/** 기관 페이지 말 — 계열 전체 범위면 "Google 계열". */
const institutionLabel = (v: InstitutionAfterwards): string => (v.familyWide ? `${v.name} 계열` : v.name);

/** 절 이름 — `OpenAI로 오기 전 저자가 쓴 논문 2편`(⑥ 머리 곁말의 같은 페이지 링크도 이 말). */
export function institutionLaterTitle(v: InstitutionAfterwards): string {
  const label = institutionLabel(v);
  return `${label}${euro(label)} 오기 전 저자가 쓴 논문 ${v.rows.length}편`;
}

/** 절 머리 — `OpenAI로 오기 전 저자가 쓴 논문 2편 · 첫 쪽엔 OpenAI 없음`(세는 규칙을 머리가 밝힌다 — 조사 18). */
export function institutionLaterHead(v: InstitutionAfterwards): string {
  return `${institutionLaterTitle(v)} · 첫 쪽엔 ${institutionLabel(v)} 없음`;
}

/** 사람 단위 머리 — `OpenAI로 온 저자 2명 · 그 기록 날짜 전에 쓴 서재 논문`. */
export function institutionArrivalsHead(v: InstitutionAfterwards): string {
  const label = institutionLabel(v);
  return `${label}${euro(label)} 온 저자 ${v.arrivals.length}명 · 그 기록 날짜 전에 쓴 서재 논문`;
}

/** 행 하나의 보이는 재료 — 사람마다 `Kingma` + `2017년 1월 v9에 OpenAI`(앞 둘 · 나머지는 수). */
export type InstitutionLaterRowView = {
  paperId: string; title: string | null; year: string; date: string;
  persons: { slug: string; short: string; rest: string }[];
  more: number;
};
export type InstitutionArrivalView = { slug: string; name: string; record: string; more: number; papers: { paperId: string; title: string | null; year: string }[] };
export type InstitutionLaterView = {
  /** 절 이름(⑥ 머리 곁말 링크) · 절 머리 */
  title: string;
  head: string;
  /** 사람 단위 표 머리 · 기록 열 이름("OpenAI 기록") */
  arrivalsHead: string;
  recordLabel: string;
  rows: InstitutionLaterRowView[];
  arrivals: InstitutionArrivalView[];
};

const ROW_PERSONS = 2;

/** 기관 페이지 보이는 재료(순수) — 행이 없으면 null. */
export function institutionLaterView(v: InstitutionAfterwards): InstitutionLaterView | null {
  if (v.rows.length === 0) return null;
  const rows = v.rows.map((r) => {
    const names = shortNames(r.persons.map((p) => p.author.name));
    return {
      paperId: r.paperId, title: r.title, year: r.paperDate.date.slice(0, 4), date: r.paperDate.date,
      persons: r.persons.slice(0, ROW_PERSONS).map((p) => ({ slug: p.author.slug, short: names.get(p.author.name) ?? shortPersonName(p.author.name), rest: factRowRest(p.facts[0]) })),
      more: Math.max(0, r.persons.length - ROW_PERSONS),
    };
  });
  const arrivals = v.arrivals.map((a) => ({
    slug: a.author.slug, name: a.author.name,
    record: `${ymText(a.first.date)} ${basisText(a.first, { titled: true })}`,
    more: a.facts - 1,
    papers: a.papers.map((p) => ({ paperId: p.paperId, title: p.title, year: p.paperDate.date.slice(0, 4) })),
  }));
  return {
    title: institutionLaterTitle(v), head: institutionLaterHead(v),
    arrivalsHead: institutionArrivalsHead(v), recordLabel: `${institutionLabel(v)} 기록`,
    rows, arrivals,
  };
}

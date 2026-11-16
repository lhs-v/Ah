/**
 * 저자의 뒤 기록 — 논문 첫 쪽(논문 당시) 밖에서 날짜와 함께 관찰된 저자 소속을 논문·기관 화면에 붙이는 한 규칙(기관 스펙 §16 "이후 소속").
 * 사용자 11-16: Adam(2014-12-22) v1 첫 쪽은 Kingma를 University of Amsterdam으로, v9(2017-01-30) 첫 쪽은 "University of Amsterdam, OpenAI"로
 * 적는다 — 논문 페이지에선 펼치지 않아도 "어? Adam과 OpenAI가?"가 보여야 하되 페이지의 핵심이 되지 않고, OpenAI 페이지에선 Adam이 OpenAI
 * 논문으로 서지 않되(편수·궤적·순위에 세지 않는다) 확실히 다른 표시로 보여야 한다. 화면 근거: reports/institutions/2026-11-16-later-affiliation-ux/sources.md.
 *
 * 한 규칙 — 뒤 기록 = (논문, 그 논문 저자의 관찰) 짝:
 *   ① 논문 날짜: 첫 쪽 읽기가 v1이면 그 판 날짜(versionDate — §16.2), 아니면 발행일(publication_date). 모르면 짝이 없다.
 *   ② 관찰: relations.ts loadAuthorObservations(이 표의 유일한 읽기 — 서 있는 관찰만) 중 날짜(valid_from)가 있는 것. 날짜가 논문 날짜보다
 *      뒤여야 한다. 그 논문에서 읽은 관찰(그 논문의 뒤 판 첫 쪽 paper_version · 첫 쪽 각주 now_at)은 같은 날이어도 된다 — 뒤 판은 판 번호로 이미
 *      뒤이고, 각주는 "그 판 날짜에 이미 다른 곳"이라는 그 논문 자신의 말이다(InstructGPT v1 2022-03-04 "Current affiliations: AA: Anthropic").
 *      다른 논문에서 읽은 관찰도 그 저자의 사실이라 쓴다(Kingma의 다른 2015년 논문에도 Adam v9의 OpenAI가 선다 — 근거 낱말이 그 논문을 밝힌다).
 *   ③ 기관: 적힌 표기(object_raw)를 별칭 원장(rebuild.ts loadAliasMap · aliasKey — 재구축과 같은 키)으로 접고 계열 맨 위(family.ts topOf)로
 *      올린다. 그 논문 링크(paper_institutions)의 계열과 같으면 뒤 기록이 아니다(Google Research → Google DeepMind는 소식이 아니다 — §15.6).
 *      그 논문 첫 쪽에 같은 이름(비교 키 preprocessAffiliation)이 적혀 있어도 아니다(첫 쪽 이름이 원장에서 아직 못 접혀 링크가 없을 때).
 *      원장에 없거나 아직 못 접은 표기(pending·기관 아님)는 빼고 센다(unfolded — 접기를 여기서 다시 만들지 않는다).
 *   ④ 뺀다: 첫 쪽 읽기가 없거나 논문 당시 소속이 하나도 없는 논문(그 논문의 기관을 모르면 "다른 기관"이라 말할 수 없다) · 첫 쪽 저자가 서재
 *      저자 목록과 다르다고 읽힌 논문(서재 저자가 다른 사람이다) · 정체성이 모호한 저자(남의 사실이 붙을 수 있다 — §16.2와 같은 자리).
 * 기관 쪽(역방향)도 같은 짝을 쓴다 — 기관 페이지의 "오기 전 논문" = 이 기관(산하를 둔 기관의 계열 전체 범위면 구성원)으로 접히는 짝을 가진
 * 논문. 그 논문은 ③ 때문에 이미 이 계열에 링크되지 않은 논문이다. 한 논문은 한 번 · 논문 날짜 내림. 편수·궤적·순위·스포트라이트에는 넣지 않는다.
 * 저자 검증만으로 선 사실(사용자 11-16 승인 — isGlanceFact): 근거가 저자 검증(author_verify)뿐인 (사람, 계열) 사실은 한눈 줄(논문 줄·머리 꼬리)과
 * 기관 페이지 "오기 전" 행·들어온 사람에 서지 않는다 — 검증기의 현 소속은 그 소속의 출처를 따로 적지 않고 정체성 사유만 남긴다(11-16 실DB 90건 중
 * 관찰 근거에 소속 URL이 붙은 것 5건). 논문 쪽은 그런 사실을 verifiedOnly로 따로 묶어 펼친 칸에만 "저자 확인만 · 줄에 세지 않음"으로 싣는다(펼친 칸은
 * 줄이 있을 때만 열린다). 같은 사람에게 논문 근거(뒤 판 첫 쪽·각주)나 사람 확인이 있으면 그 사실이 줄에 서고, 그 사람의 저자 검증 관찰은 펼친 칸의
 * 덧줄로만 남는다.
 *
 * 화면 말(사용자 결정 11-16) — 상대 시간 낱말("나중에"·"이전"·날짜 없는 "지금")만으로 쓰지 않는다: 날짜, 그 날짜가 무엇인지(판 첫 쪽 · 각주 ·
 * 확인), 누구의 사실인지를 적는다(`OpenAI · 2017년 1월 Kingma 소속 · v9 첫 쪽`). 저자 이름 옆에 기호(†·*·위첨자)를 달지 않는다 — 논문들이
 * 저마다의 각주 뜻으로 쓴다(조사 5번). 뒤 판이 옛 기관도 함께 적었는지(Kingma — Amsterdam과 OpenAI)는 관찰 근거의 samePage(그 쪽에 그 저자로
 * 적힌 이름 전부 — relations.ts가 뜻을 정하고 이동 한 규칙도 읽는 칸)로만 가르고, 칸이 없으면 짐작하지 않고 한 사실만 말한다.
 * 순수 코어(DB 0) + 작은 로더 둘(loadPapersAfterwards · loadInstitutionAfterwards). 말 만들기도 여기 한 벌이다(두 화면이 같은 말을 쓴다).
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import {
  authors, paperAuthors, paperInstitutions, papers, PAPER_TIME_KINDS, type AuthorObservationSource, type PrintedAffiliations,
} from "@/db/schema";
import type { Db } from "@/db/client";
import { cmpStr } from "@/lib/cmp";
import { aliasKey, loadInstitutionContext, type InstitutionPreload, type InstitutionRow } from "./rebuild";
import { familyPaperSets, institutionFamily } from "./family";
import { loadAuthorObservations, observationSamePage, type AuthorObservation } from "./relations";
import { authorListMismatch, readOf } from "./printed-shape";
import { preprocessAffiliation } from "./normalize";
import { gwa, euro } from "@/lib/ko-particle";

// ── 날짜 ─────────────────────────────────────────────────────────────────────────────────────

const FULL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const PARTIAL_DATE = /^\d{4}(-\d{2}(-\d{2})?)?$/;

/** 논문 자신의 날짜 — basis v1 = 첫 쪽 읽기가 v1 판(그 판 날짜) · published = 발행일(publication_date — 일부만 알 수도 있다). */
export type PaperDate = { date: string; basis: "v1" | "published" };

/** ① 논문 날짜 — v1 첫 쪽 읽기면 그 판 날짜, 아니면 발행일. 둘 다 모르면 null. */
export function paperDateOf(publicationDate: string | null | undefined, printed: PrintedAffiliations | null | undefined): PaperDate | null {
  const read = readOf(printed);
  if (read?.version === "v1" && read.versionDate && FULL_DATE.test(read.versionDate)) return { date: read.versionDate, basis: "v1" };
  const d = (publicationDate ?? "").trim();
  return PARTIAL_DATE.test(d) ? { date: d, basis: "published" } : null;
}

const startOf = (d: string): string => (d.length === 4 ? `${d}-01-01` : d.length === 7 ? `${d}-01` : d);
const endOf = (d: string): string => (d.length === 4 ? `${d}-12-31` : d.length === 7 ? `${d}-31` : d);

/** ② 관찰 날짜가 논문 날짜 뒤인가 — sameDayOk(그 논문에서 읽은 관찰)면 같은 날도 된다. 일부만 아는 논문 날짜("2014")는 뒤를 물을 때 그 기간의
 *  끝, 같은 날도 될 때 그 기간의 처음과 견준다(모르는 쪽으로 "뒤"라 말하지 않게). */
export function isAfterPaper(observed: string, paper: PaperDate, sameDayOk: boolean): boolean {
  return sameDayOk ? observed >= startOf(paper.date) : observed > endOf(paper.date);
}

// ── 짝(순수) ─────────────────────────────────────────────────────────────────────────────────

/** 근거의 앞뒤(조사 §4-5) — 그 논문 자신의 근거(뒤 판 첫 쪽 → 각주)가 확인보다 먼저, 사람 확인(user)이 저자 검증(author_verify)보다 먼저(저자
 *  검증만으로 선 사실은 줄에 서지 않는다 — 머리주석). 줄에 올릴 기관·사실을 고르는 첫 기준 — 줄에 서는 사람의 첫 사실이 늘 줄에 설 수 있는 사실이 된다. */
export const AFTERWARDS_SOURCE_RANK: Record<AuthorObservationSource, number> = { paper_version: 0, now_at: 1, user: 2, author_verify: 3 };

/** 한눈 줄·기관 페이지 행에 설 수 있는 근거인가 — 저자 검증(author_verify)은 아니다(머리주석 "저자 검증만으로 선 사실"). */
export const isGlanceSource = (source: AuthorObservationSource): boolean => source !== "author_verify";

/** 관찰이 나온 논문 — 근거 낱말("Adam v9 첫 쪽")·arXiv 판 링크의 재료. */
export type AfterwardsSourcePaper = { id: string; title: string | null; arxivId: string | null };

/** 짝 하나의 사실 — 관찰 한 행을 그 논문에 비춰 본 것. */
export type AfterwardsFact = {
  observationId: string;
  /** 접힌 기관(흡수처 해소 뒤 — 별칭 원장)과 그 이름·slug · 계열 맨 위 */
  institutionId: string;
  institutionName: string;
  institutionSlug: string;
  topId: string;
  /** 적힌 표기 그대로(object_raw) */
  raw: string;
  /** 관찰 날짜 YYYY-MM-DD(valid_from) */
  date: string;
  source: AuthorObservationSource;
  /** 판 "v9" — 논문 출처가 아니거나 스탬프 없는 쪽이면 null */
  version: string | null;
  /** 관찰이 나온 논문(paper_version·now_at만) */
  sourcePaper: AfterwardsSourcePaper | null;
  /** 이 논문에서 읽은 관찰인가(이 논문의 뒤 판 첫 쪽·각주) */
  ofThisPaper: boolean;
  /** 인쇄 원문 조각(evidence.printed — 논문 출처만) */
  printed: string | null;
  /** 뒤 판 첫 쪽이 같은 저자 칸에 함께 적은 그 저자의 논문 당시 기관(인쇄 조각으로 가른 것만 — 못 가르면 빈 배열, 짐작하지 않는다) */
  alongside: string[];
};

/** 사실 하나가 한눈 줄·기관 페이지 행에 설 수 있나(isGlanceSource). */
export const isGlanceFact = (f: Pick<AfterwardsFact, "source">): boolean => isGlanceSource(f.source);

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

/** 짝을 따지지 않은 까닭 — no_reading 첫 쪽 읽기 없음·실패 · no_paper_time 첫 쪽에 논문 당시 소속 없음 · author_list_mismatch 첫 쪽 저자 ≠ 서재
 *  저자 목록 · no_date 논문 날짜 모름. */
export type AfterwardsSkip = "no_reading" | "no_paper_time" | "author_list_mismatch" | "no_date";

export type AfterwardsContext = {
  insts: ReadonlyMap<string, InstitutionRow>;
  /** 별칭 원장 raw → 기관 id(흡수처 해소 — rebuild.ts loadAliasMap) */
  aliasMap: ReadonlyMap<string, string>;
  sourcePapers: ReadonlyMap<string, AfterwardsSourcePaper>;
  /** (논문, 저자) → 그 논문 첫 쪽에 그 저자로 적힌 이름(paper_authors.affiliations) — 함께 적힘을 출처 논문 쪽에서 가른다 */
  namesOn: (paperId: string, authorId: string) => readonly string[] | undefined;
};

export type AfterwardsPairs = {
  paperDate: PaperDate | null;
  skipped: AfterwardsSkip | null;
  pairs: { author: AfterwardsAuthor; fact: AfterwardsFact }[];
  /** 날짜는 맞는데 원장에 없거나 아직 못 접은 표기(aliasKey · 정렬 · 중복 제거) — 화면이 "세지 않음"으로 수만 말한다 */
  unfolded: string[];
};

const textOf = (e: Record<string, unknown> | null, key: string): string | null => {
  const v = e?.[key];
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
};

/** 함께 적힘 — 뒤 판 첫 쪽 관찰(paper_version)의 근거 samePage(relations.ts observationSamePage — 그 뒤 판 첫 쪽에 그 저자로 적힌 논문 당시 이름
 *  전부 · 이동 한 규칙 movement.ts의 "함께 적힘"과 같은 칸)에 그 저자의 출처 논문 v1 이름(paper_authors.affiliations — 비교 키 preprocessAffiliation)이
 *  있으면 그 기관. 칸이 없는 옛 관찰(근거 백필 전)은 가르지 않는다(빈 배열 — 짐작하지 않고 한 사실만 말한다). 뒤 기관과 같은 계열로 접히는
 *  이름은 함께라 말하지 않는다(같은 곳이다). */
function alongsideOf(o: AuthorObservation, laterTop: string, ctx: AfterwardsContext, topOf: (id: string) => string): string[] {
  if (o.source !== "paper_version" || o.paperId == null) return [];
  const samePage = observationSamePage(o.evidence);
  if (!samePage) return [];
  const v1Keys = new Set((ctx.namesOn(o.paperId, o.authorId) ?? []).map(preprocessAffiliation).filter((k) => k !== ""));
  const out: string[] = [];
  for (const name of samePage) {
    if (!v1Keys.has(preprocessAffiliation(name))) continue;
    const id = ctx.aliasMap.get(aliasKey(name));
    if (id != null && topOf(id) === laterTop) continue;
    const label = (id != null ? ctx.insts.get(id)?.name : undefined) ?? aliasKey(name);
    if (!out.includes(label)) out.push(label);
  }
  return out;
}

/** 한 논문의 짝(①~④) — 관찰은 그 논문 저자의 것만 넘긴다(다른 저자 관찰은 무시된다). */
export function afterwardsPairs(paper: AfterwardsPaperInput, observations: readonly AuthorObservation[], ctx: AfterwardsContext): AfterwardsPairs {
  const none = (skipped: AfterwardsSkip, paperDate: PaperDate | null = null): AfterwardsPairs => ({ paperDate, skipped, pairs: [], unfolded: [] });
  const read = readOf(paper.printed);
  if (!read) return none("no_reading");
  if (authorListMismatch(read)) return none("author_list_mismatch");
  const paperTime = read.institutions.filter((i) => PAPER_TIME_KINDS.includes(i.kind) && i.name.trim() !== "");
  if (paperTime.length === 0) return none("no_paper_time");
  const paperDate = paperDateOf(paper.publicationDate, paper.printed);
  if (!paperDate) return none("no_date");
  const { topOf } = institutionFamily(ctx.insts);
  const ownTops = new Set(paper.linkedInstitutionIds.map(topOf));
  const ownKeys = new Set(paperTime.map((i) => preprocessAffiliation(i.name)));
  const byId = new Map(paper.authors.map((a) => [a.id, a] as const));
  const pairs: AfterwardsPairs["pairs"] = [];
  const unfolded = new Set<string>();
  for (const o of observations) {
    const author = byId.get(o.authorId);
    if (!author || author.ambiguous || o.validFrom == null) continue;
    const ofThisPaper = o.paperId === paper.id;
    const sameDayOk = ofThisPaper && (o.source === "paper_version" || o.source === "now_at");
    if (!isAfterPaper(o.validFrom, paperDate, sameDayOk)) continue;
    if (ownKeys.has(preprocessAffiliation(o.raw))) continue;
    const institutionId = ctx.aliasMap.get(aliasKey(o.raw));
    const inst = institutionId != null ? ctx.insts.get(institutionId) : undefined;
    if (institutionId == null || !inst) {
      unfolded.add(aliasKey(o.raw));
      continue;
    }
    const topId = topOf(institutionId);
    if (ownTops.has(topId)) continue;
    const fromPaper = o.source === "paper_version" || o.source === "now_at";
    pairs.push({
      author,
      fact: {
        observationId: o.id, institutionId, institutionName: inst.name, institutionSlug: inst.slug, topId,
        raw: aliasKey(o.raw), date: o.validFrom, source: o.source, version: fromPaper ? o.paperVersion : null,
        sourcePaper: fromPaper && o.paperId != null ? ctx.sourcePapers.get(o.paperId) ?? { id: o.paperId, title: null, arxivId: null } : null,
        ofThisPaper, printed: fromPaper ? textOf(o.evidence, "printed") : null,
        alongside: alongsideOf(o, topId, ctx, topOf),
      },
    });
  }
  return { paperDate, skipped: null, pairs, unfolded: [...unfolded].sort(cmpStr) };
}

/** 사실의 앞뒤 — 이 논문 자신의 근거 → 출처 순(AFTERWARDS_SOURCE_RANK) → 이른 날짜 → 표기 → id(결정론). */
export function compareFacts(a: AfterwardsFact, b: AfterwardsFact): number {
  return Number(b.ofThisPaper) - Number(a.ofThisPaper)
    || AFTERWARDS_SOURCE_RANK[a.source] - AFTERWARDS_SOURCE_RANK[b.source]
    || cmpStr(a.date, b.date) || cmpStr(a.raw, b.raw) || cmpStr(a.observationId, b.observationId);
}

// ── 논문 쪽(계열마다 묶음) ─────────────────────────────────────────────────────────────────────

export type AfterwardsPerson = { authorId: string; slug: string; name: string; position: number; facts: AfterwardsFact[] };

/** 한 계열 묶음 — 표시 기관은 구성원 하나로만 접히면 그 기관(OpenAI), 둘 이상이면 계열 맨 위(Google). */
export type AfterwardsGroup = {
  topId: string;
  institutionId: string;
  name: string;
  slug: string | null;
  /** 계열 서재 편수 — 근거가 같을 때 줄에 먼저 올릴 기관의 둘째 기준(조사 12번 — 가중 상위) */
  libraryPapers: number;
  persons: AfterwardsPerson[];
};

export type PaperAfterwards = {
  paperId: string;
  paperDate: PaperDate | null;
  skipped: AfterwardsSkip | null;
  /** 한눈 줄에 서는 묶음 — 사람마다 줄에 설 수 있는 사실(isGlanceFact)이 하나 이상(그 사람의 첫 사실이 그것이다). 저자 검증 관찰도 덧사실로 든다. */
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
 *  줄에 설 수 있는 사실, verifiedOnly는 전부)의 구성원이 하나면 그 기관, 둘 이상이면 계열 맨 위. */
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
    const members = new Set(list.flatMap((p) => p.facts.filter(shows).map((f) => f.institutionId)));
    const shownId = members.size === 1 ? [...members][0] : topId;
    const inst = ctx.insts.get(shownId) ?? ctx.insts.get(topId);
    return { topId, institutionId: shownId, name: inst?.name ?? shownId, slug: inst?.slug ?? null, libraryPapers: ctx.libraryPapers?.get(topId) ?? 0, persons: list };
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

/** 기관 페이지 한 행 = 논문 하나 — 그 논문 저자 중 이 기관(범위)으로 접히는 짝을 가진 사람(위치 순 · 사람마다 사실은 앞뒤 순). */
export type InstitutionAfterwardsRow = {
  paperId: string;
  title: string | null;
  paperDate: PaperDate;
  persons: { author: AfterwardsAuthor; facts: AfterwardsFact[] }[];
};

/** 들어온 사람 하나(사람 단위 시안) — 이 기관 첫 기록(가장 이른 날짜 · 같으면 근거 순)과 그 기록으로 이어진 논문(논문 날짜 내림). */
export type InstitutionArrival = { author: AfterwardsAuthor; first: AfterwardsFact; facts: number; papers: { paperId: string; title: string | null; paperDate: PaperDate }[] };

export type InstitutionAfterwards = {
  institutionId: string;
  name: string;
  /** 산하를 둔 기관의 계열 전체 범위인가(말에 "계열"을 붙인다) */
  familyWide: boolean;
  rows: InstitutionAfterwardsRow[];
  arrivals: InstitutionArrival[];
};

/** 논문 날짜 내림(일부만 아는 날짜는 그 기간의 처음으로) → 제목 → id. */
const byPaperDateDesc = (a: { paperDate: PaperDate; title: string | null; paperId: string }, b: typeof a): number =>
  cmpStr(startOf(b.paperDate.date), startOf(a.paperDate.date)) || cmpStr(a.title ?? "", b.title ?? "") || cmpStr(a.paperId, b.paperId);

/** 짝 → 기관 페이지 행(target = 이 기관 또는 계열 구성원 id). 한 논문은 한 행. 줄에 설 수 있는 사실만(isGlanceFact — 저자 검증뿐인 사람은 이 기관의
 *  "오기 전" 저자가 아니다, 머리주석). */
export function institutionAfterwardsRows(
  items: readonly { paper: AfterwardsPaperInput; core: AfterwardsPairs }[], target: ReadonlySet<string>,
): InstitutionAfterwardsRow[] {
  const rows: InstitutionAfterwardsRow[] = [];
  for (const { paper, core } of items) {
    if (!core.paperDate) continue;
    const byAuthor = new Map<string, { author: AfterwardsAuthor; facts: AfterwardsFact[] }>();
    for (const { author, fact } of core.pairs) {
      if (!target.has(fact.institutionId) || !isGlanceFact(fact)) continue;
      const e = byAuthor.get(author.id) ?? { author, facts: [] };
      e.facts.push(fact);
      byAuthor.set(author.id, e);
    }
    if (byAuthor.size === 0) continue;
    const persons = [...byAuthor.values()].sort((a, b) => a.author.position - b.author.position || cmpStr(a.author.id, b.author.id));
    for (const p of persons) p.facts.sort(compareFacts);
    rows.push({ paperId: paper.id, title: paper.title, paperDate: core.paperDate, persons });
  }
  return rows.sort(byPaperDateDesc);
}

/** 행 → 들어온 사람 — 첫 기록 날짜 내림 → 이름. 첫 기록 = 그 사람 사실 중 가장 이른 날짜(같으면 근거 순). */
export function institutionArrivals(rows: readonly InstitutionAfterwardsRow[]): InstitutionArrival[] {
  type Entry = { author: AfterwardsAuthor; facts: Map<string, AfterwardsFact>; papers: InstitutionArrival["papers"] };
  const byAuthor = new Map<string, Entry>();
  for (const r of rows) {
    for (const p of r.persons) {
      const e: Entry = byAuthor.get(p.author.id) ?? { author: p.author, facts: new Map(), papers: [] };
      for (const f of p.facts) e.facts.set(f.observationId, f);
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

/** loadAuthorObservations를 나눠 부른다(저자 전량 — 기관 쪽 역방향은 어느 저자가 이 기관 관찰을 가졌는지 표를 직접 묻지 않고 읽기 함수만 쓴다). */
const OBS_CHUNK = 2000;
async function observationsFor(db: Db, authorIds: readonly string[]): Promise<AuthorObservation[]> {
  const ids = [...new Set(authorIds)];
  const out: AuthorObservation[] = [];
  for (let i = 0; i < ids.length; i += OBS_CHUNK) out.push(...(await loadAuthorObservations(db, ids.slice(i, i + OBS_CHUNK))));
  return out;
}

type Material = {
  inputs: AfterwardsPaperInput[];
  observationsByAuthor: Map<string, AuthorObservation[]>;
  ctx: AfterwardsContext;
};

/** 논문들의 재료 한 벌 — 논문 행·서재 저자·링크·관찰(주면 그것, 없으면 그 저자들 것)·출처 논문·출처 논문의 저자 이름. */
async function loadMaterial(
  db: Db, paperIds: readonly string[], pre: { insts: Map<string, InstitutionRow>; aliasMap: Map<string, string> }, given?: readonly AuthorObservation[],
): Promise<Material> {
  const ids = [...new Set(paperIds)];
  const empty: Material = {
    inputs: [], observationsByAuthor: new Map(),
    ctx: { insts: pre.insts, aliasMap: pre.aliasMap, sourcePapers: new Map(), namesOn: () => undefined },
  };
  if (ids.length === 0) return empty;
  const paperRows = await db
    .select({ id: papers.id, title: papers.title, publicationDate: papers.publicationDate, printed: papers.printedAffiliations, arxivId: papers.arxivId })
    .from(papers)
    .where(inArray(papers.id, ids));
  const authorRows = await db
    .select({
      paperId: paperAuthors.paperId, authorId: authors.id, slug: authors.slug, name: authors.name, position: paperAuthors.position,
      verdict: authors.identityVerdict,
    })
    .from(paperAuthors)
    .innerJoin(authors, eq(authors.id, paperAuthors.authorId))
    .where(inArray(paperAuthors.paperId, ids))
    .orderBy(asc(paperAuthors.paperId), asc(paperAuthors.position));
  const linkRows = await db
    .select({ paperId: paperInstitutions.paperId, institutionId: paperInstitutions.institutionId })
    .from(paperInstitutions)
    .where(inArray(paperInstitutions.paperId, ids));
  const obs = given ?? (await observationsFor(db, authorRows.map((r) => r.authorId)));
  const observationsByAuthor = new Map<string, AuthorObservation[]>();
  for (const o of obs) {
    const list = observationsByAuthor.get(o.authorId) ?? [];
    list.push(o);
    observationsByAuthor.set(o.authorId, list);
  }
  // 출처 논문 — 제목·arXiv 번호(근거 낱말·판 링크)와 그 논문 첫 쪽에 그 저자로 적힌 이름(함께 적힘)
  const sourceIds = [...new Set(obs.map((o) => o.paperId).filter((x): x is string => x != null))];
  const sourcePapers = new Map<string, AfterwardsSourcePaper>(paperRows.map((p) => [p.id, { id: p.id, title: p.title, arxivId: p.arxivId }] as const));
  const missing = sourceIds.filter((id) => !sourcePapers.has(id));
  if (missing.length > 0) {
    for (const p of await db.select({ id: papers.id, title: papers.title, arxivId: papers.arxivId }).from(papers).where(inArray(papers.id, missing))) {
      sourcePapers.set(p.id, p);
    }
  }
  const names = new Map<string, string[]>();
  const obsAuthors = [...new Set(obs.filter((o) => o.paperId != null).map((o) => o.authorId))];
  if (sourceIds.length > 0 && obsAuthors.length > 0) {
    const rows = await db
      .select({ paperId: paperAuthors.paperId, authorId: paperAuthors.authorId, affiliations: paperAuthors.affiliations })
      .from(paperAuthors)
      .where(and(inArray(paperAuthors.paperId, sourceIds), inArray(paperAuthors.authorId, obsAuthors)));
    for (const r of rows) names.set(`${r.paperId}:${r.authorId}`, r.affiliations);
  }
  const authorsByPaper = new Map<string, AfterwardsAuthor[]>();
  for (const r of authorRows) {
    const list = authorsByPaper.get(r.paperId) ?? [];
    list.push({ id: r.authorId, slug: r.slug, name: r.name, position: r.position, ambiguous: r.verdict === "ambiguous" });
    authorsByPaper.set(r.paperId, list);
  }
  const linksByPaper = new Map<string, string[]>();
  for (const l of linkRows) linksByPaper.set(l.paperId, [...(linksByPaper.get(l.paperId) ?? []), l.institutionId]);
  const inputs: AfterwardsPaperInput[] = paperRows
    .map((p) => ({
      id: p.id, title: p.title, publicationDate: p.publicationDate, printed: p.printed ?? null,
      linkedInstitutionIds: linksByPaper.get(p.id) ?? [], authors: authorsByPaper.get(p.id) ?? [],
    }))
    .sort((a, b) => cmpStr(a.id, b.id));
  return {
    inputs, observationsByAuthor,
    ctx: { insts: pre.insts, aliasMap: pre.aliasMap, sourcePapers, namesOn: (paperId, authorId) => names.get(`${paperId}:${authorId}`) },
  };
}

const observationsOfPaper = (m: Material, p: AfterwardsPaperInput): AuthorObservation[] =>
  p.authors.flatMap((a) => m.observationsByAuthor.get(a.id) ?? []);

async function contextOf(db: Db, pre?: InstitutionPreload): Promise<{ insts: Map<string, InstitutionRow>; aliasMap: Map<string, string> }> {
  if (pre?.insts && pre.aliasMap) return { insts: pre.insts, aliasMap: pre.aliasMap };
  const ctx = await loadInstitutionContext(db);
  return { insts: pre?.insts ?? ctx.insts, aliasMap: pre?.aliasMap ?? ctx.aliasMap };
}

/** 논문들의 뒤 기록(논문 페이지 — 한 편 · 실DB 셈 — 전량). 넘긴 논문 중 서재에 있는 것마다 항목이 선다. */
export async function loadPapersAfterwards(db: Db, paperIds: readonly string[], pre?: InstitutionPreload): Promise<Map<string, PaperAfterwards>> {
  const ctx = await contextOf(db, pre);
  const m = await loadMaterial(db, paperIds, ctx);
  const cores = m.inputs.map((p) => ({ p, core: afterwardsPairs(p, observationsOfPaper(m, p), m.ctx) }));
  // 서재 편수(묶음 순서의 둘째 기준)는 묶음이 둘 이상인 논문이 있을 때만 읽는다(링크 전량 — 계열 distinct, family.ts).
  const needCounts = cores.some(({ core }) => new Set(core.pairs.map((x) => x.fact.topId)).size > 1);
  let libraryPapers: Map<string, number> | undefined;
  if (needCounts) {
    const links = await db.select({ paperId: paperInstitutions.paperId, institutionId: paperInstitutions.institutionId }).from(paperInstitutions);
    const sets = familyPaperSets(institutionFamily(ctx.insts), links).family;
    libraryPapers = new Map([...sets].map(([top, s]) => [top, s.size] as const));
  }
  return new Map(cores.map(({ p, core }) => [p.id, groupPaperAfterwards(p.id, core, { insts: ctx.insts, libraryPapers })] as const));
}

/** 한 편(논문 페이지). 서재에 없는 id면 빈 결과(skipped no_reading). */
export async function loadPaperAfterwards(db: Db, paperId: string, pre?: InstitutionPreload): Promise<PaperAfterwards> {
  return (await loadPapersAfterwards(db, [paperId], pre)).get(paperId)
    ?? { paperId, paperDate: null, skipped: "no_reading", groups: [], verifiedOnly: [], unfolded: [] };
}

/** 기관 페이지의 "오기 전 논문" — scope family는 산하를 둔 기관이면 계열 구성원 전부, 그 밖(잎·direct)은 이 기관 하나. */
export async function loadInstitutionAfterwards(
  db: Db, institutionId: string, scope: "family" | "direct", pre?: InstitutionPreload,
): Promise<InstitutionAfterwards> {
  const ctx = await contextOf(db, pre);
  const family = institutionFamily(ctx.insts);
  const inst = ctx.insts.get(institutionId);
  const familyWide = scope === "family" && family.isParent(institutionId);
  const empty: InstitutionAfterwards = { institutionId, name: inst?.name ?? "", familyWide, rows: [], arrivals: [] };
  if (!inst) return empty;
  const target = new Set(familyWide ? family.membersOf(institutionId) : [institutionId]);
  const allAuthors = (await db.select({ id: authors.id }).from(authors)).map((r) => r.id);
  const hits = (await observationsFor(db, allAuthors)).filter((o) => {
    if (o.validFrom == null || !isGlanceSource(o.source)) return false; // 저자 검증뿐인 사실은 행이 아니다(institutionAfterwardsRows와 같은 규칙)
    const id = ctx.aliasMap.get(aliasKey(o.raw));
    return id != null && target.has(id);
  });
  if (hits.length === 0) return empty;
  const candidates = [...new Set(hits.map((o) => o.authorId))];
  const paperIds = [...new Set((await db.select({ paperId: paperAuthors.paperId }).from(paperAuthors).where(inArray(paperAuthors.authorId, candidates))).map((r) => r.paperId))];
  const m = await loadMaterial(db, paperIds, ctx, hits);
  const rows = institutionAfterwardsRows(m.inputs.map((p) => ({ paper: p, core: afterwardsPairs(p, observationsOfPaper(m, p), m.ctx) })), target);
  return { institutionId, name: inst.name, familyWide, rows, arrivals: institutionArrivals(rows) };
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

/** 출처 논문 앞말 — 이 논문에서 읽은 관찰이면 비고(titled면 그래도 단다), 다른 논문이면 짧은 제목. */
const sourcePrefix = (f: AfterwardsFact, titled: boolean): string =>
  f.sourcePaper && (titled || !f.ofThisPaper) ? `${shortTitle(f.sourcePaper.title)} ` : "";

/** 그 날짜가 무엇인지 — "v9 첫 쪽" · "Adam v9 첫 쪽" · "v1 각주" · "확인"(저자 검증) · "사람 확인"(사람이 되돌린 값). */
export function basisText(f: AfterwardsFact, opts: { titled?: boolean } = {}): string {
  const pre = sourcePrefix(f, opts.titled ?? false);
  switch (f.source) {
    case "paper_version": return `${pre}${f.version ?? "뒤 판"} 첫 쪽`;
    case "now_at": return `${pre}${f.version ? `${f.version} ` : ""}각주`;
    case "author_verify": return "확인";
    case "user": return "사람 확인";
  }
}

/** 행 꼴의 "어디에" — "v9에" · "Adam v9에" · "v1 각주에" · "확인 기준" · "사람 확인 기준". */
function atPhrase(f: AfterwardsFact): string {
  const pre = sourcePrefix(f, false);
  switch (f.source) {
    case "paper_version": return `${pre}${f.version ?? "뒤 판"}에`;
    case "now_at": return `${pre}${f.version ? `${f.version} ` : ""}각주에`;
    case "author_verify": return "확인 기준";
    case "user": return "사람 확인 기준";
  }
}

/** 근거가 여럿 섞인 줄의 근거 낱말 — 종류마다 한 번(출처 순): "v2·v3 첫 쪽, 각주, 확인". 제목은 싣지 않는다(펼친 칸이 사람마다 밝힌다). */
export function basisSummary(facts: readonly AfterwardsFact[]): string {
  const sources = [...new Set(facts.map((f) => f.source))].sort((a, b) => AFTERWARDS_SOURCE_RANK[a] - AFTERWARDS_SOURCE_RANK[b]);
  return sources.map((s) => {
    if (s === "paper_version") {
      const versions = [...new Set(facts.filter((f) => f.source === s).map((f) => f.version ?? ""))]
        .filter(Boolean).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
      return `${versions.length > 0 ? `${versions.join("·")} ` : ""}첫 쪽`;
    }
    return s === "now_at" ? "각주" : s === "author_verify" ? "확인" : "사람 확인";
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

/** 펼친 칸 — 사람마다 사실 줄("2017년 1월 v9 첫 쪽 · University of Amsterdam과 함께")·인쇄 원문·링크. 저자 확인의 원문은 적힌 값이 기관
 *  이름과 다를 때만 싣는다. 줄에 서는 묶음(groups)이 없으면 null — 펼친 칸은 줄을 눌러 여는 칸이다. 저자 검증뿐인 사람(verifiedOnly)은 같은 계열
 *  묶음의 뒤에, 그 계열이 줄에 없으면 묶음들 뒤에 따로 서고 사실 말이 VERIFIED_ONLY_TEXT다(한 계열은 한 묶음 — 화면이 slug를 열쇠로 쓴다). */
export function paperLaterPanel(v: PaperAfterwards): LaterPanel | null {
  if (v.groups.length === 0 || !v.paperDate) return null;
  const when = v.paperDate.basis === "v1" ? `${ymText(v.paperDate.date)} v1` : `발행일 ${ymText(v.paperDate.date)}`;
  const factOf = (g: AfterwardsGroup, f: AfterwardsFact, verifiedOnly: boolean): LaterPanelFact => {
    const links: LaterLink[] = [];
    if (f.sourcePaper && !f.ofThisPaper) links.push({ href: `/papers/${f.sourcePaper.id}`, label: `${shortTitle(f.sourcePaper.title)} →`, external: false });
    const arxiv = arxivVersionHref(f);
    if (arxiv) links.push({ href: arxiv, label: `arXiv ${f.version} ↗`, external: true });
    const along = f.alongside.length > 0 ? ` · ${withGwa(f.alongside)} 함께` : "";
    const name = f.institutionName !== g.name ? ` · ${f.institutionName}` : "";
    return {
      text: `${ymText(f.date)} ${verifiedOnly ? VERIFIED_ONLY_TEXT : basisText(f)}${name}${along}`,
      quote: f.printed ?? (f.raw !== f.institutionName ? f.raw : null),
      links,
    };
  };
  const personOf = (g: AfterwardsGroup, p: AfterwardsPerson, verifiedOnly: boolean): LaterPanelPerson =>
    ({ name: p.name, slug: p.slug, facts: p.facts.map((f) => factOf(g, f, verifiedOnly)) });
  const onlyByTop = new Map(v.verifiedOnly.map((g) => [g.topId, g] as const));
  const groups: LaterPanelGroup[] = v.groups.map((g) => ({
    name: g.name,
    slug: g.slug,
    persons: [...g.persons.map((p) => personOf(g, p, false)), ...(onlyByTop.get(g.topId)?.persons ?? []).map((p) => personOf(g, p, true))],
  }));
  const shownTops = new Set(v.groups.map((g) => g.topId));
  for (const g of v.verifiedOnly) {
    if (!shownTops.has(g.topId)) groups.push({ name: g.name, slug: g.slug, persons: g.persons.map((p) => personOf(g, p, true)) });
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

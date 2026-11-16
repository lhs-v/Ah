/**
 * 저자의 뒤 기록(afterwards.ts — 기관 스펙 §16 "이후 소속" · §16.6) — 규칙은 자리 한 벌(positions.ts)의 논문·기관 도우미이고, 여기는 그 결과의
 * 사실·묶음·행과 말이다.
 *   ① 논문 날짜 = v1 첫 쪽 읽기면 그 판 날짜, 아니면 발행일 ② 근거 날짜가 그 뒤(그 논문에서 읽은 뒤 판·각주는 같은 날도) ③ 계열이 그 논문의
 *   링크 계열과 같으면 소식이 아니다 · 첫 쪽에 같은 이름이 적혀 있어도 ④ 원장에 없는 표기는 빼고 센다 ⑤ 읽기 없음·저자 목록 어긋남·논문
 *   당시 소속 없음·날짜 모름·정체성 모호는 따지지 않는다. 역방향(기관 페이지)은 같은 뒤 자리를 대상 기관(계열 범위)으로 고른다.
 * 재료는 칸(positions.ts buildAuthorColumns — 논문 칸·뒤 판 칸·각주 칸·확인 칸)이다. 전엔 관찰 표만 읽어 다른 논문의 첫 쪽을 보지 못했다.
 * 말: 상대 시간 낱말만으로 쓰지 않는다(날짜·근거·누구) · 이름 옆 기호 없음 · 함께 적힘은 같은 쪽 기관(뒤 판은 근거 samePage)으로만.
 * 예시는 Adam(arXiv 1412.6980) — v1(2014-12-22) Kingma = University of Amsterdam · v9(2017-01-30) "University of Amsterdam, OpenAI".
 */
import { describe, it, expect } from "vitest";
import type { PrintedAffiliations, PrintedInstitution, PrintedKind } from "@/db/schema";
import { addAuthorObservations } from "@/institutions/relations";
import type { InstitutionRow } from "@/institutions/rebuild";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import { institutionFamily } from "@/institutions/family";
import {
  buildAuthorColumns, institutionBeforeOf, paperFrameOf, paperPositionsOf, positionsOf,
  type AuthorPositions, type CheckNote, type ColumnAuthor, type DatedCell, type PageMate, type PersonIdentity, type PositionContext, type UnfoldedName,
} from "@/institutions/positions";
import {
  afterwardsPairs, basisSummary, euro, factRowRest, finalSoundOf, groupPaperAfterwards, gwa, institutionAfterwardsOf,
  institutionLaterView, isAfterPaper, loadInstitutionAfterwards, loadPaperAfterwards, paperDateOf, paperLaterHead, paperLaterLine,
  paperLaterPanel, shortPersonName, shortTitle, spanText, ymText,
  type AfterwardsContext, type AfterwardsPaperInput,
} from "@/institutions/afterwards";
import { createTestDb } from "../helpers/db";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "./fixture";
import { eq } from "drizzle-orm";
import { authors, papers } from "@/db/schema";

type Read = Extract<PrintedAffiliations, { status: "read" }>;
const at = (name: string, kind: PrintedKind, printed: string, authorPositions: number[]): PrintedInstitution =>
  ({ name, unit: null, printed, kind, authorPositions });
const reading = (institutions: PrintedInstitution[], over: Partial<Read> = {}): Read => ({
  v: 1, status: "read", source: "llm", readAt: "2026-11-16T00:00:00.000Z", model: null,
  hasInfo: true, authorListMatches: true, unassigned: [], institutions, ...over,
});

// ── 순수 픽스처: 기관 · 계열 · 저자 ─────────────────────────────────────────────────────────
const inst = (id: string, slug: string, name: string, parentId: string | null = null, mergedIntoId: string | null = null): InstitutionRow =>
  ({ id, slug, name, parentId, mergedIntoId });
const INSTS = new Map<string, InstitutionRow>([
  ["uva", inst("uva", "university-of-amsterdam", "University of Amsterdam")],
  ["uoft", inst("uoft", "university-of-toronto", "University of Toronto")],
  ["oai", inst("oai", "openai", "OpenAI")],
  ["g", inst("g", "google", "Google")],
  ["gr", inst("gr", "google-research", "Google Research", "g")],
  ["gdm", inst("gdm", "google-deepmind", "Google DeepMind", "g")],
  ["brain", inst("brain", "google-brain", "Google Brain", null, "gdm")],
  ["ant", inst("ant", "anthropic", "Anthropic")],
]);
const NAME: Record<string, string> = Object.fromEntries([...INSTS.values()].map((i) => [i.id, i.name]));
const family = institutionFamily(INSTS);
/** 그때 이름의 지금 기관 — Google Brain → Google DeepMind 2023-04-20(씨앗 관계 날짜) */
const PCTX: PositionContext = { topOf: family.topOf, nowOf: (id) => (id === "brain" ? { id: "gdm", since: "2023-04-20" } : null) };
const ADAM = "adam";
const ADAM_TITLE = "Adam: A Method for Stochastic Optimization";
const OTHER = "vae";
const OTHER_TITLE = "Auto-Encoding Variational Bayes";
const ctxOf = (): AfterwardsContext => ({
  insts: INSTS, positions: PCTX,
  sourcePapers: new Map([
    [ADAM, { id: ADAM, title: ADAM_TITLE, arxivId: "1412.6980" }],
    [OTHER, { id: OTHER, title: OTHER_TITLE, arxivId: "1312.6114" }],
  ]),
});
const kingma = { id: "kingma", slug: "diederik-p-kingma", name: "Diederik P. Kingma", position: 0, ambiguous: false };
const ba = { id: "ba", slug: "jimmy-ba", name: "Jimmy Ba", position: 1, ambiguous: false };
const cho = { id: "cho", slug: "kyunghyun-cho", name: "Kyunghyun Cho", position: 2, ambiguous: false };

/** Adam — v1 첫 쪽 읽기(판 날짜 2014-12-22) · 링크 = 두 대학. */
const adamPaper = (over: Partial<AfterwardsPaperInput> = {}): AfterwardsPaperInput => ({
  id: ADAM, title: ADAM_TITLE, publicationDate: "2014-12-22",
  printed: reading([
    at("University of Amsterdam", "affiliation", "University of Amsterdam", [0]),
    at("University of Toronto", "affiliation", "University of Toronto", [1]),
  ], { version: "v1", versionDate: "2014-12-22" }),
  linkedInstitutionIds: ["uva", "uoft"], authors: [kingma, ba, cho], ...over,
});

// ── 칸 손 픽스처(positions.ts DatedCell — 로더가 만드는 모양) ─────────────────────────────────
const mate = (id: string): PageMate => ({ id, thenId: id, raw: NAME[id] });
/** 논문 칸 — 그 논문 첫 쪽의 주 소속(이 논문은 Adam: Kingma uva · Ba uoft) */
const paperCell = (authorId: string, instId: string, date: string, paperId: string, title: string, over: Partial<DatedCell> = {}): DatedCell =>
  ({ authorId, instId, date, paperId, title, raw: NAME[instId], ...over });
const ADAM_CELLS = (): DatedCell[] => [paperCell("kingma", "uva", "2014-12-22", ADAM, ADAM_TITLE), paperCell("ba", "uoft", "2014-12-22", ADAM, ADAM_TITLE)];
/** v9 첫 쪽 — 주 소속 Amsterdam, OpenAI 함께(근거 samePage ["University of Amsterdam", "OpenAI"]) */
const v9 = (over: Partial<DatedCell> = {}): DatedCell => ({
  authorId: "kingma", instId: "uva", date: "2017-01-30", paperId: ADAM, title: ADAM_TITLE, source: "observation", basis: "later_page", version: "v9",
  pageMates: [mate("oai")], observedId: "oai", observedThenId: "oai", raw: "OpenAI", printed: "University of Amsterdam, OpenAI", observationId: "v9-obs", ...over,
});
/** v9 첫 쪽이 OpenAI를 주 소속으로 적은 꼴(옛 관찰처럼 한 사실) */
const v9Main = (over: Partial<DatedCell> = {}): DatedCell => v9({ instId: "oai", pageMates: [], observedId: "oai", printed: "OpenAI", ...over });
/** 각주 칸 — "Now at X" */
const foot = (authorId: string, instId: string, date: string, paperId: string, title: string, version: string | null, printed: string, id: string): DatedCell => ({
  authorId, instId, date, paperId, title, source: "observation", basis: "footnote", version, raw: NAME[instId], observedId: instId, printed, observationId: id,
});
type Check = { authorId: string; instId: string | null; raw: string; date: string | null; source: CheckNote["source"]; id: string };
const check = (authorId: string, raw: string, date: string | null, source: CheckNote["source"] = "author_verify", id = `${authorId}-check`): Check => {
  const instId = Object.entries(NAME).find(([, n]) => n === raw)?.[0] ?? null;
  return { authorId, instId, raw, date, source, id };
};
const PEOPLE = [kingma, ba, cho, { id: "dan", slug: "dan", name: "Dan", position: 3, ambiguous: false }];

/** 칸·확인·못 접은 이름 → 자리 책(positions.ts positionsOf — 로더와 같은 길). */
function bookOf(cells: DatedCell[], checks: Check[] = [], extra: { unfolded?: UnfoldedName[]; identity?: Record<string, PersonIdentity> } = {}): Map<string, AuthorPositions> {
  const rows: ColumnAuthor[] = PEOPLE.map((p) => {
    const c = checks.find((x) => x.authorId === p.id && x.instId != null);
    return {
      id: p.id, slug: p.slug, name: p.name, currentInstId: c?.instId ?? null, currentDate: c?.date ?? null, currentRaw: c?.raw ?? null,
      currentCheck: c ? { source: c.source, observationId: c.id, reason: "정체성 사유", links: [], url: null, quote: null, asOf: null } : null,
    };
  });
  const unfolded = [...(extra.unfolded ?? []), ...checks.filter((c) => c.instId == null).map((c): UnfoldedName => ({ authorId: c.authorId, raw: c.raw, date: c.date, source: c.source, paperId: null }))];
  const columns = buildAuthorColumns(cells, rows, { tail: true });
  const book = new Map<string, AuthorPositions>();
  for (const col of columns) {
    book.set(col.authorId, positionsOf(col, PCTX, { identity: extra.identity?.[col.authorId], unfolded: unfolded.filter((u) => u.authorId === col.authorId) }));
  }
  // 칸이 없는 저자도 못 접은 이름을 들 수 있다(현 소속이 원장에 없을 때) — 빈 열의 자리 책
  for (const u of unfolded) {
    if (book.has(u.authorId)) continue;
    const p = PEOPLE.find((x) => x.id === u.authorId)!;
    book.set(u.authorId, positionsOf({ authorId: p.id, authorSlug: p.slug, authorName: p.name, cells: [] }, PCTX, { unfolded: unfolded.filter((x) => x.authorId === u.authorId) }));
  }
  return book;
}

const group = (paper: AfterwardsPaperInput, cells: DatedCell[], checks: Check[] = [], libraryPapers?: Map<string, number>, extra: Parameters<typeof bookOf>[2] = {}) =>
  groupPaperAfterwards(paper.id, afterwardsPairs(paper, bookOf(cells, checks, extra), ctxOf()), { insts: INSTS, libraryPapers });

describe("① 논문 날짜 · ② 날짜 규칙", () => {
  it("v1 첫 쪽 읽기면 그 판 날짜, 아니면 발행일(일부만 알아도) · 둘 다 모르면 null", () => {
    expect(paperDateOf("2014-12-22", reading([], { version: "v1", versionDate: "2014-12-23" }))).toEqual({ date: "2014-12-23", basis: "v1" });
    expect(paperDateOf("2014-12-22", reading([], { version: "v9", versionDate: "2017-01-30" }))).toEqual({ date: "2014-12-22", basis: "published" });
    expect(paperDateOf("2014", null)).toEqual({ date: "2014", basis: "published" });
    expect(paperDateOf(null, reading([], { version: "v9", versionDate: "2017-01-30" }))).toBeNull();
    expect(paperDateOf("Dec 2014", null)).toBeNull();
  });
  it("뒤 = 엄격히 뒤(일부만 아는 날짜는 그 기간 끝) · 같은 날도 되는 자리(그 논문의 뒤 판·각주)는 기간 처음부터", () => {
    const d = { date: "2014-12-22", basis: "v1" as const };
    expect(isAfterPaper("2014-12-23", d, false)).toBe(true);
    expect(isAfterPaper("2014-12-22", d, false)).toBe(false);
    expect(isAfterPaper("2014-12-22", d, true)).toBe(true);
    expect(isAfterPaper("2014-12-21", d, true)).toBe(false);
    const y = { date: "2014", basis: "published" as const };
    expect(isAfterPaper("2014-06-01", y, false)).toBe(false); // 2014년 논문의 2014-06 근거는 "뒤"라 말할 수 없다
    expect(isAfterPaper("2015-01-01", y, false)).toBe(true);
    expect(isAfterPaper("2014-06-01", y, true)).toBe(true);
  });
  it("근거 날짜가 논문 날짜 이전·같은 날(다른 출처)·없음이면 짝이 아니다 · 그 논문 v1 각주는 같은 날이어도 짝", () => {
    const got = afterwardsPairs(adamPaper(), bookOf([
      ...ADAM_CELLS(),
      v9({ date: "2014-12-01", observationId: "early" }), // 앞
      foot("kingma", "ant", "2014-12-22", ADAM, ADAM_TITLE, "v1", "†Now at Anthropic.", "foot"), // 그 논문 각주 — 같은 날도 된다
    ], [
      check("kingma", "Anthropic", "2014-12-22", "author_verify", "same"), // 같은 날 · 논문 밖 확인
      check("ba", "Anthropic", null, "author_verify", "undated"), // 날짜 없는 확인
    ]), ctxOf());
    expect(got.pairs.map((x) => x.fact.observationId)).toEqual(["foot"]);
  });
});

describe("③ 계열 · ④ 원장 · ⑤ 따지지 않는 논문", () => {
  it("Adam: v9의 OpenAI가 Kingma 한 사람의 OpenAI 묶음이 된다(함께 적힘) — 근거·판·출처 논문을 싣는다", () => {
    const v = group(adamPaper(), [...ADAM_CELLS(), v9()]);
    expect(v.skipped).toBeNull();
    expect(v.paperDate).toEqual({ date: "2014-12-22", basis: "v1" });
    expect(v.groups.map((g) => [g.name, g.slug, g.persons.map((p) => p.name)])).toEqual([["OpenAI", "openai", ["Diederik P. Kingma"]]]);
    const f = v.groups[0].persons[0].facts[0];
    expect(f).toMatchObject({
      institutionId: "oai", topId: "oai", date: "2017-01-30", source: "paper_version", version: "v9", ofThisPaper: true, position: "coListed",
      printed: "University of Amsterdam, OpenAI", alongside: ["University of Amsterdam"], sourcePaper: { id: ADAM, arxivId: "1412.6980" },
    });
  });
  it("다른 논문의 첫 쪽도 뒤 기록이다(감사 §3-2) — Kingma의 2020년 Google Brain 첫 쪽: 그때 이름 Google Brain, 펼친 칸에 \"2023년 4월부터 Google DeepMind\"", () => {
    const sde = paperCell("kingma", "gdm", "2020-11-26", "sde", "Score-Based Generative Modeling through Stochastic Differential Equations", { thenId: "brain", raw: "Google Brain" });
    const v = group(adamPaper(), [...ADAM_CELLS(), v9(), sde]);
    expect(v.groups.map((g) => [g.name, g.slug, g.nowName, g.nowSince])).toEqual([
      ["OpenAI", "openai", null, null], ["Google Brain", "google-brain", "Google DeepMind", "2023-04-20"],
    ]);
    expect(v.groups[1].persons[0].facts[0]).toMatchObject({
      institutionId: "gdm", thenId: "brain", institutionName: "Google Brain", topId: "g", source: "first_page", date: "2020-11-26", ofThisPaper: false, position: "run",
    });
    expect(paperLaterLine(v)).toEqual({ lead: "OpenAI 외 1곳", rest: "2017~2020년 Kingma 소속 · v9 첫 쪽, 다른 논문 첫 쪽" });
    expect(paperLaterPanel(v)!.groups.map((g) => [g.name, g.persons[0].facts[0].text])).toEqual([
      ["OpenAI", "2017년 1월 v9 첫 쪽 · University of Amsterdam과 함께"],
      ["Google Brain(2023년 4월부터 Google DeepMind)", "2020년 11월 Score-Based Generative… 첫 쪽"],
    ]);
  });
  it("같은 계열이면 소식이 아니다(Google Research 논문의 저자가 Google DeepMind) · 다른 계열은 그대로 · 저자 검증뿐이면 verifiedOnly만", () => {
    const p = adamPaper({ linkedInstitutionIds: ["gr"], printed: reading([at("Google Research", "affiliation", "Google Research", [0, 1])], { version: "v1", versionDate: "2014-12-22" }) });
    const cells = [paperCell("kingma", "gr", "2014-12-22", ADAM, ADAM_TITLE), paperCell("ba", "gr", "2014-12-22", ADAM, ADAM_TITLE)];
    const v = group(p, cells, [check("kingma", "Google DeepMind", "2026-09-01", "user"), check("ba", "Anthropic", "2026-09-01", "user")]);
    expect(v.groups.map((g) => g.name)).toEqual(["Anthropic"]);
    const w = group(p, cells, [check("kingma", "Google DeepMind", "2026-09-01"), check("ba", "Anthropic", "2026-09-01")]);
    expect([w.groups, w.verifiedOnly.map((g) => g.name)]).toEqual([[], ["Anthropic"]]);
  });
  it("첫 쪽에 같은 이름이 적혀 있으면(원장에서 아직 못 접혀 링크가 없어도) 소식이 아니다", () => {
    const p = adamPaper({ linkedInstitutionIds: ["uoft"], printed: reading([
      at("OpenAI Inc.", "affiliation", "OpenAI Inc.", [0]), at("University of Toronto", "affiliation", "University of Toronto", [1]),
    ], { version: "v1", versionDate: "2014-12-22" }) });
    // Kingma의 Adam 첫 쪽 "OpenAI Inc."는 원장에 없어 칸이 아니다 · 그 뒤 v9의 "OpenAI"는 비교 키가 같다(법인 꼬리를 뗀다)
    expect(group(p, [paperCell("ba", "uoft", "2014-12-22", ADAM, ADAM_TITLE), v9Main()]).groups).toEqual([]);
  });
  it("원장에 없거나 못 접은 이름은 빼고 센다(중복 제거 · 정렬) — 날짜가 맞지 않는 이름은 세지 않는다", () => {
    const v = group(adamPaper(), ADAM_CELLS(), [check("ba", "Alignment Research Center", "2026-01-01"), check("cho", "Zeta Lab", "2010-01-01")], undefined, {
      unfolded: [
        { authorId: "kingma", raw: "Alignment Research Center", date: "2015-01-01", source: "now_at", paperId: ADAM },
        { authorId: "kingma", raw: "Ohm Chip", date: "2026-01-01", source: "now_at", paperId: OTHER },
      ],
    });
    expect(v.groups).toEqual([]);
    expect(v.unfolded).toEqual(["Alignment Research Center", "Ohm Chip"]);
  });
  it("따지지 않는다 — 읽기 없음 · 저자 목록 어긋남 · 논문 당시 소속 없음 · 날짜 모름 · 정체성 모호한 저자", () => {
    const book = bookOf([...ADAM_CELLS(), v9()]);
    const skip = (p: AfterwardsPaperInput) => afterwardsPairs(p, book, ctxOf()).skipped;
    expect(skip(adamPaper({ printed: null }))).toBe("no_reading");
    expect(skip(adamPaper({ printed: { v: 1, status: "failed", attempts: 1, at: "x", error: "x" } }))).toBe("no_reading");
    expect(skip(adamPaper({ printed: reading([at("University of Amsterdam", "affiliation", "x", [0])], { authorListMatches: false }) }))).toBe("author_list_mismatch");
    expect(skip(adamPaper({ printed: reading([at("OpenAI", "now_at", "†Now at OpenAI", [0])]) }))).toBe("no_paper_time");
    expect(skip(adamPaper({ publicationDate: null, printed: reading([at("University of Amsterdam", "affiliation", "x", [0])], { version: "v9", versionDate: "2017-01-30" }) }))).toBe("no_date");
    const amb = afterwardsPairs(adamPaper({ authors: [{ ...kingma, ambiguous: true }, ba] }), book, ctxOf());
    expect([amb.skipped, amb.pairs]).toEqual([null, []]);
    // 신원 표지(자리 책 — 검증기 판정 ambiguous)도 같은 자리다
    const byIdentity = afterwardsPairs(adamPaper(), bookOf([...ADAM_CELLS(), v9()], [], { identity: { kingma: { verified: false, ambiguousVerdict: true, commonName: false } } }), ctxOf());
    expect(byIdentity.pairs).toEqual([]);
  });
});

describe("묶음 순서 · 함께 적힘", () => {
  it("근거는 이 논문 자신 → 출처 순(뒤 판 첫 쪽 → 다른 논문 첫 쪽 → 각주 → 사람 확인 → 저자 검증) → 서재 편수 — 사람 안의 사실도 같은 순서", () => {
    const v = group(adamPaper(), [
      ...ADAM_CELLS(), v9({ observationId: "mine" }),
      foot("ba", "g", "2016-05-01", OTHER, OTHER_TITLE, "v2", "‡Now at Google.", "other"),
    ], [
      check("kingma", "OpenAI", "2026-09-01", "author_verify", "later-verify"),
      check("ba", "Anthropic", "2026-10-01", "user", "human"),
      check("cho", "Anthropic", "2026-09-01", "author_verify", "verify"),
    ], new Map([["ant", 30], ["g", 50]]));
    expect(v.groups.map((g) => g.name)).toEqual(["OpenAI", "Google", "Anthropic"]); // 이 논문 근거 > 다른 논문 각주 > 사람 확인
    expect(v.groups[0].persons[0].facts.map((f) => f.observationId)).toEqual(["mine", "later-verify"]); // 저자 검증 근거는 덧사실로 남는다
    // Anthropic — 사람 확인이 있는 Ba만 줄에 선다 · Cho의 Anthropic은 저자 검증뿐이라 verifiedOnly
    expect(v.groups[2].persons.map((p) => p.name)).toEqual(["Jimmy Ba"]);
    expect(v.verifiedOnly.map((g) => [g.name, g.persons.map((p) => p.name)])).toEqual([["Anthropic", ["Kyunghyun Cho"]]]);
  });
  it("저자 검증뿐인 사실(사용자 11-16) — 줄·머리 꼬리에 서지 않고 펼친 칸에만 \"저자 확인만 · 줄에 세지 않음\"(같은 계열은 한 묶음 · 줄에 없는 계열은 뒤) · 그것뿐이면 줄도 칸도 없다", () => {
    const onlyVerify = group(adamPaper(), ADAM_CELLS(), [check("kingma", "OpenAI", "2026-09-20"), check("ba", "Anthropic", "2026-09-20")]);
    expect(onlyVerify.groups).toEqual([]);
    expect(onlyVerify.verifiedOnly.map((g) => g.name)).toEqual(["Anthropic", "OpenAI"]);
    expect([paperLaterLine(onlyVerify), paperLaterHead(onlyVerify), paperLaterPanel(onlyVerify)]).toEqual([null, null, null]);

    const v = group(adamPaper(), [...ADAM_CELLS(), v9()], [check("ba", "OpenAI", "2026-09-20"), check("cho", "Anthropic", "2026-09-20")]);
    expect(paperLaterLine(v)).toEqual({ lead: "OpenAI", rest: "2017년 1월 Kingma, University of Amsterdam과 OpenAI 함께 · v9 첫 쪽" });
    expect(paperLaterHead(v)).toBe("Kingma, 2017년 1월 v9에 University of Amsterdam과 OpenAI 함께");
    const panel = paperLaterPanel(v)!;
    expect(panel.groups.map((g) => [g.name, g.persons.map((p) => [p.name, p.facts.map((f) => f.text)])])).toEqual([
      ["OpenAI", [
        ["Diederik P. Kingma", ["2017년 1월 v9 첫 쪽 · University of Amsterdam과 함께"]],
        ["Jimmy Ba", ["2026년 9월 저자 확인만 · 줄에 세지 않음"]], // 같은 계열 묶음 뒤
      ]],
      ["Anthropic", [["Kyunghyun Cho", ["2026년 9월 저자 확인만 · 줄에 세지 않음"]]]], // 줄에 없는 계열은 묶음들 뒤에 따로
    ]);
    expect(new Set(panel.groups.map((g) => g.slug)).size).toBe(panel.groups.length); // 화면 열쇠(slug)가 겹치지 않는다
  });
  it("함께 적힘은 같은 쪽 기관으로만 — 한 사실(주 소속이 바뀐 판)은 함께 없음 · 그 사실의 기관과 같은 계열 이름은 함께라 하지 않는다", () => {
    const single = group(adamPaper(), [...ADAM_CELLS(), v9Main()]).groups[0].persons[0].facts[0];
    expect([single.alongside, single.position]).toEqual([[], "run"]); // 주 소속이 OpenAI로 바뀐 판 — 옮김의 도착(자리)
    const many = group(adamPaper(), [...ADAM_CELLS(), v9({ pageMates: [mate("oai"), mate("gdm"), mate("gr")] })]);
    const byName = new Map(many.groups.flatMap((g) => g.persons[0].facts.map((f) => [f.institutionName, f.alongside] as const)));
    expect(byName.get("OpenAI")).toEqual(["University of Amsterdam", "Google DeepMind", "Google Research"]);
    expect(byName.get("Google DeepMind")).toEqual(["University of Amsterdam", "OpenAI"]); // Google Research는 같은 계열 — 함께라 하지 않는다
  });
});

describe("기관 쪽 — 같은 뒤 자리를 대상 기관(계열 범위)으로(positions.ts 기관 도우미)", () => {
  const OAI_PAPER = "oai-paper";
  const papersAll = (): AfterwardsPaperInput[] => [
    adamPaper(),
    {
      id: OTHER, title: OTHER_TITLE, publicationDate: "2013-12-20",
      printed: reading([at("University of Amsterdam", "affiliation", "UvA", [0])], { version: "v1", versionDate: "2013-12-20" }),
      linkedInstitutionIds: ["uva"], authors: [kingma],
    },
    {
      ...adamPaper(), id: OAI_PAPER, title: "Own OpenAI paper", linkedInstitutionIds: ["oai"], publicationDate: "2018-01-01",
      printed: reading([at("OpenAI", "affiliation", "OpenAI", [0])], { version: "v1", versionDate: "2018-01-01" }),
    },
  ];
  const cells = (): DatedCell[] => [
    ...ADAM_CELLS(), v9(),
    paperCell("kingma", "uva", "2013-12-20", OTHER, OTHER_TITLE),
    paperCell("kingma", "oai", "2018-01-01", OAI_PAPER, "Own OpenAI paper"),
  ];
  const checks = () => [check("ba", "Google DeepMind", "2026-09-01", "user"), check("cho", "Anthropic", "2026-09-01")];
  const before = (target: string[], familyWide = false) => {
    const book = bookOf(cells(), checks());
    const list = papersAll().map((p) => paperPositionsOf(paperFrameOf(p, PCTX.topOf), p.authors, book, PCTX));
    return institutionAfterwardsOf(institutionBeforeOf(new Set(target), list, familyWide, target[0]), NAME[target[0]], ctxOf());
  };
  it("대상 기관에 뒤 자리를 가진 논문만 — 한 논문 한 행 · 논문 날짜 내림 · 그 기관에 링크된 논문은 없다", () => {
    const rows = before(["oai"]).rows;
    expect(rows.map((r) => [r.paperId, r.paperDate.date, r.persons.map((p) => p.author.name)])).toEqual([
      [ADAM, "2014-12-22", ["Diederik P. Kingma"]],
      [OTHER, "2013-12-20", ["Diederik P. Kingma"]], // 다른 논문의 v9 함께 적힘도 그 저자의 사실 — 근거 낱말이 출처를 밝힌다
    ]);
    const other = rows[1].persons[0].facts[0];
    expect([other.ofThisPaper, factRowRest(other)]).toEqual([false, "2017년 1월 Adam v9에 University of Amsterdam과 OpenAI 함께"]);
    expect(factRowRest(rows[0].persons[0].facts[0])).toBe("2017년 1월 v9에 University of Amsterdam과 OpenAI 함께");
    // 같은 사람의 OpenAI 자리(2018 첫 쪽)도 근거로 든다 — 첫 사실은 이 논문 자신의 근거
    expect(rows[0].persons[0].facts.map((f) => [f.source, f.date])).toEqual([["paper_version", "2017-01-30"], ["first_page", "2018-01-01"]]);
  });
  it("저자 검증뿐인 사실은 기관 페이지 행·들어온 사람이 아니다(사용자 11-16) — 사람마다 한 줄(verifiedOnly)로 따로 · 한 확인이 여러 행을 세우지 않는다", () => {
    const v = before(["ant"]);
    expect([v.rows, v.arrivals]).toEqual([[], []]);
    expect(v.verifiedOnly.map((x) => [x.author.name, x.fact.source, x.fact.date, x.papers.map((p) => p.paperId)])).toEqual([
      ["Kyunghyun Cho", "author_verify", "2026-09-01", [OAI_PAPER, ADAM]],
    ]);
  });
  it("계열 범위 — 구성원 어디로든 접히면(Google 페이지의 Google DeepMind) · 들어온 사람 단위(첫 기록 · 그 기록으로 이어진 논문)", () => {
    const fam = before(["g", "gr", "gdm"], true);
    // Ba의 2026 Google DeepMind 사람 확인 — OpenAI 논문(2018)과 Adam(2014) 둘 다 Google 계열에 링크되지 않았다 · 날짜 내림
    expect(fam.rows.map((r) => r.paperId)).toEqual([OAI_PAPER, ADAM]);
    expect(before(["gr"]).rows).toEqual([]); // 직접 범위(산하 하나)엔 없다
    const arrivals = before(["oai"]).arrivals;
    expect(arrivals.map((a) => [a.author.name, a.first.date, a.facts, a.papers.map((p) => p.paperId)])).toEqual([["Diederik P. Kingma", "2017-01-30", 2, [ADAM, OTHER]]]);
  });
});

describe("말 — 날짜·근거·누구(상대 시간 낱말만으로 쓰지 않는다 · 이름 옆 기호 없음)", () => {
  it("날짜 꼴 · 짧은 제목 · 성", () => {
    expect(ymText("2017-01-30")).toBe("2017년 1월");
    expect(ymText("2017")).toBe("2017년");
    expect(spanText(["2017-01-30", "2017-01-02"])).toBe("2017년 1월");
    expect(spanText(["2017-01-30", "2017-11-02"])).toBe("2017년");
    expect(spanText(["2019-03-01", "2017-01-30"])).toBe("2017~2019년");
    expect(shortTitle("Adam: A Method for Stochastic Optimization")).toBe("Adam");
    expect(shortTitle("Measuring AI Ability to Complete Long Software Tasks")).toBe("Measuring AI Ability to…");
    expect(shortTitle(null)).toBe("제목 없는 논문");
    expect(shortPersonName("Diederik P. Kingma")).toBe("Kingma");
    expect(shortPersonName("Martin Luther King Jr.")).toBe("King");
    expect(shortPersonName("Xu")).toBe("Xu");
  });
  it("조사 — 끝소리로 과/와 · 으로/로(한글 받침 · 약어 글자 이름 · 영문 끝 철자)", () => {
    const table: [string, string, string][] = [
      ["University of Amsterdam", "과", "으로"], ["University of Toronto", "와", "로"], ["OpenAI", "와", "로"], ["Google", "과", "로"],
      ["Anthropic", "과", "으로"], ["Google DeepMind", "와", "로"], ["Microsoft", "와", "로"], ["MIT", "와", "로"], ["IBM", "과", "으로"],
      ["NVIDIA", "와", "로"], ["Meta AI (FAIR)", "와", "로"], ["Ai2", "와", "로"], ["Cornell University", "와", "로"], ["Princeton", "과", "으로"],
      ["Google 계열", "과", "로"], ["서울대학교", "와", "로"], ["카이스트 연구실", "과", "로"], ["Facebook", "과", "으로"], ["AI Lab", "과", "으로"],
    ];
    expect(table.map(([w]) => [w, gwa(w), euro(w)])).toEqual(table);
    expect(finalSoundOf("")).toBe("vowel");
  });
  it("논문 줄(기관 먼저) — 한 사실 · 함께 적힘 · 다른 논문 근거 · 여럿(근거 하나면 그 근거, 섞이면 종류마다)", () => {
    expect(paperLaterLine(group(adamPaper(), [...ADAM_CELLS(), v9Main()]))).toEqual({ lead: "OpenAI", rest: "2017년 1월 Kingma 소속 · v9 첫 쪽" });
    expect(paperLaterLine(group(adamPaper(), [...ADAM_CELLS(), v9()]))).toEqual({ lead: "OpenAI", rest: "2017년 1월 Kingma, University of Amsterdam과 OpenAI 함께 · v9 첫 쪽" });
    const other = foot("kingma", "ant", "2016-05-01", OTHER, OTHER_TITLE, "v2", "†Now at Anthropic.", "f");
    expect(paperLaterLine(group(adamPaper(), [...ADAM_CELLS(), other]))).toEqual({ lead: "Anthropic", rest: "2016년 5월 Kingma 소속 · Auto-Encoding Variational Bayes v2 각주" });
    // 확인 줄은 사람 확인(user)으로 — 저자 검증(author_verify)뿐인 사실은 줄에 서지 않는다(아래 줄 · 위 "저자 검증뿐인 사실")
    expect(paperLaterLine(group(adamPaper(), ADAM_CELLS(), [check("kingma", "OpenAI", "2026-09-10", "user"), check("ba", "Anthropic", "2026-09-20", "user")])))
      .toEqual({ lead: "OpenAI 외 1곳", rest: "2026년 9월 저자 2명 소속 · 사람 확인" });
    expect(paperLaterLine(group(adamPaper(), [...ADAM_CELLS(), v9()], [check("ba", "Anthropic", "2019-02-01", "user")])))
      .toEqual({ lead: "OpenAI 외 1곳", rest: "2017~2019년 저자 2명 소속 · v9 첫 쪽, 사람 확인" });
    expect(paperLaterLine(group(adamPaper(), ADAM_CELLS(), [check("kingma", "OpenAI", "2026-09-10"), check("ba", "Anthropic", "2026-09-20")]))).toBeNull();
    expect(paperLaterLine(group(adamPaper(), [...ADAM_CELLS(), v9()], [check("ba", "Anthropic", "2019-02-01")])))
      .toEqual({ lead: "OpenAI", rest: "2017년 1월 Kingma, University of Amsterdam과 OpenAI 함께 · v9 첫 쪽" });
    expect(paperLaterLine(group(adamPaper(), ADAM_CELLS()))).toBeNull();
  });
  it("머리 꼬리(사람 먼저) · 기관 행 꼬리 — 사용자 예시 `Kingma, 2017년 1월 v9에 OpenAI`", () => {
    expect(paperLaterHead(group(adamPaper(), [...ADAM_CELLS(), v9Main()]))).toBe("Kingma, 2017년 1월 v9에 OpenAI");
    expect(paperLaterHead(group(adamPaper(), [...ADAM_CELLS(), v9()]))).toBe("Kingma, 2017년 1월 v9에 University of Amsterdam과 OpenAI 함께");
    // 근거·서재 편수·날짜가 같으면 이름 순(Anthropic < OpenAI — 결정론)
    expect(paperLaterHead(group(adamPaper(), ADAM_CELLS(), [check("kingma", "OpenAI", "2026-09-10", "user"), check("ba", "Anthropic", "2026-09-10", "user")])))
      .toBe("저자 2명, 2026년 9월 사람 확인 기준 Anthropic 외 1곳");
    expect(paperLaterHead(group(adamPaper(), [...ADAM_CELLS(), v9()], [check("ba", "Anthropic", "2026-09-10", "user")])))
      .toBe("저자 2명, 2017~2026년 OpenAI 외 1곳 · v9 첫 쪽, 사람 확인");
    expect(paperLaterHead(group(adamPaper(), ADAM_CELLS(), [check("kingma", "OpenAI", "2026-09-10"), check("ba", "Anthropic", "2026-09-10")]))).toBeNull(); // 저자 검증뿐
    expect(paperLaterHead(group(adamPaper(), [...ADAM_CELLS(), v9()], [check("ba", "Anthropic", "2026-09-10")]))).toBe("Kingma, 2017년 1월 v9에 University of Amsterdam과 OpenAI 함께");
    expect(basisSummary([])).toBe("");
  });
  it("펼친 칸 — 머리는 논문 날짜와 판 · 사람마다 사실 줄·인쇄 원문·arXiv 판 링크 · 다른 논문이면 그 논문 링크 · 못 접은 이름 수", () => {
    const panel = paperLaterPanel(group(adamPaper(), [
      ...ADAM_CELLS(), v9(), foot("ba", "ant", "2016-05-01", OTHER, OTHER_TITLE, "v2", "†Now at Anthropic.", "y"),
    ], [check("ba", "Ohm Chip", "2026-01-01")]))!;
    expect(panel.head).toBe("첫 쪽엔 없는 기관 · 2014년 12월 v1 이후의 저자 기록");
    expect(panel.groups.map((g) => [g.name, g.slug, g.persons.map((p) => [p.name, p.facts])])).toEqual([
      ["OpenAI", "openai", [["Diederik P. Kingma", [{
        text: "2017년 1월 v9 첫 쪽 · University of Amsterdam과 함께", quote: "University of Amsterdam, OpenAI",
        links: [{ href: "https://arxiv.org/abs/1412.6980v9", label: "arXiv v9 ↗", external: true }],
      }]]]],
      ["Anthropic", "anthropic", [["Jimmy Ba", [{
        text: "2016년 5월 Auto-Encoding Variational Bayes v2 각주", quote: "†Now at Anthropic.",
        links: [{ href: `/papers/${OTHER}`, label: "Auto-Encoding Variational Bayes →", external: false }, { href: "https://arxiv.org/abs/1312.6114v2", label: "arXiv v2 ↗", external: true }],
      }]]]],
    ]);
    expect(panel.unfoldedNote).toBe("기관 목록에 아직 없는 이름 1개는 세지 않음 · Ohm Chip");
  });
  it("기관 페이지 머리·행 — `OpenAI로 오기 전 저자가 쓴 논문 1편 · 첫 쪽엔 OpenAI 없음` · 계열 범위는 \"계열\"", () => {
    const book = bookOf([...ADAM_CELLS(), v9Main()]);
    const pp = paperPositionsOf(paperFrameOf(adamPaper(), PCTX.topOf), adamPaper().authors, book, PCTX);
    const v = institutionAfterwardsOf(institutionBeforeOf(new Set(["oai"]), [pp], false, "oai"), "OpenAI", ctxOf());
    const view = institutionLaterView(v)!;
    expect(view.head).toBe("OpenAI로 오기 전 저자가 쓴 논문 1편 · 첫 쪽엔 OpenAI 없음");
    expect(view.title).toBe("OpenAI로 오기 전 저자가 쓴 논문 1편");
    expect(view.rows).toEqual([{ paperId: ADAM, title: ADAM_TITLE, year: "2014", date: "2014-12-22", persons: [{ slug: "diederik-p-kingma", short: "Kingma", rest: "2017년 1월 v9에 OpenAI" }], more: 0 }]);
    expect(view.arrivalsHead).toBe("OpenAI로 온 저자 1명 · 그 기록 날짜 전에 쓴 서재 논문");
    expect(view.recordLabel).toBe("OpenAI 기록");
    expect(view.arrivals).toEqual([{ slug: "diederik-p-kingma", name: "Diederik P. Kingma", record: "2017년 1월 Adam v9 첫 쪽", more: 0, papers: [{ paperId: ADAM, title: ADAM_TITLE, year: "2014" }] }]);
    const fam = institutionLaterView({ ...v, name: "Anthropic", familyWide: true })!;
    expect(fam.head).toBe("Anthropic 계열로 오기 전 저자가 쓴 논문 1편 · 첫 쪽엔 Anthropic 계열 없음");
    expect(institutionLaterView({ ...v, rows: [], arrivals: [] })).toBeNull();
  });
  it("어느 말에도 \"나중에\"·날짜 없는 \"지금\"·\"이전\" 단독이 없고 날짜가 선다 · 이름 옆에 †·*가 붙지 않는다", () => {
    const sde = paperCell("kingma", "gdm", "2020-11-26", "sde", "Score SDE", { thenId: "brain", raw: "Google Brain" });
    const v = group(adamPaper(), [...ADAM_CELLS(), v9(), sde, foot("ba", "ant", "2014-12-22", ADAM, ADAM_TITLE, "v1", "*Now at Anthropic.", "f")]);
    const texts = [paperLaterLine(v)!.lead, paperLaterLine(v)!.rest, paperLaterHead(v)!, ...paperLaterPanel(v)!.groups.flatMap((g) => [g.name, ...g.persons.flatMap((p) => p.facts.map((f) => f.text))])];
    for (const t of texts) {
      expect(t).not.toMatch(/나중|지금|이전/);
      expect(t).not.toMatch(/(Kingma|Ba|Jimmy Ba|Diederik P\. Kingma)\s*[†*‡¹²³]/);
    }
    expect(texts.filter((t) => /\d{4}년/.test(t)).length).toBeGreaterThan(0);
    expect(paperLaterLine(v)!.rest).toMatch(/\d{4}/);
  });
});

describe("로더(PGlite) — 칸은 positions.ts 로더 · 관찰은 relations.ts 읽기 함수로만 · 접기는 별칭 원장 · 계열은 family.ts", () => {
  it("논문 한 편(Adam) · 다른 논문(VAE)에 같은 저자 사실이 서고 · 기관 페이지(OpenAI)엔 둘 다 · Google 계열엔 없다", async () => {
    const db = await createTestDb();
    const uva = await seedInstitution(db, "university-of-amsterdam", { name: "University of Amsterdam" });
    const uoft = await seedInstitution(db, "university-of-toronto", { name: "University of Toronto" });
    const oai = await seedInstitution(db, "openai", { name: "OpenAI" });
    const google = await seedInstitution(db, "google", { name: "Google" });
    await seedInstitution(db, "google-deepmind", { name: "Google DeepMind", parentId: google });
    await seedAlias(db, "University of Amsterdam", uva);
    await seedAlias(db, "University of Toronto", uoft);
    await seedAlias(db, "OpenAI", oai);
    await seedAlias(db, "Alignment Research Center", null, { source: "pending" });
    const adam = await seedPaper(db, { title: ADAM_TITLE, date: "2014-12-22" });
    const vae = await seedPaper(db, { title: OTHER_TITLE, date: "2013-12-20" });
    await db.update(papers).set({ arxivId: "1412.6980", printedAffiliations: reading([
      at("University of Amsterdam", "affiliation", "University of Amsterdam", [0]), at("University of Toronto", "affiliation", "University of Toronto", [1]),
    ], { version: "v1", versionDate: "2014-12-22" }) }).where(eq(papers.id, adam));
    await db.update(papers).set({ arxivId: "1312.6114", printedAffiliations: reading([
      at("University of Amsterdam", "affiliation", "Universiteit van Amsterdam", [0]),
    ], { version: "v1", versionDate: "2013-12-20" }) }).where(eq(papers.id, vae));
    const k = await seedAuthorRow(db, "diederik-p-kingma", { name: "Diederik P. Kingma" });
    const b = await seedAuthorRow(db, "jimmy-ba", { name: "Jimmy Ba" });
    await linkAuthor(db, adam, k, 0, "University of Amsterdam");
    await linkAuthor(db, adam, b, 1, "University of Toronto");
    await linkAuthor(db, vae, k, 0, "University of Amsterdam");
    await rebuildPaperInstitutions(db);
    await addAuthorObservations(db, [
      { authorId: k, raw: "OpenAI", validFrom: "2017-01-30", source: "paper_version", paperId: adam, paperVersion: "v9",
        evidence: { kind: "affiliation", unit: null, printed: "University of Amsterdam, OpenAI", samePage: ["University of Amsterdam", "OpenAI"] } },
      { authorId: k, raw: "Alignment Research Center", validFrom: "2018-03-01", source: "now_at", paperId: vae, paperVersion: "v3", evidence: { printed: "Now at ARC" } },
      { authorId: b, raw: "OpenAI", validFrom: "2026-09-20", source: "author_verify", evidence: { reason: "정체성 사유만" } }, // 저자 검증뿐 — 줄·기관 행 아님
    ]);
    const a = await loadPaperAfterwards(db, adam);
    expect(paperLaterLine(a)).toEqual({ lead: "OpenAI", rest: "2017년 1월 Kingma, University of Amsterdam과 OpenAI 함께 · v9 첫 쪽" });
    expect(a.verifiedOnly.map((g) => [g.name, g.persons.map((p) => p.name)])).toEqual([["OpenAI", ["Jimmy Ba"]]]);
    expect(paperLaterPanel(a)!.groups.map((g) => g.persons.map((p) => p.name))).toEqual([["Diederik P. Kingma", "Jimmy Ba"]]);
    expect(a.unfolded).toEqual(["Alignment Research Center"]);
    expect(paperLaterPanel(a)!.groups[0].persons[0].facts[0].links[0].href).toBe("https://arxiv.org/abs/1412.6980v9");
    expect(paperLaterLine(await loadPaperAfterwards(db, vae))).toEqual({ lead: "OpenAI", rest: "2017년 1월 Kingma, University of Amsterdam과 OpenAI 함께 · Adam v9 첫 쪽" });
    const view = institutionLaterView(await loadInstitutionAfterwards(db, oai, "family"))!;
    expect(view.head).toBe("OpenAI로 오기 전 저자가 쓴 논문 2편 · 첫 쪽엔 OpenAI 없음");
    expect(view.rows.map((r) => [r.year, r.persons.map((p) => `${p.short}, ${p.rest}`)])).toEqual([
      ["2014", ["Kingma, 2017년 1월 v9에 University of Amsterdam과 OpenAI 함께"]],
      ["2013", ["Kingma, 2017년 1월 Adam v9에 University of Amsterdam과 OpenAI 함께"]],
    ]);
    // Ba의 OpenAI는 저자 검증뿐 — 행이 아니라 사람마다 한 줄(그 전 서재 논문 Adam)
    expect((await loadInstitutionAfterwards(db, oai, "family")).verifiedOnly.map((x) => [x.author.name, x.papers.map((p) => p.paperId)])).toEqual([["Jimmy Ba", [adam]]]);
    expect((await loadInstitutionAfterwards(db, google, "family")).rows).toEqual([]);
    // 정체성이 모호해지면 그 저자의 사실은 붙지 않는다(남의 사실 — §16.2)
    await db.update(authors).set({ identityVerdict: "ambiguous" }).where(eq(authors.id, k));
    expect((await loadPaperAfterwards(db, adam)).groups).toEqual([]);
    expect((await loadPaperAfterwards(db, "00000000-0000-4000-8000-000000000000")).skipped).toBe("no_reading");
  });
});

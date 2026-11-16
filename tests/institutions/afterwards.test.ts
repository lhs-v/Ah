/**
 * 저자의 뒤 기록(afterwards.ts — 기관 스펙 §16 "이후 소속") — 한 규칙의 다섯 칸과 말.
 *   ① 논문 날짜 = v1 첫 쪽 읽기면 그 판 날짜, 아니면 발행일 ② 관찰 날짜가 그 뒤(그 논문에서 읽은 뒤 판·각주는 같은 날도) ③ 계열이 그 논문의
 *   링크 계열과 같으면 소식이 아니다 · 첫 쪽에 같은 이름이 적혀 있어도 ④ 원장에 없는 표기는 빼고 센다 ⑤ 읽기 없음·저자 목록 어긋남·논문
 *   당시 소속 없음·날짜 모름·정체성 모호는 따지지 않는다. 역방향(기관 페이지)은 같은 짝을 대상 기관(계열 범위)으로 고른다.
 * 말: 상대 시간 낱말만으로 쓰지 않는다(날짜·근거·누구) · 이름 옆 기호 없음 · 함께 적힘은 근거 samePage로만(없으면 한 사실).
 * 예시는 Adam(arXiv 1412.6980) — v1(2014-12-22) Kingma = University of Amsterdam · v9(2017-01-30) "University of Amsterdam, OpenAI".
 */
import { describe, it, expect } from "vitest";
import type { PrintedAffiliations, PrintedInstitution, PrintedKind } from "@/db/schema";
import type { AuthorObservation } from "@/institutions/relations";
import { addAuthorObservations } from "@/institutions/relations";
import type { InstitutionRow } from "@/institutions/rebuild";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import {
  afterwardsPairs, basisSummary, euro, factRowRest, finalSoundOf, groupPaperAfterwards, gwa, institutionAfterwardsRows, institutionArrivals,
  institutionLaterView, isAfterPaper, loadInstitutionAfterwards, loadPaperAfterwards, paperDateOf, paperLaterHead, paperLaterLine,
  paperLaterPanel, shortPersonName, shortTitle, spanText, ymText,
  type AfterwardsContext, type AfterwardsPaperInput, type InstitutionAfterwards,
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

// ── 순수 픽스처: 기관 · 원장 · 저자 ────────────────────────────────────────────────────────
const inst = (id: string, slug: string, name: string, parentId: string | null = null): InstitutionRow => ({ id, slug, name, parentId, mergedIntoId: null });
const INSTS = new Map<string, InstitutionRow>([
  ["uva", inst("uva", "university-of-amsterdam", "University of Amsterdam")],
  ["uoft", inst("uoft", "university-of-toronto", "University of Toronto")],
  ["oai", inst("oai", "openai", "OpenAI")],
  ["g", inst("g", "google", "Google")],
  ["gr", inst("gr", "google-research", "Google Research", "g")],
  ["gdm", inst("gdm", "google-deepmind", "Google DeepMind", "g")],
  ["ant", inst("ant", "anthropic", "Anthropic")],
]);
const ALIASES = new Map<string, string>([
  ["University of Amsterdam", "uva"], ["University of Toronto", "uoft"], ["OpenAI", "oai"], ["Google", "g"],
  ["Google Research", "gr"], ["Google DeepMind", "gdm"], ["Anthropic", "ant"],
]);
const ADAM = "adam";
const OTHER = "vae";
const ctxOf = (over: Partial<AfterwardsContext> = {}): AfterwardsContext => ({
  insts: INSTS, aliasMap: ALIASES,
  sourcePapers: new Map([
    [ADAM, { id: ADAM, title: "Adam: A Method for Stochastic Optimization", arxivId: "1412.6980" }],
    [OTHER, { id: OTHER, title: "Auto-Encoding Variational Bayes", arxivId: "1312.6114" }],
  ]),
  namesOn: (paperId, authorId) => (paperId === ADAM && authorId === "kingma" ? ["University of Amsterdam"] : undefined),
  ...over,
});
const kingma = { id: "kingma", slug: "diederik-p-kingma", name: "Diederik P. Kingma", position: 0, ambiguous: false };
const ba = { id: "ba", slug: "jimmy-ba", name: "Jimmy Ba", position: 1, ambiguous: false };

/** Adam — v1 첫 쪽 읽기(판 날짜 2014-12-22) · 링크 = 두 대학. */
const adamPaper = (over: Partial<AfterwardsPaperInput> = {}): AfterwardsPaperInput => ({
  id: ADAM, title: "Adam: A Method for Stochastic Optimization", publicationDate: "2014-12-22",
  printed: reading([
    at("University of Amsterdam", "affiliation", "University of Amsterdam", [0]),
    at("University of Toronto", "affiliation", "University of Toronto", [1]),
  ], { version: "v1", versionDate: "2014-12-22" }),
  linkedInstitutionIds: ["uva", "uoft"], authors: [kingma, ba], ...over,
});

let seq = 0;
const obs = (over: Partial<AuthorObservation>): AuthorObservation => ({
  id: `o${++seq}`, authorId: "kingma", raw: "OpenAI", validFrom: "2017-01-30", validTo: null, source: "paper_version",
  paperId: ADAM, paperVersion: "v9", evidence: { kind: "affiliation", unit: null, printed: "University of Amsterdam, OpenAI" },
  supersededBy: null, createdAt: new Date(0), ...over,
});
/** v9 관찰 + 근거 samePage(그 쪽에 Kingma로 적힌 이름 전부 — relations.ts SAME_PAGE_KEY). */
const v9 = (over: Partial<AuthorObservation> = {}) => obs({
  evidence: { kind: "affiliation", unit: null, printed: "University of Amsterdam, OpenAI", samePage: ["University of Amsterdam", "OpenAI"] }, ...over,
});

const group = (paper: AfterwardsPaperInput, list: AuthorObservation[], ctx = ctxOf(), libraryPapers?: Map<string, number>) =>
  groupPaperAfterwards(paper.id, afterwardsPairs(paper, list, ctx), { insts: ctx.insts, libraryPapers });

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
    expect(isAfterPaper("2014-06-01", y, false)).toBe(false); // 2014년 논문의 2014-06 관찰은 "뒤"라 말할 수 없다
    expect(isAfterPaper("2015-01-01", y, false)).toBe(true);
    expect(isAfterPaper("2014-06-01", y, true)).toBe(true);
  });
  it("관찰 날짜가 논문 날짜 이전·같은 날(다른 출처)·없음이면 짝이 아니다 · 그 논문 v1 각주는 같은 날이어도 짝", () => {
    const p = adamPaper();
    const got = afterwardsPairs(p, [
      v9({ validFrom: "2014-12-01" }), // 앞
      obs({ id: "same", source: "author_verify", paperId: null, paperVersion: null, validFrom: "2014-12-22", raw: "Anthropic", evidence: null }), // 같은 날 · 논문 밖
      obs({ id: "undated", source: "author_verify", paperId: null, paperVersion: null, validFrom: null, raw: "Anthropic", evidence: null }),
      obs({ id: "foot", source: "now_at", paperVersion: "v1", validFrom: "2014-12-22", raw: "Anthropic", evidence: { kind: "now_at", printed: "†Now at Anthropic." } }),
    ], ctxOf());
    expect(got.pairs.map((x) => x.fact.observationId)).toEqual(["foot"]);
  });
});

describe("③ 계열 · ④ 원장 · ⑤ 따지지 않는 논문", () => {
  it("Adam: v9의 OpenAI가 Kingma 한 사람의 OpenAI 묶음이 된다 — 근거·판·출처 논문을 싣는다", () => {
    const v = group(adamPaper(), [v9()]);
    expect(v.skipped).toBeNull();
    expect(v.paperDate).toEqual({ date: "2014-12-22", basis: "v1" });
    expect(v.groups.map((g) => [g.name, g.slug, g.persons.map((p) => p.name)])).toEqual([["OpenAI", "openai", ["Diederik P. Kingma"]]]);
    const f = v.groups[0].persons[0].facts[0];
    expect(f).toMatchObject({
      institutionId: "oai", topId: "oai", date: "2017-01-30", source: "paper_version", version: "v9", ofThisPaper: true,
      printed: "University of Amsterdam, OpenAI", alongside: ["University of Amsterdam"], sourcePaper: { id: ADAM, arxivId: "1412.6980" },
    });
  });
  it("같은 계열이면 소식이 아니다(Google Research 논문의 저자가 Google DeepMind) · 다른 계열은 그대로", () => {
    const p = adamPaper({ linkedInstitutionIds: ["gr"], printed: reading([at("Google Research", "affiliation", "Google Research", [0, 1])], { version: "v1", versionDate: "2014-12-22" }) });
    const v = group(p, [
      obs({ raw: "Google DeepMind", source: "user", paperId: null, paperVersion: null, validFrom: "2026-09-01", evidence: null }),
      obs({ authorId: "ba", raw: "Anthropic", source: "user", paperId: null, paperVersion: null, validFrom: "2026-09-01", evidence: null }),
    ]);
    expect(v.groups.map((g) => g.name)).toEqual(["Anthropic"]);
    // 저자 검증뿐이면 같은 판단을 거쳐 verifiedOnly로만 선다(같은 계열은 거기에도 없다)
    const w = group(p, [
      obs({ raw: "Google DeepMind", source: "author_verify", paperId: null, paperVersion: null, validFrom: "2026-09-01", evidence: null }),
      obs({ authorId: "ba", raw: "Anthropic", source: "author_verify", paperId: null, paperVersion: null, validFrom: "2026-09-01", evidence: null }),
    ]);
    expect([w.groups, w.verifiedOnly.map((g) => g.name)]).toEqual([[], ["Anthropic"]]);
  });
  it("첫 쪽에 같은 이름이 적혀 있으면(원장에서 아직 못 접혀 링크가 없어도) 소식이 아니다", () => {
    const p = adamPaper({ linkedInstitutionIds: ["uoft"], printed: reading([
      at("OpenAI Inc.", "affiliation", "OpenAI Inc.", [0]), at("University of Toronto", "affiliation", "University of Toronto", [1]),
    ], { version: "v1", versionDate: "2014-12-22" }) });
    expect(group(p, [v9()]).groups).toEqual([]); // "OpenAI Inc." ≡ "OpenAI"(비교 키 — 법인 꼬리를 뗀다)
  });
  it("원장에 없거나 못 접은 표기는 빼고 센다(중복 제거 · 정렬) — 날짜가 맞지 않는 표기는 세지 않는다", () => {
    const p = adamPaper();
    const v = group(p, [
      obs({ id: "a", raw: "Alignment Research Center", source: "now_at", paperVersion: "v1", validFrom: "2015-01-01", evidence: null }),
      obs({ id: "b", authorId: "ba", raw: "Alignment Research Center", source: "author_verify", paperId: null, paperVersion: null, validFrom: "2026-01-01", evidence: null }),
      obs({ id: "c", raw: "Ohm Chip", source: "author_verify", paperId: null, paperVersion: null, validFrom: "2026-01-01", evidence: null }),
      obs({ id: "d", raw: "Zeta Lab", source: "author_verify", paperId: null, paperVersion: null, validFrom: "2010-01-01", evidence: null }),
    ]);
    expect(v.groups).toEqual([]);
    expect(v.unfolded).toEqual(["Alignment Research Center", "Ohm Chip"]);
  });
  it("따지지 않는다 — 읽기 없음 · 저자 목록 어긋남 · 논문 당시 소속 없음 · 날짜 모름 · 정체성 모호한 저자", () => {
    const skip = (p: AfterwardsPaperInput) => afterwardsPairs(p, [v9()], ctxOf()).skipped;
    expect(skip(adamPaper({ printed: null }))).toBe("no_reading");
    expect(skip(adamPaper({ printed: { v: 1, status: "failed", attempts: 1, at: "x", error: "x" } }))).toBe("no_reading");
    expect(skip(adamPaper({ printed: reading([at("University of Amsterdam", "affiliation", "x", [0])], { authorListMatches: false }) }))).toBe("author_list_mismatch");
    expect(skip(adamPaper({ printed: reading([at("OpenAI", "now_at", "†Now at OpenAI", [0])]) }))).toBe("no_paper_time");
    expect(skip(adamPaper({ publicationDate: null, printed: reading([at("University of Amsterdam", "affiliation", "x", [0])], { version: "v9", versionDate: "2017-01-30" }) }))).toBe("no_date");
    const amb = afterwardsPairs(adamPaper({ authors: [{ ...kingma, ambiguous: true }, ba] }), [v9()], ctxOf());
    expect([amb.skipped, amb.pairs]).toEqual([null, []]);
  });
});

describe("묶음 순서 · 함께 적힘", () => {
  it("근거는 이 논문 자신 → 출처 순(뒤 판 첫 쪽 → 각주 → 사람 확인 → 저자 검증) → 서재 편수 — 사람 안의 사실도 같은 순서", () => {
    const v = group(adamPaper(), [
      obs({ id: "verify", source: "author_verify", paperId: null, paperVersion: null, validFrom: "2026-09-01", raw: "Anthropic", evidence: null }),
      obs({ id: "other", authorId: "ba", source: "now_at", paperId: OTHER, paperVersion: "v2", validFrom: "2016-05-01", raw: "Google", evidence: { kind: "now_at", printed: "‡Now at Google." } }),
      v9({ id: "mine" }),
      obs({ id: "later-verify", source: "author_verify", paperId: null, paperVersion: null, validFrom: "2026-09-01", raw: "OpenAI", evidence: null }),
      obs({ id: "human", authorId: "ba", source: "user", paperId: null, paperVersion: null, validFrom: "2026-10-01", raw: "Anthropic", evidence: null }),
    ], ctxOf(), new Map([["ant", 30], ["g", 50]]));
    expect(v.groups.map((g) => g.name)).toEqual(["OpenAI", "Google", "Anthropic"]); // 이 논문 근거 > 다른 논문 각주 > 사람 확인
    expect(v.groups[0].persons[0].facts.map((f) => f.observationId)).toEqual(["mine", "later-verify"]); // 저자 검증 관찰은 덧사실로 남는다
    // Anthropic — 사람 확인이 있는 Ba만 줄에 선다 · Kingma의 Anthropic은 저자 검증뿐이라 verifiedOnly
    expect(v.groups[2].persons.map((p) => p.name)).toEqual(["Jimmy Ba"]);
    expect(v.verifiedOnly.map((g) => [g.name, g.persons.map((p) => p.name)])).toEqual([["Anthropic", ["Diederik P. Kingma"]]]);
  });
  it("저자 검증뿐인 사실(사용자 11-16) — 줄·머리 꼬리에 서지 않고 펼친 칸에만 \"저자 확인만 · 줄에 세지 않음\"(같은 계열은 한 묶음 · 줄에 없는 계열은 뒤) · 그것뿐이면 줄도 칸도 없다", () => {
    const verify = (id: string, authorId: string, raw: string) =>
      obs({ id, authorId, raw, validFrom: "2026-09-20", source: "author_verify", paperId: null, paperVersion: null, evidence: null });
    const onlyVerify = group(adamPaper(), [verify("a", "kingma", "OpenAI"), verify("b", "ba", "Anthropic")]);
    expect(onlyVerify.groups).toEqual([]);
    expect(onlyVerify.verifiedOnly.map((g) => g.name)).toEqual(["Anthropic", "OpenAI"]);
    expect([paperLaterLine(onlyVerify), paperLaterHead(onlyVerify), paperLaterPanel(onlyVerify)]).toEqual([null, null, null]);

    const v = group(adamPaper(), [v9(), verify("ba-oai", "ba", "OpenAI"), verify("ba-ant", "ba", "Anthropic")]);
    expect(paperLaterLine(v)).toEqual({ lead: "OpenAI", rest: "2017년 1월 Kingma, University of Amsterdam과 OpenAI 함께 · v9 첫 쪽" });
    expect(paperLaterHead(v)).toBe("Kingma, 2017년 1월 v9에 University of Amsterdam과 OpenAI 함께");
    const panel = paperLaterPanel(v)!;
    expect(panel.groups.map((g) => [g.name, g.persons.map((p) => [p.name, p.facts.map((f) => f.text)])])).toEqual([
      ["OpenAI", [
        ["Diederik P. Kingma", ["2017년 1월 v9 첫 쪽 · University of Amsterdam과 함께"]],
        ["Jimmy Ba", ["2026년 9월 저자 확인만 · 줄에 세지 않음"]], // 같은 계열 묶음 뒤
      ]],
      ["Anthropic", [["Jimmy Ba", ["2026년 9월 저자 확인만 · 줄에 세지 않음"]]]], // 줄에 없는 계열은 묶음들 뒤에 따로
    ]);
    expect(new Set(panel.groups.map((g) => g.slug)).size).toBe(panel.groups.length); // 화면 열쇠(slug)가 겹치지 않는다
  });
  it("함께 적힘은 samePage로만 — 칸이 없는 옛 관찰은 한 사실 · 뒤 기관과 같은 계열 이름은 함께라 하지 않는다", () => {
    const noSame = group(adamPaper(), [obs({})]).groups[0].persons[0].facts[0];
    expect(noSame.alongside).toEqual([]); // 인쇄 조각에 이름이 보여도 짐작하지 않는다
    const same = group(adamPaper(), [v9({ evidence: { kind: "affiliation", printed: "x", samePage: ["University of Amsterdam", "OpenAI", "Google"] } })]).groups[0].persons[0].facts[0];
    expect(same.alongside).toEqual(["University of Amsterdam"]); // v1 이름만(Google은 그 저자의 v1 이름이 아니다)
  });
});

describe("기관 쪽 — 같은 짝을 대상 기관(계열 범위)으로", () => {
  const items = () => {
    const ctx = ctxOf();
    const p1 = adamPaper();
    const p2: AfterwardsPaperInput = {
      id: OTHER, title: "Auto-Encoding Variational Bayes", publicationDate: "2013-12-20",
      printed: reading([at("University of Amsterdam", "affiliation", "UvA", [0])], { version: "v1", versionDate: "2013-12-20" }),
      linkedInstitutionIds: ["uva"], authors: [kingma],
    };
    const p3: AfterwardsPaperInput = { ...adamPaper(), id: "oai-paper", title: "Own OpenAI paper", linkedInstitutionIds: ["oai"], publicationDate: "2018-01-01", printed: reading([at("OpenAI", "affiliation", "OpenAI", [0])], { version: "v1", versionDate: "2018-01-01" }) };
    const o = [
      v9(),
      obs({ id: "gdm", authorId: "ba", raw: "Google DeepMind", source: "user", paperId: null, paperVersion: null, validFrom: "2026-09-01", evidence: null }),
      obs({ id: "ant", authorId: "ba", raw: "Anthropic", source: "author_verify", paperId: null, paperVersion: null, validFrom: "2026-09-01", evidence: null }),
    ];
    return [p1, p2, p3].map((paper) => ({ paper, core: afterwardsPairs(paper, o, ctx) }));
  };
  it("대상 기관으로 접히는 짝을 가진 논문만 — 한 논문 한 행 · 논문 날짜 내림 · 그 기관에 링크된 논문은 없다", () => {
    const rows = institutionAfterwardsRows(items(), new Set(["oai"]));
    expect(rows.map((r) => [r.paperId, r.paperDate.date, r.persons.map((p) => p.author.name)])).toEqual([
      [ADAM, "2014-12-22", ["Diederik P. Kingma"]],
      [OTHER, "2013-12-20", ["Diederik P. Kingma"]], // 다른 논문의 v9 관찰도 그 저자의 사실 — 근거 낱말이 출처를 밝힌다
    ]);
    const other = rows[1].persons[0].facts[0];
    // 다른 논문의 짝도 함께 적힘은 출처 쪽(Adam v9 · Adam v1 이름) 사실 그대로
    expect([other.ofThisPaper, factRowRest(other)]).toEqual([false, "2017년 1월 Adam v9에 University of Amsterdam과 OpenAI 함께"]);
    expect(factRowRest(rows[0].persons[0].facts[0])).toBe("2017년 1월 v9에 University of Amsterdam과 OpenAI 함께");
  });
  it("저자 검증뿐인 사실은 기관 페이지 행·들어온 사람이 아니다(사용자 11-16) — Ba의 Anthropic 저자 검증은 어느 논문에도 행을 세우지 않는다", () => {
    const pairs = items().flatMap((x) => x.core.pairs).filter((x) => x.fact.topId === "ant");
    expect(pairs.length).toBeGreaterThan(0); // 짝은 선다(논문 쪽 펼친 칸의 재료) — 행만 아니다
    expect(institutionAfterwardsRows(items(), new Set(["ant"]))).toEqual([]);
    expect(institutionArrivals(institutionAfterwardsRows(items(), new Set(["ant"])))).toEqual([]);
  });
  it("계열 범위 — 구성원 어디로든 접히면(Google 페이지의 Google DeepMind) · 들어온 사람 단위(첫 기록 · 그 기록으로 이어진 논문)", () => {
    const fam = institutionAfterwardsRows(items(), new Set(["g", "gr", "gdm"]));
    // Ba의 2026 Google DeepMind 사람 확인 — OpenAI 논문(2018)과 Adam(2014) 둘 다 Google 계열에 링크되지 않았다 · 날짜 내림
    expect(fam.map((r) => r.paperId)).toEqual(["oai-paper", ADAM]);
    expect(institutionAfterwardsRows(items(), new Set(["gr"]))).toEqual([]); // 직접 범위(산하 하나)엔 없다
    const arrivals = institutionArrivals(institutionAfterwardsRows(items(), new Set(["oai"])));
    expect(arrivals.map((a) => [a.author.name, a.first.date, a.facts, a.papers.map((p) => p.paperId)])).toEqual([["Diederik P. Kingma", "2017-01-30", 1, [ADAM, OTHER]]]);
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
    expect(paperLaterLine(group(adamPaper(), [obs({})]))).toEqual({ lead: "OpenAI", rest: "2017년 1월 Kingma 소속 · v9 첫 쪽" });
    expect(paperLaterLine(group(adamPaper(), [v9()]))).toEqual({ lead: "OpenAI", rest: "2017년 1월 Kingma, University of Amsterdam과 OpenAI 함께 · v9 첫 쪽" });
    const foot = obs({ source: "now_at", paperId: OTHER, paperVersion: "v2", validFrom: "2016-05-01", raw: "Anthropic", evidence: { kind: "now_at", printed: "†Now at Anthropic." } });
    expect(paperLaterLine(group(adamPaper(), [foot]))).toEqual({ lead: "Anthropic", rest: "2016년 5월 Kingma 소속 · Auto-Encoding Variational Bayes v2 각주" });
    // 확인 줄은 사람 확인(user)으로 — 저자 검증(author_verify)뿐인 사실은 줄에 서지 않는다(아래 줄 · 위 "저자 검증뿐인 사실")
    const human = (authorId: string, raw: string, validFrom: string) => obs({ id: `${authorId}-${raw}`, authorId, raw, validFrom, source: "user", paperId: null, paperVersion: null, evidence: null });
    expect(paperLaterLine(group(adamPaper(), [human("kingma", "OpenAI", "2026-09-10"), human("ba", "Anthropic", "2026-09-20")])))
      .toEqual({ lead: "OpenAI 외 1곳", rest: "2026년 9월 저자 2명 소속 · 사람 확인" });
    expect(paperLaterLine(group(adamPaper(), [v9(), human("ba", "Anthropic", "2019-02-01")])))
      .toEqual({ lead: "OpenAI 외 1곳", rest: "2017~2019년 저자 2명 소속 · v9 첫 쪽, 사람 확인" });
    const verify = (authorId: string, raw: string, validFrom: string) => obs({ id: `${authorId}-${raw}`, authorId, raw, validFrom, source: "author_verify", paperId: null, paperVersion: null, evidence: null });
    expect(paperLaterLine(group(adamPaper(), [verify("kingma", "OpenAI", "2026-09-10"), verify("ba", "Anthropic", "2026-09-20")]))).toBeNull();
    expect(paperLaterLine(group(adamPaper(), [v9(), verify("ba", "Anthropic", "2019-02-01")])))
      .toEqual({ lead: "OpenAI", rest: "2017년 1월 Kingma, University of Amsterdam과 OpenAI 함께 · v9 첫 쪽" });
    expect(paperLaterLine(group(adamPaper(), []))).toBeNull();
  });
  it("머리 꼬리(사람 먼저) · 기관 행 꼬리 — 사용자 예시 `Kingma, 2017년 1월 v9에 OpenAI`", () => {
    expect(paperLaterHead(group(adamPaper(), [obs({})]))).toBe("Kingma, 2017년 1월 v9에 OpenAI");
    expect(paperLaterHead(group(adamPaper(), [v9()]))).toBe("Kingma, 2017년 1월 v9에 University of Amsterdam과 OpenAI 함께");
    const human = (authorId: string, raw: string) => obs({ id: `${authorId}-${raw}`, authorId, raw, validFrom: "2026-09-10", source: "user", paperId: null, paperVersion: null, evidence: null });
    // 근거·서재 편수·날짜가 같으면 이름 순(Anthropic < OpenAI — 결정론)
    expect(paperLaterHead(group(adamPaper(), [human("kingma", "OpenAI"), human("ba", "Anthropic")]))).toBe("저자 2명, 2026년 9월 사람 확인 기준 Anthropic 외 1곳");
    expect(paperLaterHead(group(adamPaper(), [v9(), human("ba", "Anthropic")]))).toBe("저자 2명, 2017~2026년 OpenAI 외 1곳 · v9 첫 쪽, 사람 확인");
    const verify = (authorId: string, raw: string) => obs({ id: `${authorId}-${raw}`, authorId, raw, validFrom: "2026-09-10", source: "author_verify", paperId: null, paperVersion: null, evidence: null });
    expect(paperLaterHead(group(adamPaper(), [verify("kingma", "OpenAI"), verify("ba", "Anthropic")]))).toBeNull(); // 저자 검증뿐
    expect(paperLaterHead(group(adamPaper(), [v9(), verify("ba", "Anthropic")]))).toBe("Kingma, 2017년 1월 v9에 University of Amsterdam과 OpenAI 함께");
    expect(basisSummary([])).toBe("");
  });
  it("펼친 칸 — 머리는 논문 날짜와 판 · 사람마다 사실 줄·인쇄 원문·arXiv 판 링크 · 다른 논문이면 그 논문 링크 · 못 접은 이름 수", () => {
    const panel = paperLaterPanel(group(adamPaper(), [
      v9(),
      obs({ id: "x", authorId: "ba", raw: "Ohm Chip", source: "author_verify", paperId: null, paperVersion: null, validFrom: "2026-01-01", evidence: null }),
      obs({ id: "y", authorId: "ba", raw: "Anthropic", source: "now_at", paperId: OTHER, paperVersion: "v2", validFrom: "2016-05-01", evidence: { kind: "now_at", printed: "†Now at Anthropic." } }),
    ]))!;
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
  it("기관 페이지 머리·행 — `OpenAI로 오기 전 저자가 쓴 논문 2편 · 첫 쪽엔 OpenAI 없음` · 계열 범위는 \"계열\"", () => {
    const ctx = ctxOf();
    const rows = institutionAfterwardsRows([{ paper: adamPaper(), core: afterwardsPairs(adamPaper(), [obs({})], ctx) }], new Set(["oai"]));
    const v: InstitutionAfterwards = { institutionId: "oai", name: "OpenAI", familyWide: false, rows, arrivals: institutionArrivals(rows) };
    const view = institutionLaterView(v)!;
    expect(view.head).toBe("OpenAI로 오기 전 저자가 쓴 논문 1편 · 첫 쪽엔 OpenAI 없음");
    expect(view.title).toBe("OpenAI로 오기 전 저자가 쓴 논문 1편");
    expect(view.rows).toEqual([{ paperId: ADAM, title: "Adam: A Method for Stochastic Optimization", year: "2014", date: "2014-12-22", persons: [{ slug: "diederik-p-kingma", short: "Kingma", rest: "2017년 1월 v9에 OpenAI" }], more: 0 }]);
    expect(view.arrivalsHead).toBe("OpenAI로 온 저자 1명 · 그 기록 날짜 전에 쓴 서재 논문");
    expect(view.recordLabel).toBe("OpenAI 기록");
    expect(view.arrivals).toEqual([{ slug: "diederik-p-kingma", name: "Diederik P. Kingma", record: "2017년 1월 Adam v9 첫 쪽", more: 0, papers: [{ paperId: ADAM, title: "Adam: A Method for Stochastic Optimization", year: "2014" }] }]);
    const fam = institutionLaterView({ ...v, name: "Anthropic", familyWide: true })!;
    expect(fam.head).toBe("Anthropic 계열로 오기 전 저자가 쓴 논문 1편 · 첫 쪽엔 Anthropic 계열 없음");
    expect(institutionLaterView({ ...v, rows: [], arrivals: [] })).toBeNull();
  });
  it("어느 말에도 \"나중에\"·날짜 없는 \"지금\"·\"이전\" 단독이 없고 날짜가 선다 · 이름 옆에 †·*가 붙지 않는다", () => {
    const v = group(adamPaper(), [v9(), obs({ id: "f", authorId: "ba", source: "now_at", paperVersion: "v1", validFrom: "2014-12-22", raw: "Anthropic", evidence: { kind: "now_at", printed: "*Now at Anthropic." } })]);
    const texts = [paperLaterLine(v)!.lead, paperLaterLine(v)!.rest, paperLaterHead(v)!, ...paperLaterPanel(v)!.groups.flatMap((g) => g.persons.flatMap((p) => p.facts.map((f) => f.text)))];
    for (const t of texts) {
      expect(t).not.toMatch(/나중|지금|이전/);
      expect(t).not.toMatch(/(Kingma|Ba|Jimmy Ba|Diederik P\. Kingma)\s*[†*‡¹²³]/);
    }
    expect(texts.filter((t) => /\d{4}년/.test(t)).length).toBeGreaterThan(0);
    expect(paperLaterLine(v)!.rest).toMatch(/\d{4}/);
  });
});

describe("로더(PGlite) — 관찰은 relations.ts 읽기 함수로만 · 접기는 별칭 원장 · 계열은 family.ts", () => {
  it("논문 한 편(Adam) · 다른 논문(VAE)에 같은 저자 관찰이 서고 · 기관 페이지(OpenAI)엔 둘 다 · Google 계열엔 없다", async () => {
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
    const adam = await seedPaper(db, { title: "Adam: A Method for Stochastic Optimization", date: "2014-12-22" });
    const vae = await seedPaper(db, { title: "Auto-Encoding Variational Bayes", date: "2013-12-20" });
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
      { authorId: b, raw: "Alignment Research Center", validFrom: "2026-01-02", source: "author_verify", evidence: null },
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
    expect((await loadInstitutionAfterwards(db, google, "family")).rows).toEqual([]);
    // 정체성이 모호해지면 그 저자의 관찰은 붙지 않는다(남의 사실 — §16.2)
    await db.update(authors).set({ identityVerdict: "ambiguous" }).where(eq(authors.id, k));
    expect((await loadPaperAfterwards(db, adam)).groups).toEqual([]);
    expect((await loadPaperAfterwards(db, "00000000-0000-4000-8000-000000000000")).skipped).toBe("no_reading");
  });
});

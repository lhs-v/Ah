/**
 * 자리 줄의 보이는 재료(institutions/position-view.ts — 기관 스펙 §17.2·§17.3·§17.4)와 화면 말(position-words.ts — §17.1 용어집).
 * 재료는 자리 한 벌(positions.ts)뿐이다 — 같은 무대에서 사람 수(peopleAt)와 머리 수가 같은지도 본다.
 * 무대(PGlite): Kingma — Adam v1(2014-12-22) University of Amsterdam · v9(2017-01-30) "University of Amsterdam, OpenAI" · 2020-11-26 Score SDE
 * Google Brain(2023-04-20 Google DeepMind에 흡수 · 상위 Google) / GPT-3 꼴 8명(OpenAI · Kaplan은 Johns Hopkins도 함께 적힘 · Brown·Mann은 2021년
 * Anthropic 논문 · Sutskever는 저자 검증뿐인 확인 · Radford는 OpenAI 확인) / Attention 꼴(Kaiser — 2017 Google Brain → 2021 OpenAI 논문) /
 * 팀 이름만 적힌 논문(저자 8명 · Qwen Team).
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { authors, papers, type PrintedAffiliations, type PrintedInstitution } from "@/db/schema";
import { createTestDb, type TestDb } from "../helpers/db";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "./fixture";
import { addAuthorObservations, recordInstitutionRelation, replacePaperObservations } from "@/institutions/relations";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import { loadPositionsBook, peopleAt } from "@/institutions/positions";
import {
  AUTHOR_SUMMARY_MIN, loadAuthorPositions, loadInstitutionPositions, loadPaperAuthorBlock, peopleLevel, type PaperAuthorRow, type PaperReadingFacts,
  type PositionLineView, type Seg,
} from "@/institutions/position-view";
import {
  AMBIGUOUS_NOTE, CO_LISTED_NOTE, NOW_AFFILIATION_NONE, PEOPLE_VIEWS, beforePapersNote, beforePapersText, checkSourceText, mergeNoteTexts, morePlaces,
  ownPapersText, peopleColumns, peopleViewText, scopeName, trailWhenParts, type MergeFact,
} from "@/institutions/position-words";
import { institutionDetail } from "@/classify/lens-queries";

type Read = Extract<PrintedAffiliations, { status: "read" }>;
const v1 = (institutions: PrintedInstitution[], versionDate: string): Read => ({
  v: 1, status: "read", source: "llm", readAt: "2026-11-16T00:00:00.000Z", model: null, hasInfo: true, authorListMatches: true,
  unassigned: [], institutions, version: "v1", versionDate,
});
const aff = (name: string, positions: number[], kind: PrintedInstitution["kind"] = "affiliation"): PrintedInstitution =>
  ({ name, unit: null, printed: name, kind, authorPositions: positions });
const READ: PaperReadingFacts = { state: "read", mismatch: false, refetching: false };

/** 조각 → 글. 줄 = 칸을 " · "로 잇는다(화면의 구분과 같다). */
const segText = (segs: readonly Seg[]): string => segs.map((s) => s.text).join("");
const lineText = (l: PositionLineView): string => l.cells.map(segText).join(" · ");
/** 길 → 글(화면 TrailText와 같은 꼴 — `→ OpenAI 2021 (2026년 11월 확인)` · 그때 소속과 같은 계열의 첫 점은 이름 없이). */
const trailText = (r: PaperAuthorRow): string => r.trail.map((p, i) => {
  const bare = i === 0 && p.sameAsThen;
  const when = trailWhenParts(p).join(" ");
  return `${i === 0 ? (bare ? "" : "→ ") : " → "}${bare ? "" : `${p.name}${when ? " " : ""}`}${when}`;
}).join("") + morePlaces(r.trailMore);
/** 저자 줄 → 글(화면과 같은 구분 ` · ` — 같은 계열의 확인은 그때 소속 바로 뒤에 `·` 없이). */
const rowText = (r: PaperAuthorRow): string => {
  const head = [segText(r.name), ...(r.then ? [segText(r.then)] : [])].join(" · ");
  if (r.trail.length === 0) return head;
  return r.then && r.trail[0].sameAsThen ? `${head} ${trailText(r)}` : `${head} · ${trailText(r)}`;
};
/** Google Brain → 2023-04-20 Google DeepMind(씨앗 · 날짜 있는 흡수). */
const BRAIN: MergeFact = { name: "Google Brain", into: "Google DeepMind", since: "2023-04-20" };

async function stage(db: TestDb) {
  const google = await seedInstitution(db, "google", { name: "Google" });
  const gdm = await seedInstitution(db, "google-deepmind", { name: "Google DeepMind", parentId: google });
  const brain = await seedInstitution(db, "google-brain", { name: "Google Brain" });
  await recordInstitutionRelation(db, { subjectId: brain, kind: "merged_into", objectId: gdm, validFrom: "2023-04-20", source: "seed" });
  const uva = await seedInstitution(db, "university-of-amsterdam", { name: "University of Amsterdam" });
  const uoft = await seedInstitution(db, "university-of-toronto", { name: "University of Toronto" });
  const openai = await seedInstitution(db, "openai", { name: "OpenAI" });
  const jhu = await seedInstitution(db, "johns-hopkins-university", { name: "Johns Hopkins University" });
  const anthropic = await seedInstitution(db, "anthropic", { name: "Anthropic" });
  const ssi = await seedInstitution(db, "safe-superintelligence-inc", { name: "Safe Superintelligence Inc." });
  const alibaba = await seedInstitution(db, "alibaba", { name: "Alibaba" });
  const qwen = await seedInstitution(db, "qwen-team", { name: "Qwen Team", parentId: alibaba });
  for (const [raw, id] of [
    ["University of Amsterdam", uva], ["University of Toronto", uoft], ["OpenAI", openai], ["Google Brain", brain], ["Johns Hopkins University", jhu],
    ["Anthropic", anthropic], ["Safe Superintelligence Inc.", ssi], ["Qwen Team", qwen],
  ] as const) await seedAlias(db, raw, id);
  const person = async (slug: string, name: string) => {
    const id = await seedAuthorRow(db, slug, { name });
    await db.update(authors).set({ s2AuthorId: `s2-${slug}` }).where(eq(authors.id, id)); // S2 id가 있는 단독 이름 — 동명이인 위험 표지 없음
    return id;
  };
  const kingma = await person("diederik-p-kingma", "Diederik P. Kingma");
  const ba = await person("jimmy-ba", "Jimmy Ba");
  const adam = await seedPaper(db, { title: "Adam: A Method for Stochastic Optimization", date: "2014-12-22" });
  const sde = await seedPaper(db, { title: "Score-Based Generative Modeling through Stochastic Differential Equations", date: "2020-11-26" });
  await db.update(papers).set({ arxivId: "1412.6980", printedAffiliations: v1([aff("University of Amsterdam", [0]), aff("University of Toronto", [1])], "2014-12-22") }).where(eq(papers.id, adam));
  await db.update(papers).set({ printedAffiliations: v1([aff("Google Brain", [2])], "2020-11-26") }).where(eq(papers.id, sde));
  await linkAuthor(db, adam, kingma, 0, "University of Amsterdam");
  await linkAuthor(db, adam, ba, 1, "University of Toronto");
  await linkAuthor(db, sde, kingma, 2, "Google Brain");

  // GPT-3 꼴 — 8명 OpenAI(Kaplan은 Johns Hopkins도 같은 쪽) · Brown·Mann은 2021년 Anthropic 논문
  const gptNames = ["Tom B. Brown", "Benjamin Mann", "Nick Ryder", "Melanie Subbiah", "J. Kaplan", "Alec Radford", "Ilya Sutskever", "Dario Amodei"];
  const gpt = await seedPaper(db, { title: "Language Models are Few-Shot Learners", date: "2020-05-28" });
  const ids: string[] = [];
  for (const [i, n] of gptNames.entries()) ids.push(await person(n.toLowerCase().replace(/[^a-z]+/g, "-"), n));
  await db.update(papers).set({ printedAffiliations: v1([aff("OpenAI", ids.map((_, i) => i)), aff("Johns Hopkins University", [4])], "2020-05-28") }).where(eq(papers.id, gpt));
  for (const [i, id] of ids.entries()) await linkAuthor(db, gpt, id, i, "OpenAI", i === 4 ? ["OpenAI", "Johns Hopkins University"] : ["OpenAI"]);
  const [brown, mann, , , , radford, sutskever] = ids;
  const linkAuthorLater: [string, string, number][] = [];
  const ant = await seedPaper(db, { title: "A General Language Assistant as a Laboratory for Alignment", date: "2021-12-01" });
  await db.update(papers).set({ printedAffiliations: v1([aff("Anthropic", [0, 1])], "2021-12-01") }).where(eq(papers.id, ant));
  await linkAuthor(db, ant, brown, 0, "Anthropic");
  await linkAuthor(db, ant, mann, 1, "Anthropic");

  // Attention 꼴 — Kaiser: 2017 Google Brain → 2021 OpenAI 논문
  const kaiser = await person("lukasz-kaiser", "Łukasz Kaiser");
  const attention = await seedPaper(db, { title: "Attention Is All You Need", date: "2017-06-12" });
  const codex = await seedPaper(db, { title: "Evaluating Large Language Models Trained on Code", date: "2021-07-07" });
  await db.update(papers).set({ printedAffiliations: v1([aff("Google Brain", [0])], "2017-06-12") }).where(eq(papers.id, attention));
  await db.update(papers).set({ printedAffiliations: v1([aff("OpenAI", [0])], "2021-07-07") }).where(eq(papers.id, codex));
  await linkAuthor(db, attention, kaiser, 0, "Google Brain");
  await linkAuthor(db, codex, kaiser, 0, "OpenAI");

  // Radford의 둘째 OpenAI 논문(CLIP — 표 순서: 편수 많은 사람 먼저) · 논문 단위 기관(papers.org = OpenAI)으로만 묶인 논문(저자 4명 · 소속 없음)
  const clip = await seedPaper(db, { title: "Learning Transferable Visual Models From Natural Language Supervision", date: "2021-02-26" });
  await db.update(papers).set({ printedAffiliations: v1([aff("OpenAI", [0])], "2021-02-26") }).where(eq(papers.id, clip));
  await linkAuthor(db, clip, radford, 0, "OpenAI");
  const dalle = await seedPaper(db, { title: "Zero-Shot Text-to-Image Generation", date: "2021-02-24", org: "OpenAI" });
  for (const [i, n] of ["Aditya Ramesh", "Mikhail Pavlov", "Gabriel Goh", "Scott Gray"].entries()) linkAuthorLater.push([dalle, await person(n.toLowerCase().replace(/[^a-z]+/g, "-"), n), i]);
  for (const [paper, author, pos] of linkAuthorLater) await linkAuthor(db, paper, author, pos, null);

  // 팀 이름만 적힌 논문 — 저자 8명, 저자마다 소속 없음
  const qwen3 = await seedPaper(db, { title: "Qwen3 Technical Report", date: "2025-05-14" });
  await db.update(papers).set({ printedAffiliations: v1([aff("Qwen Team", [], "team")], "2025-05-14") }).where(eq(papers.id, qwen3));
  for (let i = 0; i < 8; i++) await linkAuthor(db, qwen3, await person(`qwen-author-${i}`, `Qwen Author ${i}`), i, null);

  await rebuildPaperInstitutions(db);
  await replacePaperObservations(db, adam, [{
    authorId: kingma, raw: "OpenAI", validFrom: "2017-01-30", source: "paper_version", paperId: adam, paperVersion: "v9",
    evidence: { kind: "affiliation", unit: null, printed: "University of Amsterdam, OpenAI", samePage: ["University of Amsterdam", "OpenAI"] },
  }]);
  // 확인(저자 검증): Sutskever는 SSI(출처 문장 없음 — 논문 줄에 서지 않는다) · Radford는 OpenAI(출처 페이지의 문장 — 지금 확인)
  await addAuthorObservations(db, [
    // fetchedAt = 우리가 확인한 날(화면의 "YYYY년 M월 확인") · valid_from·asOf = 페이지가 밝힌 날(칸의 자리 · 출처 칸 덧말)
    { authorId: sutskever, raw: "Safe Superintelligence Inc.", validFrom: "2026-09-20", source: "author_verify", evidence: { reason: "동일 인물", fetchedAt: "2026-09-21T03:00:00.000Z" } },
    {
      authorId: radford, raw: "OpenAI", validFrom: "2026-08-01", source: "author_verify",
      evidence: { reason: "동일 인물", url: "https://example.org/radford", quote: "Alec Radford is a researcher at OpenAI.", asOf: "2026-08", fetchedAt: "2026-11-17T01:00:00.000Z" },
    },
  ]);
  return { google, gdm, brain, uva, uoft, openai, jhu, anthropic, ssi, alibaba, qwen, kingma, ba, kaiser, brown, mann, radford, sutskever, adam, sde, gpt, ant, attention, codex, clip, dalle, qwen3 };
}

describe("논문 저자 블록(§17.4 논문 · 출처 보이기 B — 이름 · 그때 소속 · 길 · 사람 카드)", () => {
  it("Adam — Kingma `University of Amsterdam · → OpenAI 2017(함께 적힘) → Google Brain 2020` · Ba는 기관만 · 요약 없음 · 길에 선 Google Brain의 합쳐진 사실은 블록에 한 번", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    const block = await loadPaperAuthorBlock(db, s.adam, READ);
    expect(block.total).toBe(2);
    expect([block.summary, block.collapsed, block.notes]).toEqual([[], false, []]);
    expect(block.rows.map(rowText)).toEqual([
      "Diederik P. Kingma · University of Amsterdam · → OpenAI 2017(함께 적힘) → Google Brain 2020",
      "Jimmy Ba · University of Toronto",
    ]);
    // 이름·기관은 링크(사람 → 저자 페이지 · 기관 → 기관 페이지) — 경로만(?from=은 부품이 싣는다) · 길이 있는 사람만 사람 카드
    const [k, ba] = block.rows;
    expect(k.name[0].href).toBe("/authors/diederik-p-kingma");
    expect(k.then![0]).toMatchObject({ text: "University of Amsterdam", href: "/institutions/university-of-amsterdam" });
    expect([k.card?.name, ba.card]).toEqual(["Diederik P. Kingma", null]);
    expect(block.merged).toEqual([BRAIN]);
  });

  it("사람 카드(§17.3) — 소속 이력 줄마다 가장 늦은 근거 한 줄(이 논문의 개정판은 짧게 + arXiv 판 링크 · 다른 논문은 제목 링크) · 함께 적힘 덧말 · 카드의 합쳐진 사실", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    const [k] = (await loadPaperAuthorBlock(db, s.adam, READ)).rows;
    const card = k.card!;
    expect(card.lines.map((l) => l.cells.map(segText).join(" · "))).toEqual([
      "University of Amsterdam · 2014–2017 · 2017년엔 OpenAI에도 소속", "Google Brain · 2020",
    ]);
    const [uva, brain] = card.lines;
    expect([segText(uva.source!.parts), uva.source!.quote, uva.source!.links.map((l) => `${l.label} ${l.href}`), uva.more, uva.notes]).toEqual([
      "2017년 1월 개정판에 적힌 소속", "University of Amsterdam, OpenAI", ["arXiv v9 ↗ https://arxiv.org/abs/1412.6980v9"], 1, [CO_LISTED_NOTE],
    ]);
    expect([segText(brain.source!.parts), brain.source!.quote]).toEqual([
      "2020년 11월 논문 Score-Based Generative Modeling through Stochastic Differential Equations에 적힌 소속", "Google Brain",
    ]);
    expect(brain.source!.parts[1]).toMatchObject({ href: `/papers/${s.sde}` });
    expect(card.merged).toEqual([BRAIN]);
    expect(mergeNoteTexts(card.merged)).toEqual(["Google Brain은 2023년 4월 Google DeepMind로 합쳐졌습니다."]);
  });

  it("그때 이름(§17.1 규칙 6) — 2020년 Google Brain 논문의 Kingma는 `Google Brain`만(옛 `, 지금은 Google DeepMind` 없음) · 합쳐진 사실은 블록 끝 한 번", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    const sde = await loadPaperAuthorBlock(db, s.sde, READ);
    expect(sde.rows.map(rowText)).toEqual(["Diederik P. Kingma · Google Brain"]);
    const att = await loadPaperAuthorBlock(db, s.attention, READ);
    expect(att.rows.map(rowText)).toEqual(["Łukasz Kaiser · Google Brain · → OpenAI 2021"]);
    for (const b of [sde, att]) {
      expect(b.merged).toEqual([BRAIN]);
      // 사람 줄(이름 · 그때 소속 · 길)엔 합쳐진 곳의 이름이 없다(링크 경로 google-deepmind는 따로 — 합쳐진 곳은 블록 · 카드의 사실에만)
      expect(JSON.stringify(b.rows.map((r) => [r.name, r.then, r.trail]))).not.toMatch(/지금은|Google DeepMind"/);
      expect(JSON.stringify(b)).not.toContain("지금은");
    }
  });

  it("저자 7명 이상 — 요약 셋(기관별 수 · 이 논문 뒤 다른 기관 · 지금 소속이 확인된 저자) + 줄은 접힘 · 출처 없는 확인(Sutskever → SSI)은 줄에도 요약에도 서지 않는다", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    const block = await loadPaperAuthorBlock(db, s.gpt, READ);
    expect(block.total).toBeGreaterThanOrEqual(AUTHOR_SUMMARY_MIN);
    expect(block.summary.map(segText)).toEqual([
      "OpenAI 8명 · Johns Hopkins University 1명",
      "이 논문 뒤 다른 기관에 소속으로 적힌 저자 2명 — Anthropic 2명",
      "지금 소속이 확인된 저자 1명 — OpenAI 1명 (2026년 11월 확인)",
    ]);
    expect(block.collapsed).toBe(true);
    const text = block.rows.map(rowText);
    expect(text).toContain("Tom B. Brown · OpenAI · → Anthropic 2021");
    expect(text).toContain("J. Kaplan · OpenAI, Johns Hopkins University");
    expect(text).toContain("Ilya Sutskever · OpenAI"); // 출처 없는 확인 — 길 없음
    expect(text).toContain("Alec Radford · OpenAI (2026년 11월 확인)"); // 같은 계열의 출처 있는 확인 — 이름 없이 그때 소속 바로 뒤
    expect(JSON.stringify(block)).not.toMatch(/Safe Superintelligence/);
    expect(block.merged).toEqual([]);
  });

  it("팀 이름만 적힌 논문 — `저자 8명 · 논문에는 팀 이름 Qwen Team만 적힘` · 줄은 이름만(기관 칸을 비운다) · 7명 이상이면 접힘", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    const block = await loadPaperAuthorBlock(db, s.qwen3, READ);
    expect(block.summary.map(segText)).toEqual(["저자 8명 · 논문에는 팀 이름 Qwen Team만 적힘"]);
    expect(block.collapsed).toBe(true);
    expect(block.rows.every((r) => r.then == null && r.trail.length === 0)).toBe(true);
  });

  it("까닭 한 줄 — 저자 목록 어긋남(다시 받는 중) · 동명이인 의심은 사람 카드 덧말", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    const mism = await loadPaperAuthorBlock(db, s.adam, { state: "read", mismatch: true, refetching: true });
    expect(mism.notes[0]).toBe("논문에 적힌 저자가 서재의 저자 목록과 달라 저자마다 소속을 붙이지 않음 · Semantic Scholar에서 저자 목록을 다시 받는 중");
    // 이름이 같은 저자 행이 둘(검증 전) → 동명이인 위험 — 길이 있는 사람(Kingma)의 카드가 말한다
    await seedAuthorRow(db, "diederik-p-kingma-2", { name: "Diederik P. Kingma" });
    await db.update(authors).set({ s2AuthorId: null }).where(eq(authors.id, s.kingma));
    const [k] = (await loadPaperAuthorBlock(db, s.adam, READ)).rows;
    expect(k.card!.notes).toContain(AMBIGUOUS_NOTE);
  });
});

describe("기관 페이지 재료(§17.4 기관) — 사람 표 한 벌 · 논문 목록 둘 · 머리 수 = 아래 블록", () => {
  async function openai(db: TestDb, s: Awaited<ReturnType<typeof stage>>) {
    const detail = (await institutionDetail(db, "openai"))!;
    return loadInstitutionPositions(db, {
      institutionId: s.openai, name: "OpenAI", scope: "family",
      ownPapers: detail.libraryPapers.map((p) => ({ id: p.id, title: p.title, year: p.year, via: p.via })),
    });
  }

  it("사람 수는 peopleAt(계열 단계)와 같은 셈 · 머리 수 = 첫째 목록 편수 · 표 기본 고르기 사람 수 · 해", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    const view = await openai(db, s);
    const book = await loadPositionsBook(db, { checks: true });
    const truth = peopleAt(book.authors, "family").get(s.openai)!;
    expect(view.level).toBe("family");
    expect(view.counts).toEqual({ printed: truth.printed.length, arrived: truth.arrived.length, departed: truth.departed.length, confirmed: truth.confirmedNow.length });
    expect(view.header).toEqual({ papers: view.ownPapers.length, people: view.counts.printed, years: "2020–2021", allTeamOnly: false });
    expect([view.counts.printed, view.counts.arrived, view.counts.departed, view.counts.confirmed]).toEqual([10, 1, 3, 1]);
    expect(PEOPLE_VIEWS.map((v) => peopleViewText(v, "OpenAI", view.counts[v]))).toEqual([
      "논문에 OpenAI 소속으로 적힌 사람 10명", "다른 기관에서 OpenAI로 온 사람 1명", "OpenAI에서 다른 기관으로 간 사람 3명", "지금 OpenAI에 있다고 확인된 사람 1명",
    ]);
    expect(peopleColumns("OpenAI")).toEqual(["사람", "OpenAI 소속으로 적힌 해", "OpenAI에 오기 전", "OpenAI를 떠난 뒤"]); // 출처 열은 걷었다 — 사슬이 사람 카드를 연다
  });

  it("표 행 — 적힌 해 · 편수 · 오기 전(그때 이름 · 해) · 떠난 뒤(확인은 우리가 확인한 달) · 함께 적힘만으로 선 사람(Kingma) · 지금 확인", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    const view = await openai(db, s);
    const row = (slug: string) => view.people.find((r) => r.cells[0][0].href === `/authors/${slug}`)!;
    const cells = (slug: string) => row(slug).cells.map(segText);
    expect(cells("lukasz-kaiser")).toEqual(["Łukasz Kaiser", "2021\u00a0· 1편", "Google Brain (2017년)", "—"]); // 그때 이름만(§17.1 규칙 6)
    expect(row("lukasz-kaiser").views).toEqual(["printed", "arrived"]);
    expect(cells("tom-b-brown")).toEqual(["Tom B. Brown", "2020\u00a0· 1편", "—", "Anthropic (2021년)"]);
    expect(cells("ilya-sutskever")).toEqual(["Ilya Sutskever", "2020\u00a0· 1편", "—", "Safe Superintelligence Inc. (2026년 9월 확인)"]);
    expect(cells("alec-radford")).toEqual(["Alec Radford", "2020–2021\u00a0· 2편\u00a0· 2026년 11월 확인", "—", "—"]);
    expect(row("alec-radford").views).toEqual(["printed", "confirmed"]);
    // 적힌 해 칸은 덩이 셋 — 좁은 칸에서도 확인 달이 말줄임으로 사라지지 않고 덩이 사이에서만 줄이 바뀐다(코디네이터 11-18)
    expect(row("alec-radford").cells[1].filter((sg) => sg.unit).map((sg) => sg.text)).toEqual(["2020–2021", "2편", "2026년 11월 확인"]);
    // 출처가 있는 확인(§17.3) — 사람 카드의 그 줄 근거(가장 늦은 것): 보이는 달은 우리가 확인한 달(fetchedAt 2026-11) · 페이지가 밝힌 날(asOf 2026-08)은 덧말
    const radford = row("alec-radford").card!;
    expect(radford.lines.map((l) => l.cells.map(segText).join(" · "))).toEqual(["OpenAI · 2020–2021\u00a0· 2026년 11월 확인"]);
    const check = radford.lines[0].source!;
    expect([segText(check.parts), check.quote, check.quoteJoin, check.links, check.tail, radford.lines[0].more]).toEqual([
      "2026년 11월 확인 — example.org의 문장", "Alec Radford is a researcher at OpenAI.", " ",
      [{ label: "↗", href: "https://example.org/radford", external: true, aria: "example.org 열기" }], "페이지에 적힌 날짜 2026년 8월", 2,
    ]);
    expect(cells("diederik-p-kingma")).toEqual(["Diederik P. Kingma", "2017\u00a0· 1편", "—", "—"]);
    // 표 순서(코디네이터 11-18) — 편수 많은 사람 먼저 → 마지막 해 늦은 사람 → 이름
    const names = view.people.map((r) => segText(r.cells[0]));
    expect(names.slice(0, 2)).toEqual(["Alec Radford", "Łukasz Kaiser"]);
    expect(names.at(-1)).toBe("Diederik P. Kingma");
    expect(row("diederik-p-kingma").card!.lines.flatMap((l) => l.notes)).toContain(CO_LISTED_NOTE); // 함께 적힘만으로 선 사람 — 카드의 그 줄 덧말
    // 좁은 칸 둘째 줄(화살 사슬) — 화살 뒤의 확인 달은 괄호(옮긴 달로 읽히지 않게 — 사용자 11-18)
    expect(segText(row("lukasz-kaiser").compact!)).toBe("Google Brain 2017 → OpenAI 2021 · 1편");
    expect(segText(row("ilya-sutskever").compact!)).toBe("OpenAI 2020 · 1편 → Safe Superintelligence Inc. (2026년 9월 확인)");
    // 사람 카드에는 출처 없는 확인이 서지 않는다(§17.3 — 표의 떠난 뒤 칸은 그대로 · 서 있는 출처 없는 확인은 11-18 실DB 0건)
    expect(row("ilya-sutskever").card!.lines.map((l) => l.cells.map(segText).join(" · "))).toEqual(["OpenAI · 2020"]);
    expect(JSON.stringify(row("ilya-sutskever").card)).not.toMatch(/Safe Superintelligence|출처 페이지 기록 없음/);
    // 합쳐진 기관 — 그 행의 그때 이름(오기 전 Google Brain)만 사실로 · 표 끝 덧말 한 번의 재료
    expect([row("lukasz-kaiser").merged, row("tom-b-brown").merged]).toEqual([[BRAIN], []]);
    // 오기 전에 옮긴 해를 아는 칸은 고정 꼬리(좁으면 기관 이름이 먼저 줄어든다)
    expect(row("lukasz-kaiser").cells[2].at(-1)).toMatchObject({ text: " (2017년)", fixed: true });
  });

  it("흐름 요약 — 떠난 사람이 간 곳 · 오기 전에 있던 곳(기관마다 사람 수 · 산하는 계열로 접는다)", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    const view = await openai(db, s);
    expect(segText(view.flows.departed!)).toBe("OpenAI를 떠난 사람이 간 곳 — Anthropic 2명 · Safe Superintelligence Inc. 1명");
    expect(segText(view.flows.arrived!)).toBe("OpenAI로 오기 전에 있던 곳 — Google 1명");
  });

  it("논문 목록 둘 — X가 소속으로 적힌 논문(사람 셋 + 외 N명) · 저자가 X로 오기 전에 쓴 논문(둘째 줄 = 그 사람의 자리)", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    const view = await openai(db, s);
    expect(view.ownPapers.map((p) => [p.year, p.title, segText(p.second)])).toEqual([
      ["2020", "Language Models are Few-Shot Learners", "Tom B. Brown · Benjamin Mann · Nick Ryder 외 5명"],
      // 논문 단위 기관으로만 묶인 행도 사람을 보인다 + 묶인 까닭(코디네이터 11-18)
      ["2021", "Zero-Shot Text-to-Image Generation", "Aditya Ramesh · Mikhail Pavlov · Gabriel Goh 외 1명\u00a0· 논문에 저자 소속이 없어 서재에 적어 둔 기관으로 묶음"],
      ["2021", "Learning Transferable Visual Models From Natural Language Supervision", "Alec Radford"],
      ["2021", "Evaluating Large Language Models Trained on Code", "Łukasz Kaiser"],
    ]);
    expect(view.beforePapers.map((p) => [p.year, segText(p.second)])).toEqual([
      ["2014", "Diederik P. Kingma · 2017년 개정판에 OpenAI가 함께 적힘"],
      ["2017", "Łukasz Kaiser · 2021년 논문부터 OpenAI 소속으로 적힘"],
    ]);
    expect([ownPapersText("OpenAI", 2), beforePapersText("OpenAI", 2)]).toEqual(["OpenAI가 소속으로 적힌 논문 2편", "저자가 OpenAI로 오기 전에 쓴 논문 2편"]);
    // 범위를 따르는 이름(산하를 둔 기관 — 코디네이터 11-18)
    expect([ownPapersText(scopeName("Google", true), 50), ownPapersText(scopeName("Google", false), 14), beforePapersText(scopeName("Google", true), 8)]).toEqual([
      "Google과 산하 기관이 소속으로 적힌 논문 50편", "Google이 소속으로 적힌 논문 14편", "저자가 Google과 산하 기관으로 오기 전에 쓴 논문 8편",
    ]);
    expect(beforePapersNote("OpenAI")).toBe("이 논문들에는 OpenAI가 소속으로 적혀 있지 않습니다. OpenAI 논문 수와 해마다 막대에는 세지 않습니다.");
  });

  it("팀 이름으로만 적힌 기관(Qwen Team · Alibaba 산하) — 기관 단계 · 머리는 `N편 모두 팀 이름으로만 적힘` · 행 둘째 줄 `팀 이름으로만 적힘`", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    const detail = (await institutionDetail(db, "qwen-team"))!;
    const view = await loadInstitutionPositions(db, {
      institutionId: s.qwen, name: "Qwen Team", scope: "family", ownPapers: detail.libraryPapers.map((p) => ({ id: p.id, title: p.title, year: p.year, via: p.via })),
    });
    expect(view.level).toBe("institution");
    expect(view.header).toMatchObject({ papers: 1, people: 0, allTeamOnly: true });
    expect(view.ownPapers.map((p) => segText(p.second))).toEqual(["팀 이름으로만 적힘"]);
    expect(view.teamOnlyPapers).toBe(1);
  });

  it("단계 고르기 — 산하 없는 맨 위·산하를 둔 기관의 기본 범위는 계열, 그 기관 자체 범위·산하 기관은 기관 단계", () => {
    const fam = { topOf: (id: string) => (id === "qwen" ? "alibaba" : id), isParent: (id: string) => id === "google" || id === "alibaba" };
    expect(peopleLevel(fam, "openai", "family")).toBe("family");
    expect(peopleLevel(fam, "google", "family")).toBe("family");
    expect(peopleLevel(fam, "google", "direct")).toBe("institution");
    expect(peopleLevel(fam, "qwen", "family")).toBe("institution");
  });
});

// ── 저자 페이지(§17.4 저자 · 2단계) ────────────────────────────────────────────────────────────────

describe("저자 페이지 재료(loadAuthorPositions — 머리 지금 소속 · 소속 이력 · 서재 논문 행)", () => {
  const lib = (id: string, title: string, year: string, position: number, authorCount: number, affiliation: string | null, coauthors: { slug: string; name: string }[] = []) =>
    ({ id, title, year, position, authorCount, affiliation, coauthors });

  it("Kingma — `지금 소속: 확인된 기록 없음`(출처 칸 = 가장 늦은 논문에 적힌 소속) · 이력 둘(그때 이름 · 함께 적힌 기관) · 서재 논문 행 `그때 … · 1저자 · Jimmy Ba와`", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    const view = await loadAuthorPositions(db, {
      authorId: s.kingma, name: "Diederik P. Kingma", s2Profile: [],
      library: [
        lib(s.adam, "Adam: A Method for Stochastic Optimization", "2014", 0, 2, "University of Amsterdam", [{ slug: "jimmy-ba", name: "Jimmy Ba" }]),
        lib(s.sde, "Score-Based Generative Modeling through Stochastic Differential Equations", "2020", 2, 3, "Google Brain"),
      ],
    });
    // 머리 — 확인이 없다 · 출처 칸은 가장 늦은 서재 논문에 적힌 소속(옛 "논문 첫 쪽:" 칸)
    expect([segText(view.now.segs), view.now.checked]).toEqual([NOW_AFFILIATION_NONE, false]);
    expect(view.now.sources!.items.map((it) => [segText(it.parts), it.quote])).toEqual([
      ["2020년 11월 논문 Score-Based Generative Modeling through Stochastic Differential Equations에 적힌 소속", "Google Brain"],
    ]);
    // 소속 이력 — 기관(그때 이름) · 논문에 적힌 해 · 함께 적힌 기관(다른 회사만)
    expect(view.history.map(lineText)).toEqual([
      "University of Amsterdam · 2014–2017 · 2017년엔 OpenAI에도 소속",
      "Google Brain · 2020",
    ]);
    expect(view.history.every((l) => l.role == null)).toBe(true); // 회사마다 이름 하나 — 묶음 머리 없음
    expect(view.history[0].cells[0][0]).toMatchObject({ text: "University of Amsterdam", href: "/institutions/university-of-amsterdam" });
    expect(view.history[0].sources!.items.map((it) => it.links.map((l) => l.label))).toEqual([[], ["arXiv v9 ↗"]]);
    expect(view.history[0].sources!.notes).toEqual([CO_LISTED_NOTE]);
    // 합쳐진 사실은 줄이 아니라 소속 이력 끝 덧말 한 번(§17.1 규칙 6) — 기관이 주어
    expect([view.history[1].sources!.notes, view.history[1].merged]).toEqual([[], [BRAIN]]);
    expect(view.merged).toEqual([BRAIN]);
    expect(mergeNoteTexts(view.merged)).toEqual(["Google Brain은 2023년 4월 Google DeepMind로 합쳐졌습니다."]);
    // 서재 논문 행 둘째 줄 — 그때 이름만(합쳐진 사실은 소속 이력 끝 덧말이 말한다) · 저자 자리 · 함께 쓴 사람 하나 + 수
    expect(view.papers.map((p) => [p.year, segText(p.second)])).toEqual([
      ["2014", "그때 University of Amsterdam · 1저자 · Jimmy Ba와"],
      ["2020", "그때 Google Brain · 3번째 저자"],
    ]);
    expect(view.papers[0].second.find((x) => x.text === "Jimmy Ba")?.href).toBe("/authors/jimmy-ba");
    expect(view.papers[1].second.find((x) => x.text === "Google Brain")?.href).toBe("/institutions/google-deepmind");
  });

  it("지금 소속 — 마지막 자리에 확인이 있을 때만(`OpenAI (2026년 11월 확인)` — 우리가 확인한 달) · 출처 칸 첫 항목은 그 확인(페이지의 문장 · 페이지에 적힌 날짜)", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    const radford = await loadAuthorPositions(db, { authorId: s.radford, name: "Alec Radford", s2Profile: ["OpenAI"], library: [] });
    expect([segText(radford.now.segs), radford.now.checked]).toEqual(["지금 소속: OpenAI (2026년 11월 확인)", true]);
    expect(radford.now.segs[1]).toMatchObject({ text: "OpenAI", href: "/institutions/openai" });
    const [check, , profile] = radford.now.sources!.items;
    expect(segText(check.parts)).toBe(checkSourceText("2026-11-17", "example.org"));
    expect([check.quote, check.tail]).toEqual(["Alec Radford is a researcher at OpenAI.", "페이지에 적힌 날짜 2026년 8월"]);
    expect([segText(profile.parts), profile.quote]).toEqual(["Semantic Scholar 프로필(날짜 없음)", "OpenAI"]);
    // 이력의 확인 — 그 기관 줄에 `2026년 11월 확인`
    expect(radford.history.map(lineText)).toEqual(["OpenAI · 2020–2021\u00a0· 2026년 11월 확인"]); // 해와 확인 달은 한 칸의 두 덩이
    // 출처 문장 없는 확인(Sutskever → SSI)도 마지막 자리면 지금 소속 — 출처 칸이 "출처 페이지 기록 없음"이라고 말한다
    const sutskever = await loadAuthorPositions(db, { authorId: s.sutskever, name: "Ilya Sutskever", s2Profile: [], library: [] });
    expect(segText(sutskever.now.segs)).toBe("지금 소속: Safe Superintelligence Inc. (2026년 9월 확인)");
    expect(segText(sutskever.now.sources!.items[0].parts)).toBe("2026년 9월 확인 — 출처 페이지 기록 없음");
  });

  it("확인 뒤에 다른 회사 논문이 나오면 지금 소속으로 말하지 않는다(기관 페이지 `지금 X에 있다고 확인된 사람`과 같은 셈) · 회사 안 그때 이름이 둘이면 회사 머리 + 들여 쓴 줄", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    const research = await seedInstitution(db, "google-research", { name: "Google Research", parentId: s.google });
    await seedAlias(db, "Google Research", research);
    const noam = await seedAuthorRow(db, "noam-shazeer", { name: "Noam Shazeer" });
    const p2017 = await seedPaper(db, { title: "Outrageously Large Neural Networks", date: "2017-01-23" });
    const p2019 = await seedPaper(db, { title: "Exploring the Limits of Transfer Learning", date: "2019-10-23" });
    const p2021 = await seedPaper(db, { title: "Switch Transformers", date: "2021-01-11" });
    await linkAuthor(db, p2017, noam, 0, "Google Brain");
    await linkAuthor(db, p2019, noam, 1, "Google Research");
    await linkAuthor(db, p2021, noam, 2, "Google Brain");
    // 확인(OpenAI) 뒤에 나온 Anthropic 논문 — 마지막 자리가 Anthropic이라 OpenAI 확인은 지금 소속이 아니다
    await addAuthorObservations(db, [{ authorId: noam, raw: "OpenAI", validFrom: "2025-01-01", source: "author_verify", evidence: { url: "https://noam.example/", quote: "Noam is at OpenAI.", fetchedAt: "2025-01-02T00:00:00.000Z" } }]);
    await db.update(authors).set({ currentAffiliation: "OpenAI", s2AuthorId: "s2-noam" }).where(eq(authors.id, noam));
    const p2026 = await seedPaper(db, { title: "A 2026 Anthropic Paper", date: "2026-03-01" });
    await linkAuthor(db, p2026, noam, 0, "Anthropic");
    const view = await loadAuthorPositions(db, { authorId: noam, name: "Noam Shazeer", s2Profile: [], library: [] });
    expect([segText(view.now.segs), view.now.checked]).toEqual([NOW_AFFILIATION_NONE, false]);
    expect(segText(view.now.sources!.items[0].parts)).toBe(checkSourceText("2025-01-02", "noam.example")); // 지난 확인은 출처에 남는다
    expect(view.history.map((l) => [l.role ?? "", lineText(l)])).toEqual([
      ["head", "Google"],
      ["sub", "Google Brain · 2017–2021"],
      ["sub", "Google Research · 2019"],
      ["", "OpenAI · 2025년 1월 확인"],
      ["", "Anthropic · 2026"],
    ]);
    expect(view.history[0].cells[0][0]).toMatchObject({ href: "/institutions/google" });
    expect(view.history[0].sources).toBeNull();
  });
});

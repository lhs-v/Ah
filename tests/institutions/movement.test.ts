// tests/institutions/movement.test.ts
// 이동 한 규칙(movement.ts · 기관 스펙 §7·§15.6·§16): 칸 열(발행일 전체 → 제목) · 꼬리·접기 옵션 · 인접 쌍 · 쌍마다 서로 다른 저자 · 기관 유입·유출 ·
// 날짜 붙은 저자 관찰(entity_relations)이 칸이 된다 — 뒤 판 첫 쪽(함께 적힘 규칙: 주 소속이 바뀐 때만 이동) · 각주 · 날짜 있는 꼬리.
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import {
  buildAuthorColumns, coListingsOf, confirmedDateOf, flowsOf, foldColumns, institutionMovements, loadAuthorColumns, movesOf, movesWithRuns,
  moversByPair, observationCells, type InstitutionMove, type MoveCell,
} from "@/institutions/movement";
import { institutionFamily } from "@/institutions/family";
import { loadInstitutionsById } from "@/institutions/rebuild";
import { addAuthorObservations, replacePaperObservations } from "@/institutions/relations";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "./fixture";

const NONE_TAIL = { fold: "none", tail: true } as const;
/** 이동의 읽는 칸 — 두 끝의 날짜·원천·근거 종류까지(칸 전체는 아래 개별 검사가 본다). */
const brief = (m: InstitutionMove) => [m.fromId, m.toId, m.fromDate, m.toDate, m.year, m.source, m.fromCell.basis, m.toCell.basis];

describe("institutionMovements — 저자별 칸 열의 인접 서로 다른 기관 쌍(§7)", () => {
  it("발행일 asc · 같은 기관 연속은 이동 아님 · 같은 날은 title asc · current_affiliation은 꼬리(관찰이 없으면 날짜 없음 — toDate·year null) · 출발·도착 발행일", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    const m = await seedInstitution(db, "meta");
    const o = await seedInstitution(db, "openai");
    await seedAlias(db, "Google", g); await seedAlias(db, "Meta", m); await seedAlias(db, "OpenAI", o);
    const a = await seedAuthorRow(db, "alice", { name: "Alice", currentAffiliation: "OpenAI" });
    // 삽입 순서를 일부러 뒤섞는다 — 정렬이 발행일·title로만 결정되는지
    await linkAuthor(db, await seedPaper(db, { title: "B-same-day", date: "2023-06-01" }), a, 0, "Meta");
    await linkAuthor(db, await seedPaper(db, { title: "P-2021", date: "2021-01-01" }), a, 0, "Google");
    await linkAuthor(db, await seedPaper(db, { title: "A-same-day", date: "2023-06-01" }), a, 0, "Google");
    await linkAuthor(db, await seedPaper(db, { title: "P-2022", date: "2022-01-01" }), a, 0, "Google");
    const moves = await institutionMovements(db, NONE_TAIL);
    expect(moves.map(brief)).toEqual([
      // 같은 날(2023-06-01)은 title: A(Google) → B(Meta)
      [g, m, "2023-06-01", "2023-06-01", "2023", "paper", "first_page", "first_page"],
      [m, o, "2023-06-01", null, null, "current", "first_page", "confirmed"],
    ]);
    expect(moves.map((x) => [x.authorId, x.authorSlug, x.authorName, x.coListed])).toEqual([[a, "alice", "Alice", false], [a, "alice", "Alice", false]]);
    expect(moves[0].fromCell).toMatchObject({ title: "A-same-day", source: "paper", ownId: g, alongside: [], observedId: null });
    expect(await institutionMovements(db, { fold: "none", tail: false })).toEqual([moves[0]]); // 꼬리 없음 = 논문 칸만
  });

  // 11-16 행위 변경(실DB: 출발이 도착보다 늦은 이동 15건 → 0): 전엔 연도 → 제목이라 같은 해 안에서 제목 알파벳순이 시간을 이겼다.
  // Amanda Askell "Anthropic → OpenAI 2022"가 그 꼴 — 12월 "Constitutional AI"(Anthropic)가 3월 "Training language models…"(OpenAI)보다 앞섰다.
  it("같은 해 반례 — 제목순이 아니라 날짜순: 3월 OpenAI → 12월 Anthropic(옛 규칙은 거꾸로 Anthropic → OpenAI)", async () => {
    const db = await createTestDb();
    const openai = await seedInstitution(db, "openai");
    const anthropic = await seedInstitution(db, "anthropic");
    await seedAlias(db, "OpenAI", openai); await seedAlias(db, "Anthropic", anthropic);
    const a = await seedAuthorRow(db, "amanda-askell", { name: "Amanda Askell" });
    await linkAuthor(db, await seedPaper(db, { title: "Constitutional AI", date: "2022-12-15" }), a, 0, "Anthropic");
    await linkAuthor(db, await seedPaper(db, { title: "Training language models to follow instructions", date: "2022-03-04" }), a, 0, "OpenAI");
    const moves = await institutionMovements(db, NONE_TAIL);
    expect(moves.map((x) => [x.fromId, x.toId, x.fromDate, x.toDate, x.year])).toEqual([[openai, anthropic, "2022-03-04", "2022-12-15", "2022"]]);
    expect(moves.every((x) => x.toDate == null || x.fromDate <= x.toDate)).toBe(true); // 시간을 거스르는 이동이 없다
  });

  // 칸을 세우는 곳은 buildAuthorColumns 하나 — 날짜 있는 칸 목록을 받는다(원천이 늘어도 같은 정렬·꼬리 규칙).
  it("buildAuthorColumns — 연도뿐인 날짜(\"2022\")는 그해 맨 앞 · 같은 날·같은 제목은 논문 id로 끊는다 · 형식 밖 날짜는 버린다 · 꼬리는 옵션", () => {
    const cells = [
      { authorId: "a", instId: "ib", date: "2022-01-02", paperId: "p-b", title: "T" },
      { authorId: "a", instId: "ia", date: "2022-01-02", paperId: "p-a", title: "T" },
      { authorId: "a", instId: "ic", date: "2022", paperId: "p-y", title: "Z" },
      { authorId: "a", instId: "ix", date: "n.d.", paperId: "p-x", title: "X" },
    ];
    const authorRows = [{ id: "a", slug: "a", name: "A", currentInstId: "inow" }, { id: "b", slug: "b", name: "B", currentInstId: null }];
    const withTail = buildAuthorColumns(cells, authorRows, { tail: true });
    expect(withTail.map((c) => c.authorId)).toEqual(["a"]); // 칸 없는 저자는 빠진다
    expect(withTail[0].cells.map((c) => [c.instId, c.source])).toEqual([["ic", "paper"], ["ia", "paper"], ["ib", "paper"], ["inow", "current"]]);
    expect(buildAuthorColumns(cells, authorRows, { tail: false })[0].cells.map((c) => c.instId)).toEqual(["ic", "ia", "ib"]);
  });

  it("buildAuthorColumns — 같은 논문·같은 날이면 논문 칸이 관찰 칸 앞(같은 쪽의 각주가 첫 쪽 소속을 앞지르지 않는다) · 날짜 있는 꼬리는 날짜 자리, 같은 날이면 맨 뒤", () => {
    const cells = [
      { authorId: "a", instId: "x", date: "2022-03-04", paperId: "p", title: "InstructGPT", source: "observation" as const, basis: "footnote" as const, observedId: "x", raw: "X" },
      { authorId: "a", instId: "o", date: "2022-03-04", paperId: "p", title: "InstructGPT" },
      { authorId: "a", instId: "o", date: "2026-11-20", paperId: "q", title: "Later paper" },
    ];
    const cols = buildAuthorColumns(cells, [{ id: "a", slug: "a", name: "A", currentInstId: "y", currentDate: "2026-11-02" }], { tail: true });
    expect(cols[0].cells.map((c) => [c.instId, c.source, c.date])).toEqual([
      ["o", "paper", "2022-03-04"], ["x", "observation", "2022-03-04"], ["y", "current", "2026-11-02"], ["o", "paper", "2026-11-20"],
    ]);
    // 확인한 날 뒤에 나온 논문이 다른 기관을 적었으면 그 논문이 뒤 — "사이"의 두 날짜가 거꾸로 서지 않는다
    expect(movesOf(cols).every((m) => m.toDate == null || m.fromDate <= m.toDate)).toBe(true);
  });

  it("current가 마지막 논문과 같은 기관이면 꼬리 이동 없음 · 논문 열이 비고 current만 있으면 이동 없음", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    await seedAlias(db, "Google", g);
    const a = await seedAuthorRow(db, "a", { currentAffiliation: "Google" });
    await linkAuthor(db, await seedPaper(db, { title: "P", date: "2022-01-01" }), a, 0, "Google");
    await seedAuthorRow(db, "b", { currentAffiliation: "Google" });
    expect(await institutionMovements(db, NONE_TAIL)).toEqual([]);
  });

  it("미접힘 소속·연도 없는 논문은 열에서 빠지고, 흡수된 기관은 흡수처로 해소돼 이동으로 세지 않는다(D3)", async () => {
    const db = await createTestDb();
    const meta = await seedInstitution(db, "meta");
    const fair = await seedInstitution(db, "fair", { mergedIntoId: meta });
    const g = await seedInstitution(db, "google");
    await seedAlias(db, "FAIR", fair); await seedAlias(db, "Meta AI", meta); await seedAlias(db, "Google", g);
    const a = await seedAuthorRow(db, "a");
    await linkAuthor(db, await seedPaper(db, { title: "P1", date: "2020-01-01" }), a, 0, "FAIR");
    await linkAuthor(db, await seedPaper(db, { title: "P2", date: "2021-01-01" }), a, 0, "Meta AI");   // FAIR→Meta: 합병, 이동 아님
    await linkAuthor(db, await seedPaper(db, { title: "P-nodate", date: null }), a, 0, "Google");      // 연도 없음 → 제외
    await linkAuthor(db, await seedPaper(db, { title: "P-unknown", date: "2022-01-01" }), a, 0, "Nowhere"); // 미접힘 → 제외
    await linkAuthor(db, await seedPaper(db, { title: "P3", date: "2023-01-01" }), a, 0, "Google");
    const moves = await institutionMovements(db, NONE_TAIL);
    expect(moves.map((x) => [x.fromId, x.toId, x.year])).toEqual([[meta, g, "2023"]]);
  });

  it("저자 여럿 — slug asc 순서로 결정론", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google"); const m = await seedInstitution(db, "meta");
    await seedAlias(db, "Google", g); await seedAlias(db, "Meta", m);
    for (const slug of ["zed", "amy"]) {
      const a = await seedAuthorRow(db, slug);
      await linkAuthor(db, await seedPaper(db, { title: `${slug}-1`, date: "2020-01-01" }), a, 0, "Google");
      await linkAuthor(db, await seedPaper(db, { title: `${slug}-2`, date: "2021-01-01" }), a, 0, "Meta");
    }
    expect((await institutionMovements(db, NONE_TAIL)).map((x) => x.authorSlug)).toEqual(["amy", "zed"]);
  });
});

/** Adam(1412.6980) 무대 — v1 첫 쪽(2014-12-22) Kingma = University of Amsterdam · v9 첫 쪽(2017-01-30) "University of Amsterdam, OpenAI"
 *  · 다음 논문(Score SDE 2020-11-26) Google Brain(흡수 → Google DeepMind, 상위 Google). 관찰은 relations.ts가 적는다(잡과 같은 길). */
async function adamStage(db: TestDb, samePage: string[] | null) {
  const google = await seedInstitution(db, "google", { name: "Google" });
  const gdm = await seedInstitution(db, "google-deepmind", { name: "Google DeepMind", parentId: google });
  const brain = await seedInstitution(db, "google-brain", { name: "Google Brain", mergedIntoId: gdm });
  const uva = await seedInstitution(db, "university-of-amsterdam", { name: "University of Amsterdam" });
  const openai = await seedInstitution(db, "openai", { name: "OpenAI" });
  await seedAlias(db, "University of Amsterdam", uva); await seedAlias(db, "OpenAI", openai); await seedAlias(db, "Google Brain", brain);
  const kingma = await seedAuthorRow(db, "diederik-p-kingma", { name: "Diederik P. Kingma" });
  const adam = await seedPaper(db, { title: "Adam: A Method for Stochastic Optimization", date: "2014-12-22" });
  const sde = await seedPaper(db, { title: "Score-Based Generative Modeling through SDEs", date: "2020-11-26" });
  await linkAuthor(db, adam, kingma, 0, "University of Amsterdam");
  await linkAuthor(db, sde, kingma, 2, "Google Brain");
  await replacePaperObservations(db, adam, [{
    authorId: kingma, raw: "OpenAI", validFrom: "2017-01-30", source: "paper_version", paperId: adam, paperVersion: "v9",
    evidence: { printed: "University of Amsterdam, OpenAI", kind: "affiliation", unit: null, ...(samePage ? { samePage } : {}) },
  }]);
  return { google, gdm, uva, openai, kingma, adam, sde };
}

describe("관찰 칸 — 날짜 붙은 저자 관찰(entity_relations)이 같은 열에 선다(§15.6 함께 적힘 규칙 · §16)", () => {
  it("함께 적힘은 이동이 아니다 — Adam v9의 Kingma: 칸 = 그 쪽의 주 소속(Amsterdam), OpenAI는 곁말 · 이동은 Amsterdam의 마지막 근거(2017-01 v9 첫 쪽)와 Google Brain의 첫 근거(2020-11 첫 쪽) 사이", async () => {
    const db = await createTestDb();
    const s = await adamStage(db, ["University of Amsterdam", "OpenAI"]);
    const cols = await loadAuthorColumns(db, NONE_TAIL);
    expect(cols[0].cells.map((c) => [c.instId, c.source, c.basis, c.date, c.version, c.observedId])).toEqual([
      [s.uva, "paper", "first_page", "2014-12-22", null, null],
      [s.uva, "observation", "later_page", "2017-01-30", "v9", s.openai],
      [s.gdm, "paper", "first_page", "2020-11-26", null, null],
    ]);
    const moves = movesOf(cols);
    expect(moves.map(brief)).toEqual([[s.uva, s.gdm, "2017-01-30", "2020-11-26", "2020", "paper", "later_page", "first_page"]]);
    expect(moves.some((m) => m.toId === s.openai)).toBe(false); // Amsterdam → OpenAI는 이동으로 세지 않는다
    expect(moves[0].fromCell).toMatchObject({ paperId: s.adam, title: "Adam: A Method for Stochastic Optimization", raw: "OpenAI" });
    // 곁말 = 함께 적힘 하나(주 소속 Amsterdam · 함께 적힌 OpenAI · v9 첫 쪽 2017-01-30)
    expect(coListingsOf(cols).map((c) => [c.authorSlug, c.cell.instId, c.cell.observedId, c.cell.date, c.cell.version])).toEqual([
      ["diederik-p-kingma", s.uva, s.openai, "2017-01-30", "v9"],
    ]);
    // 두 끝의 무리 — 출발 무리 = Adam 첫 쪽 + Adam v9(관찰) · 도착 무리 = Score SDE
    const runs = movesWithRuns(cols[0]);
    expect(runs.map((r) => [r.fromRun.map((c) => c.source), r.toRun.map((c) => c.paperId)])).toEqual([[["paper", "observation"], [s.sde]]]);
    // family 접기 — Google Brain(흡수 → GDM, 상위 Google) → Google · ownId는 접기 전(GDM)
    const folded = foldColumns(cols, institutionFamily(await loadInstitutionsById(db)));
    expect(movesOf(folded).map((m) => [m.fromId, m.toId, m.toCell.ownId])).toEqual([[s.uva, s.google, s.gdm]]);
  });

  it("주 소속이 바뀐 뒤 판 — 새 기관이 앞에 적히면 이동의 도착이다(옛 기관이 같은 쪽에 남아 coListed) · 근거 samePage가 없는 옛 관찰은 칸이 아니다", async () => {
    const db = await createTestDb();
    const s = await adamStage(db, ["OpenAI", "University of Amsterdam"]);
    const moves = movesOf(await loadAuthorColumns(db, NONE_TAIL));
    expect(moves.map((m) => [m.fromId, m.toId, m.fromDate, m.toDate, m.source, m.coListed])).toEqual([
      [s.uva, s.openai, "2014-12-22", "2017-01-30", "observation", true],
      [s.openai, s.gdm, "2017-01-30", "2020-11-26", "paper", false],
    ]);
    const db2 = await createTestDb();
    const t = await adamStage(db2, null); // 근거 백필 전 — 그 쪽의 주 소속을 모른다
    const cols = await loadAuthorColumns(db2, NONE_TAIL);
    expect(cols[0].cells.map((c) => c.source)).toEqual(["paper", "paper"]);
    expect(movesOf(cols).map((m) => [m.fromId, m.toId, m.fromDate, m.toDate])).toEqual([[t.uva, t.gdm, "2014-12-22", "2020-11-26"]]);
    expect(coListingsOf(cols)).toEqual([]);
  });

  it("각주(now_at) = 그 쪽 판의 날짜에 X(칸의 기관 = X) · 판 없는 쪽의 각주는 그 논문 발행일 · 같은 논문의 첫 쪽 소속 칸이 앞 · 미접힘 이름은 칸이 아니다", async () => {
    const db = await createTestDb();
    const openai = await seedInstitution(db, "openai");
    const anthropic = await seedInstitution(db, "anthropic");
    await seedAlias(db, "OpenAI", openai); await seedAlias(db, "Anthropic", anthropic);
    const a = await seedAuthorRow(db, "a");
    const p = await seedPaper(db, { title: "Training language models to follow instructions", date: "2022-03-04" });
    const q = await seedPaper(db, { title: "No stamp paper", date: "2023-05-01" });
    await linkAuthor(db, p, a, 0, "OpenAI");
    await replacePaperObservations(db, p, [
      { authorId: a, raw: "Anthropic", validFrom: "2022-03-04", source: "now_at", paperId: p, paperVersion: "v1", evidence: { printed: "Now at Anthropic" } },
      { authorId: a, raw: "Nowhere Lab", validFrom: "2022-03-04", source: "now_at", paperId: p, paperVersion: "v1", evidence: { printed: "Now at Nowhere Lab" } },
    ]);
    await replacePaperObservations(db, q, [{ authorId: a, raw: "Anthropic", validFrom: null, source: "now_at", paperId: q, paperVersion: null, evidence: null }]);
    const cols = await loadAuthorColumns(db, NONE_TAIL);
    expect(cols[0].cells.map((c) => [c.instId, c.source, c.basis, c.date])).toEqual([
      [openai, "paper", "first_page", "2022-03-04"], [anthropic, "observation", "footnote", "2022-03-04"], [anthropic, "observation", "footnote", "2023-05-01"],
    ]);
    expect(movesOf(cols).map((m) => [m.fromId, m.toId, m.fromDate, m.toDate, m.toCell.basis])).toEqual([[openai, anthropic, "2022-03-04", "2022-03-04", "footnote"]]);
  });

  it("꼬리 = 현 소속 캐시 + 그 값을 적은 관찰의 날짜(최신이 이긴다 · 다른 값의 관찰은 날짜를 주지 않는다) · 꼬리 없음 옵션은 관찰 칸을 그대로 둔다", async () => {
    const db = await createTestDb();
    const openai = await seedInstitution(db, "openai");
    const anthropic = await seedInstitution(db, "anthropic");
    await seedAlias(db, "OpenAI", openai); await seedAlias(db, "Anthropic", anthropic);
    const a = await seedAuthorRow(db, "a");
    await linkAuthor(db, await seedPaper(db, { title: "GPT-3", date: "2020-05-28" }), a, 0, "OpenAI");
    await addAuthorObservations(db, [
      { authorId: a, raw: "Anthropic", validFrom: "2026-09-20", source: "author_verify" },
      { authorId: a, raw: "Anthropic", validFrom: "2026-11-02", source: "author_verify" },
      { authorId: a, raw: "Elsewhere", validFrom: "2026-01-01", source: "author_verify" },
    ]); // 캐시 = 최신(Anthropic 2026-11-02)
    const moves = await institutionMovements(db, NONE_TAIL);
    // 11-16 자리 한 벌(positions.ts): 확인한 날은 사건의 날이 아니다 — 도착 칸이 확인이면 해 없음(해 모름) · 도착을 확인으로만 안다(asOfOnly).
    // 사이의 끝 날짜(toDate)는 그대로 확인한 날이다("2020년 5월과 2026년 11월 사이").
    expect(moves.map(brief)).toEqual([[openai, anthropic, "2020-05-28", "2026-11-02", null, "current", "first_page", "confirmed"]]);
    expect(moves[0].asOfOnly).toBe(true);
    expect(moves[0].toCell.check).toMatchObject({ source: "author_verify" });
    expect(await institutionMovements(db, { fold: "none", tail: false })).toEqual([]);
  });

  it("observationCells·confirmedDateOf — 순수: 칸이 되지 못한 관찰은 사유로 센다 · 현 소속 관찰은 칸이 아니다 · 같은 날이면 나중에 적은 것", () => {
    const fold = (raw: string) => ({ "University of Amsterdam": "uva", OpenAI: "oa" } as Record<string, string>)[raw.trim()];
    const paperOf = () => ({ title: "Adam", publicationDate: "2014-12-22" });
    const base = { authorId: "k", paperId: "adam", paperVersion: "v9", validFrom: "2017-01-30" };
    const r = observationCells([
      { ...base, raw: "OpenAI", source: "paper_version", evidence: { samePage: ["University of Amsterdam", "OpenAI"] } },
      { ...base, raw: "OpenAI", source: "paper_version", evidence: null },
      { ...base, raw: "OpenAI", source: "paper_version", evidence: { samePage: ["Unknown U", "OpenAI"] } },
      { ...base, raw: "OpenAI", source: "paper_version", validFrom: null, evidence: { samePage: ["OpenAI"] } },
      { ...base, raw: "OpenAI", source: "author_verify", paperId: null, evidence: null },
    ], fold, paperOf);
    expect(r.cells).toEqual([{
      authorId: "k", instId: "uva", thenId: "uva", date: "2017-01-30", paperId: "adam", title: "Adam", source: "observation", basis: "later_page",
      version: "v9", alongside: ["oa"], pageMates: [{ id: "oa", thenId: "oa", raw: "OpenAI" }], observedId: "oa", observedThenId: "oa", raw: "OpenAI",
      printed: null, observationId: null,
    }]);
    expect(r.skipped).toEqual({ noSamePage: 1, unfolded: 1, undated: 1 });
    const at = (ms: number) => new Date(ms);
    expect(confirmedDateOf([
      { authorId: "k", raw: "Anthropic", validFrom: "2026-09-01", source: "author_verify", createdAt: at(1) },
      { authorId: "k", raw: "Anthropic", validFrom: null, source: "user", createdAt: at(9) },
      { authorId: "k", raw: " Anthropic ", validFrom: "2026-11-02", source: "user", createdAt: at(2) },
      { authorId: "k", raw: "Anthropic", validFrom: "2026-12-01", source: "paper_version", createdAt: at(3) },
    ], "k", "Anthropic")).toBe("2026-11-02");
    expect(confirmedDateOf([], "k", "Anthropic")).toBeNull();
  });
});

describe("접기 family — 칸을 계열 맨 위로 바꾼 뒤 인접 쌍(family.ts)", () => {
  it("같은 계열 안의 부서 이동은 이동이 아니다 · 끝점을 접고 같은 쌍을 지운 것과 같다 · 칸 수는 그대로(열 끝 연속 칸을 셀 수 있게)", async () => {
    const db = await createTestDb();
    const google = await seedInstitution(db, "google");
    const gr = await seedInstitution(db, "google-research", { parentId: google });
    const gdm = await seedInstitution(db, "google-deepmind", { parentId: google });
    const mit = await seedInstitution(db, "mit");
    await seedAlias(db, "Google Research", gr); await seedAlias(db, "Google DeepMind", gdm); await seedAlias(db, "MIT", mit);
    const a = await seedAuthorRow(db, "a", { currentAffiliation: "Google DeepMind" });
    await linkAuthor(db, await seedPaper(db, { title: "P1", date: "2019-01-01" }), a, 0, "MIT");
    await linkAuthor(db, await seedPaper(db, { title: "P2", date: "2020-01-01" }), a, 0, "Google Research");
    await linkAuthor(db, await seedPaper(db, { title: "P3", date: "2021-01-01" }), a, 0, "Google DeepMind");
    const raw = await institutionMovements(db, NONE_TAIL);
    expect(raw.map((x) => [x.fromId, x.toId])).toEqual([[mit, gr], [gr, gdm]]); // 꼬리(DeepMind)는 마지막 칸과 같아 이동 아님
    const folded = await institutionMovements(db, { fold: "family", tail: true });
    expect(folded.map((x) => [x.fromId, x.toId, x.toDate])).toEqual([[mit, google, "2020-01-01"]]);
    const cols = await loadAuthorColumns(db, { fold: "family", tail: false });
    expect(cols[0].cells.map((c) => c.instId)).toEqual([mit, google, google]);
    expect(cols[0].cells.map((c) => c.ownId)).toEqual([mit, gr, gdm]); // 접기 전 기관은 남는다(화면의 기관 페이지 링크)
    // 같은 열을 메모리에서 접어도 같다(/institutions 그래프가 두 레이아웃을 한 번의 읽기로 낸다)
    const family = institutionFamily(await loadInstitutionsById(db));
    expect(movesOf(foldColumns(await loadAuthorColumns(db, NONE_TAIL), family))).toEqual(folded);
  });
});

/** 이동 손 픽스처의 칸(낱칸 값만 — 쌍·유입 판정은 칸을 보지 않는다). */
const handCell = (): MoveCell => ({
  instId: "x", ownId: "x", thenId: "x", date: "2020-01-01", paperId: null, title: "", source: "paper", basis: "first_page", version: null,
  alongside: [], pageMates: [], observedId: null, observedThenId: null, raw: null, printed: null, observationId: null, check: null,
});

describe("moversByPair — 쌍마다 서로 다른 저자", () => {
  const mv = (authorId: string, fromId: string, toId: string): InstitutionMove => ({
    authorId, authorSlug: authorId, authorName: authorId, fromId, toId, fromDate: "2020-01-01", toDate: "2021-01-01", year: "2021", source: "paper",
    fromCell: handCell(), toCell: handCell(), coListed: false, asOfOnly: false,
  });
  // 11-16 실DB: 사람 보기의 OpenAI → Anthropic "8명"은 이동 8건 — 한 사람이 같은 쌍을 두 번 옮겨 사람은 7명이었다.
  it("A→B→A→B인 사람은 A→B 1명 · 같은 곳 이동은 버린다 · 결과는 from → to 코드유닛 순 · 이동은 쌍마다 입력 순으로 남는다", () => {
    const moves = [mv("kim", "o", "an"), mv("kim", "an", "o"), mv("kim", "o", "an"), mv("lee", "o", "an"), mv("park", "x", "x")];
    expect(moversByPair(moves, (m) => m.authorId).map((g) => [g.fromId, g.toId, g.authors, g.moves.length])).toEqual([
      ["an", "o", ["kim"], 1],
      ["o", "an", ["kim", "lee"], 3],
    ]);
  });
});

describe("flowsOf — 기관 페이지 ⑧·프로필 프롬프트의 유입·유출", () => {
  const insts = new Map([
    ["google", { id: "google", slug: "google", name: "Google", parentId: null, mergedIntoId: null }],
    ["gr", { id: "gr", slug: "gr", name: "Google Research", parentId: "google", mergedIntoId: null }],
    ["gdm", { id: "gdm", slug: "gdm", name: "Google DeepMind", parentId: "google", mergedIntoId: null }],
    ["meta", { id: "meta", slug: "meta", name: "Meta", parentId: null, mergedIntoId: null }],
  ]);
  const family = institutionFamily(insts);
  const mv = (fromId: string, toId: string): InstitutionMove => ({
    authorId: `${fromId}>${toId}`, authorSlug: "a", authorName: "A", fromId, toId, fromDate: "2020-01-01", toDate: "2021-01-01", year: "2021", source: "paper",
    fromCell: handCell(), toCell: handCell(), coListed: false, asOfOnly: false,
  });
  const moves = [mv("gr", "google"), mv("meta", "gdm"), mv("gdm", "gr"), mv("google", "meta"), mv("gr", "meta")];
  it("산하를 둔 기관은 계열 단위 — 같은 계열 안의 이동(gr → google · gdm → gr)은 유입·유출이 아니다 · 반대편은 접지 않는다", () => {
    const f = flowsOf(moves, "google", family);
    expect(f.inbound.map((m) => [m.fromId, m.toId])).toEqual([["meta", "gdm"]]);
    expect(f.outbound.map((m) => [m.fromId, m.toId])).toEqual([["google", "meta"], ["gr", "meta"]]);
  });
  it("잎(산하 기관)은 전과 같다 — 같은 계열의 다른 부서에서 온 것도 그 기관의 유입", () => {
    const f = flowsOf(moves, "gr", family);
    expect(f.inbound.map((m) => [m.fromId, m.toId])).toEqual([["gdm", "gr"]]);
    expect(f.outbound.map((m) => [m.fromId, m.toId])).toEqual([["gr", "google"], ["gr", "meta"]]);
  });
});

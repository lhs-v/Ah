/**
 * 자리 한 벌(positions.ts — 기관 스펙 §16.6 · UX 감사 2026-11-16 방향 A "자리 줄"의 데이터 단위).
 *   - 칸 → 자리(그때 이름 · 지금 기관 · 계열 · 처음/마지막 근거 · 함께 적힘 · 근거 · 표지) → 옮김(사이 · 해 · 확인으로만 · 같은 계열).
 *   - 확인(저자 검증·사람 확인)은 as-of 사실 — 시작 날짜가 없고 옮김의 해를 주지 않는다(해 모름 칸).
 *   - 사람 수 넷 · 논문 도우미 · 기관 도우미.
 *   - 소비처가 같은 사람에 같은 답을 낸다(회귀 핀) — 논문 도우미 · 오간 사람 렌즈 · 기관 도우미 · 이동(유입·유출) · 스포트라이트 · 자리 줄(논문 저자 블록).
 * 예시는 Kingma — Adam v1(2014-12-22) University of Amsterdam · v9(2017-01-30) "University of Amsterdam, OpenAI" · 2020-11-26 Score SDE
 * Google Brain(2023-04-20 Google DeepMind에 흡수 — 씨앗 관계 날짜, 상위 Google).
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { authors, papers, type PrintedAffiliations, type PrintedInstitution } from "@/db/schema";
import { createTestDb, type TestDb } from "../helpers/db";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "./fixture";
import { addAuthorObservations, recordInstitutionRelation, replacePaperObservations, settleCurrentAffiliation } from "@/institutions/relations";
import { loadInstitutionsById, rebuildPaperInstitutions } from "@/institutions/rebuild";
import { institutionFamily } from "@/institutions/family";
import {
  buildAuthorColumns, laterPositionsAt, loadAuthorColumns, loadInstitutionBefore, loadPaperPositions, loadPositionsBook, peopleAt, positionsOf,
  thenInstitution, type ColumnAuthor, type DatedCell, type PositionContext,
} from "@/institutions/positions";
import { flowsOf, institutionMovements } from "@/institutions/movement";
import { buildMoveLog } from "@/entity-map/moves";
import { loadPaperAuthorBlock } from "@/institutions/position-view";
import { buildCollectCtx } from "@/spotlight/collectors/ctx";
import { DISCOVERY_COLLECTORS } from "@/spotlight/collectors/discovery";
import type { CardDraft } from "@/spotlight/types";

type Read = Extract<PrintedAffiliations, { status: "read" }>;
const v1 = (institutions: PrintedInstitution[], versionDate: string): Read => ({
  v: 1, status: "read", source: "llm", readAt: "2026-11-16T00:00:00.000Z", model: null, hasInfo: true, authorListMatches: true,
  unassigned: [], institutions, version: "v1", versionDate,
});
const aff = (name: string, positions: number[]): PrintedInstitution => ({ name, unit: null, printed: name, kind: "affiliation", authorPositions: positions });

/** Kingma 무대 — 기관(흡수는 relations.ts가 날짜와 함께 적는다 · 상위는 캐시) · 별칭 · 논문 셋 · v9 관찰(근거 samePage). secondBrain이면 2021 Google Brain 논문을 더한다(스포트라이트 — 도착 자리 2칸). */
async function kingmaStage(db: TestDb, opts: { secondBrain?: boolean } = {}) {
  const google = await seedInstitution(db, "google", { name: "Google" });
  const gdm = await seedInstitution(db, "google-deepmind", { name: "Google DeepMind", parentId: google });
  const brain = await seedInstitution(db, "google-brain", { name: "Google Brain" });
  await recordInstitutionRelation(db, { subjectId: brain, kind: "merged_into", objectId: gdm, validFrom: "2023-04-20", source: "seed" });
  const uva = await seedInstitution(db, "university-of-amsterdam", { name: "University of Amsterdam" });
  const uoft = await seedInstitution(db, "university-of-toronto", { name: "University of Toronto" });
  const openai = await seedInstitution(db, "openai", { name: "OpenAI" });
  for (const [raw, id] of [["University of Amsterdam", uva], ["University of Toronto", uoft], ["OpenAI", openai], ["Google Brain", brain]] as const) await seedAlias(db, raw, id);
  const kingma = await seedAuthorRow(db, "diederik-p-kingma", { name: "Diederik P. Kingma" });
  const ba = await seedAuthorRow(db, "jimmy-ba", { name: "Jimmy Ba" });
  await db.update(authors).set({ s2AuthorId: "1726807" }).where(eq(authors.id, kingma)); // S2 id가 있는 저자 — 이름으로만 이어진 행이 아니다
  await db.update(authors).set({ s2AuthorId: "2503659" }).where(eq(authors.id, ba));
  const adam = await seedPaper(db, { title: "Adam: A Method for Stochastic Optimization", date: "2014-12-22" });
  const sde = await seedPaper(db, { title: "Score-Based Generative Modeling through Stochastic Differential Equations", date: "2020-11-26" });
  await db.update(papers).set({ arxivId: "1412.6980", printedAffiliations: v1([aff("University of Amsterdam", [0]), aff("University of Toronto", [1])], "2014-12-22") })
    .where(eq(papers.id, adam));
  await db.update(papers).set({ printedAffiliations: v1([aff("Google Brain", [2])], "2020-11-26") }).where(eq(papers.id, sde));
  await linkAuthor(db, adam, kingma, 0, "University of Amsterdam");
  await linkAuthor(db, adam, ba, 1, "University of Toronto");
  await linkAuthor(db, sde, kingma, 2, "Google Brain");
  let vdm: string | null = null;
  if (opts.secondBrain) {
    vdm = await seedPaper(db, { title: "Variational Diffusion Models", date: "2021-07-01" });
    await db.update(papers).set({ printedAffiliations: v1([aff("Google Brain", [0])], "2021-07-01") }).where(eq(papers.id, vdm));
    await linkAuthor(db, vdm, kingma, 0, "Google Brain");
  }
  await rebuildPaperInstitutions(db);
  await replacePaperObservations(db, adam, [{
    authorId: kingma, raw: "OpenAI", validFrom: "2017-01-30", source: "paper_version", paperId: adam, paperVersion: "v9",
    evidence: { kind: "affiliation", unit: null, printed: "University of Amsterdam, OpenAI", samePage: ["University of Amsterdam", "OpenAI"] },
  }]);
  return { google, gdm, brain, uva, uoft, openai, kingma, ba, adam, sde, vdm };
}

/** Shazeer 꼴 — Google Brain 논문 둘 + 저자 검증 OpenAI(2026-09-20 — 사유만, 논문 근거 없음). */
async function shazeerStage(db: TestDb, s: Awaited<ReturnType<typeof kingmaStage>>) {
  const shazeer = await seedAuthorRow(db, "noam-shazeer", { name: "Noam Shazeer" });
  await db.update(authors).set({ s2AuthorId: "1846258" }).where(eq(authors.id, shazeer));
  const attention = await seedPaper(db, { title: "Attention Is All You Need", date: "2017-06-12" });
  const sw = await seedPaper(db, { title: "Switch Transformers", date: "2021-01-11" });
  for (const [p, d] of [[attention, "2017-06-12"], [sw, "2021-01-11"]] as const) {
    await db.update(papers).set({ printedAffiliations: v1([aff("Google Brain", [0])], d) }).where(eq(papers.id, p));
    await linkAuthor(db, p, shazeer, 0, "Google Brain");
  }
  await rebuildPaperInstitutions(db);
  await addAuthorObservations(db, [{ authorId: shazeer, raw: "OpenAI", validFrom: "2026-09-20", source: "author_verify", evidence: { reason: "S2 목록 6/6 일치 — 동일 인물" } }]);
  return { shazeer, attention, sw, openai: s.openai };
}

describe("자리 — Kingma(Adam v1 · v9 함께 적힘 · 2020 Google Brain)", () => {
  it("자리 둘: University of Amsterdam(2014-12 논문 ~ 2017-01 개정판, OpenAI 함께 적힘) · Google Brain(그때 이름 — 2023-04-20부터 Google DeepMind, 계열 Google)", async () => {
    const db = await createTestDb();
    const s = await kingmaStage(db);
    const book = await loadPositionsBook(db, { checks: true });
    const k = book.byId.get(s.kingma)!;
    expect(k.runs.map((r) => ({
      id: r.id, institutionId: r.institutionId, thenId: r.thenId, familyId: r.familyId, firstSeen: r.firstSeen, lastSeen: r.lastSeen,
      names: r.names.map((n) => [n.thenId, n.now]), asOfOnly: r.asOfOnly, ambiguousPerson: r.ambiguousPerson,
      coListed: r.coListedWith.map((c) => [c.institutionId, c.thenId, c.familyId, c.firstSeen, c.evidence.map((e) => [e.paperId, e.version, e.printed])]),
      evidence: r.evidence.map((e) => [e.kind, e.date, e.paperId, e.version]),
    }))).toEqual([
      {
        id: s.uva, institutionId: s.uva, thenId: s.uva, familyId: s.uva,
        firstSeen: { date: "2014-12-22", kind: "paper" }, lastSeen: { date: "2017-01-30", kind: "version" },
        names: [[s.uva, null]], asOfOnly: false, ambiguousPerson: false,
        coListed: [[s.openai, s.openai, s.openai, { date: "2017-01-30", kind: "version" }, [[s.adam, "v9", "University of Amsterdam, OpenAI"]]]],
        evidence: [["paper", "2014-12-22", s.adam, null], ["version", "2017-01-30", s.adam, "v9"]],
      },
      {
        id: s.gdm, institutionId: s.gdm, thenId: s.brain, familyId: s.google,
        firstSeen: { date: "2020-11-26", kind: "paper" }, lastSeen: { date: "2020-11-26", kind: "paper" },
        names: [[s.brain, { id: s.gdm, since: "2023-04-20" }]], asOfOnly: false, ambiguousPerson: false,
        coListed: [], evidence: [["paper", "2020-11-26", s.sde, null]],
      },
    ]);
    // 옮김 하나 — 사이 = Amsterdam의 마지막 근거(2017-01 개정판)와 Google Brain의 첫 근거(2020-11 논문) · 해 2020 · 함께 적힌 OpenAI는 옮김이 아니다
    const brief = (t: (typeof k.transitions)[number]) => [t.from.id, t.to.id, t.after, t.before, t.year, t.asOfOnly, t.sameFamily, t.coListed];
    expect(k.transitions.map(brief)).toEqual([
      [s.uva, s.gdm, { date: "2017-01-30", kind: "version" }, { date: "2020-11-26", kind: "paper" }, "2020", false, false, false],
    ]);
    expect(k.familyTransitions.map(brief)).toEqual([
      [s.uva, s.google, { date: "2017-01-30", kind: "version" }, { date: "2020-11-26", kind: "paper" }, "2020", false, false, false],
    ]);
    expect(k.familyRuns[1].names.map((n) => n.thenId)).toEqual([s.brain]); // 계열 자리도 그때 이름을 든다
  });

  it("그때 이름 한 규칙 — 날짜 있는 흡수보다 앞선 칸만 흡수 전 이름 · 그 뒤 칸·날짜 없는 칸·날짜 없는 흡수는 흡수처", () => {
    const merges = new Map([["brain", { into: "gdm", since: "2023-04-20" }], ["nus-2", { into: "nus", since: null }], ["x", { into: "y", since: null }], ["y", { into: "z", since: "2020-01-01" }]]);
    expect(thenInstitution("brain", "2020-11-26", merges)).toBe("brain");
    expect(thenInstitution("brain", "2023", merges)).toBe("brain"); // 해만 아는 칸("2023" < "2023-04-20")은 흡수 전으로 친다
    expect(thenInstitution("brain", "2024-05-01", merges)).toBe("gdm");
    expect(thenInstitution("brain", null, merges)).toBe("gdm"); // 날짜 없는 확인 — 지금
    expect(thenInstitution("nus-2", "2015-01-01", merges)).toBe("nus"); // 같은 이름 중복 합치기 — 같은 기관의 다른 행
    expect(thenInstitution("x", "2019-01-01", merges)).toBe("y"); // 날짜 없는 칸은 지나고 날짜 있는 칸에서 멈춘다
  });
});

const PCTX = (topOf: (id: string) => string = (id) => id): PositionContext => ({ topOf, nowOf: () => null });
const cell = (authorId: string, instId: string, date: string, paperId: string, over: Partial<DatedCell> = {}): DatedCell =>
  ({ authorId, instId, date, paperId, title: `T-${paperId}`, ...over });
const person = (id: string, current: { instId: string; date: string | null; source?: "author_verify" | "user" } | null = null): ColumnAuthor => ({
  id, slug: id, name: id.toUpperCase(), currentInstId: current?.instId ?? null, currentDate: current?.date ?? null, currentRaw: current?.instId ?? null,
  currentCheck: current ? { source: current.source ?? "author_verify", observationId: `${id}-check`, reason: null, links: [], url: null, quote: null, asOf: null, confirmedAt: current.date } : null,
});

describe("확인은 as-of — 옮김의 해를 주지 않는다(해 모름 칸)", () => {
  it("도착을 확인으로만 알면 옮김의 해 = null · 확인으로만(asOfOnly) · 사이의 끝은 확인한 날 · 오간 사람 렌즈는 해마다 묶음 끝의 해 모름 칸(none)에 둔다", () => {
    const columns = buildAuthorColumns(
      [cell("leike", "oai", "2022-03-04", "instruct"), cell("ann", "oai", "2020-05-28", "gpt3"), cell("ann", "ant", "2021-12-01", "hh")],
      [person("ann"), person("leike", { instId: "ant", date: "2026-09-20" })], { tail: true },
    );
    const leike = positionsOf(columns.find((c) => c.authorId === "leike")!, PCTX());
    expect(leike.runs.map((r) => [r.id, r.asOfOnly, r.firstSeen])).toEqual([
      ["oai", false, { date: "2022-03-04", kind: "paper" }], ["ant", true, { date: "2026-09-20", kind: "check" }],
    ]);
    expect(leike.familyTransitions.map((t) => [t.year, t.asOfOnly, t.after.date, t.before])).toEqual([[null, true, "2022-03-04", { date: "2026-09-20", kind: "check" }]]);
    expect(leike.runs[1].cells[0].check).toMatchObject({ source: "author_verify", observationId: "leike-check" });
    const log = buildMoveLog({
      columns, topOf: (id) => id, onSky: new Set(["gpt3", "hh", "instruct"]), verified: new Set(),
      institutions: new Map([["oai", { name: "OpenAI", slug: "openai" }], ["ant", { name: "Anthropic", slug: "anthropic" }]]),
    });
    expect(log.groups.year.map((g) => [g.key, g.year, g.people, g.unknownYear, g.span])).toEqual([
      ["2021:openai~anthropic", "2021", 1, 0, [2020, 2021]],
      ["none:openai~anthropic", null, 1, 1, [2022, 2022]], // 확인한 날(2026)은 사이 해에도 넣지 않는다
    ]);
    expect(log.groups.pair.map((g) => [g.key, g.people, g.unknownYear, g.span])).toEqual([["openai~anthropic", 2, 1, [2020, 2022]]]);
    expect(log.moves.find((m) => m.authorSlug === "leike")).toMatchObject({ year: null, asOfOnly: true, to: { basis: "confirmed", date: "2026-09-20" } });
  });

  it("확인한 날 뒤에 다른 기관 논문이 나오면 그 논문이 마지막 자리 · 확인 다음 논문이 같은 기관이면 그 자리는 확인으로만이 아니지만 첫 근거가 확인이라 해 모름", () => {
    const cols = buildAuthorColumns(
      [cell("fay", "gr", "2019-01-01", "p1"), cell("fay", "ant", "2026-11-01", "p2"), cell("gus", "gr", "2019-01-01", "q1"), cell("gus", "oai", "2026-11-01", "q2")],
      [person("fay", { instId: "oai", date: "2026-09-01" }), person("gus", { instId: "oai", date: "2026-09-01" })], { tail: true },
    );
    const [fay, gus] = cols.map((c) => positionsOf(c, PCTX()));
    expect(fay.runs.map((r) => [r.id, r.asOfOnly])).toEqual([["gr", false], ["oai", true], ["ant", false]]);
    expect(fay.transitions.map((t) => [t.from.id, t.to.id, t.year])).toEqual([["gr", "oai", null], ["oai", "ant", "2026"]]);
    expect(gus.runs.map((r) => [r.id, r.asOfOnly, r.cells.map((c) => c.basis)])).toEqual([["gr", false, ["first_page"]], ["oai", false, ["confirmed", "first_page"]]]);
    expect(gus.transitions.map((t) => [t.year, t.asOfOnly])).toEqual([[null, false]]);
  });

  it("실DB 길(PGlite) — 저자 검증 관찰만으로 선 도착: 해 모름 · 이동(movement.ts)도 같은 해 규칙", async () => {
    const db = await createTestDb();
    const s = await kingmaStage(db);
    const z = await shazeerStage(db, s);
    const book = await loadPositionsBook(db, { checks: true });
    const sh = book.byId.get(z.shazeer)!;
    expect(sh.familyTransitions.map((t) => [t.from.id, t.to.id, t.year, t.asOfOnly, t.before])).toEqual([
      [s.google, s.openai, null, true, { date: "2026-09-20", kind: "check" }],
    ]);
    expect(sh.runs[1].evidence[0].check).toMatchObject({ source: "author_verify", reason: "S2 목록 6/6 일치 — 동일 인물" });
    const moves = await institutionMovements(db, { fold: "family", tail: true });
    expect(moves.filter((m) => m.authorId === z.shazeer).map((m) => [m.year, m.asOfOnly, m.toDate])).toEqual([[null, true, "2026-09-20"]]);
  });

  it("출처가 있는 확인(그 소속을 적은 페이지 · 문장 · 페이지 날짜)도 as-of다 — 근거에 출처를 싣고, 해는 주지 않는다", async () => {
    const db = await createTestDb();
    const s = await kingmaStage(db);
    await addAuthorObservations(db, [{
      authorId: s.ba, raw: "OpenAI", validFrom: "2026-08-01", source: "author_verify",
      evidence: { reason: "사유", url: "https://example.org/ba", quote: "Jimmy Ba is a researcher at OpenAI.", asOf: "2026-08", fetchedAt: "2026-11-16T00:00:00Z" },
    }]);
    const ba = (await loadPositionsBook(db, { checks: true })).byId.get(s.ba)!;
    expect(ba.runs[1].evidence[0].check).toMatchObject({ source: "author_verify", url: "https://example.org/ba", quote: "Jimmy Ba is a researcher at OpenAI.", asOf: "2026-08" });
    expect(ba.familyTransitions.map((t) => [t.year, t.asOfOnly, t.before])).toEqual([[null, true, { date: "2026-08-01", kind: "check" }]]);
  });
});

describe("같은 계열 옮김 — 사람 단위 화면은 빼고 산하 기관 페이지는 쓴다", () => {
  const topOf = (id: string) => ({ gr: "g", gdm: "g" } as Record<string, string>)[id] ?? id;
  const cols = () => buildAuthorColumns(
    [cell("a", "mit", "2019-01-01", "p1"), cell("a", "gr", "2020-01-01", "p2"), cell("a", "gdm", "2021-01-01", "p3"), cell("a", "oai", "2022-01-01", "p4")],
    [person("a")], { tail: true },
  );
  it("institution 단계 옮김 셋(GR → GDM은 sameFamily) · family 단계 옮김 둘(MIT → Google → OpenAI) · 계열 자리는 그때 이름 둘", () => {
    const p = positionsOf(cols()[0], PCTX(topOf));
    expect(p.transitions.map((t) => [t.from.id, t.to.id, t.sameFamily])).toEqual([["mit", "gr", false], ["gr", "gdm", true], ["gdm", "oai", false]]);
    expect(p.familyTransitions.map((t) => [t.from.id, t.to.id, t.sameFamily, t.after.date, t.before.date])).toEqual([
      ["mit", "g", false, "2019-01-01", "2020-01-01"], ["g", "oai", false, "2021-01-01", "2022-01-01"],
    ]);
    expect(p.familyRuns[1].names.map((n) => n.thenId)).toEqual(["gr", "gdm"]);
    expect(p.familyRuns[1].firstSeen.date).toBe("2020-01-01"); // 계열 자리는 두 부서를 잇는다
  });
  it("사람 수 — family: Google에 온 사람·간 사람 · 같은 계열 안은 셈 밖 / institution(산하 기관 페이지): GDM에 온 사람(GR에서)", () => {
    const p = [positionsOf(cols()[0], PCTX(topOf))];
    const fam = peopleAt(p, "family");
    expect([fam.get("g")!.arrived, fam.get("g")!.departed, fam.get("oai")!.arrived]).toEqual([["a"], ["a"], ["a"]]);
    expect(fam.has("gdm")).toBe(false);
    const inst = peopleAt(p, "institution");
    expect([inst.get("gdm")!.arrived, inst.get("gr")!.departed, inst.get("gr")!.arrived]).toEqual([["a"], ["a"], ["a"]]);
  });
});

describe("사람 수 — 계열마다 넷(논문에 적힘 · 온 · 간 · 지금 확인)", () => {
  it("OpenAI: 적힘(주 소속·함께 적힘 — 확인뿐인 사람 제외) · 온 사람 없음 · 간 사람(확인으로만 간 사람 포함) · 지금 확인(마지막 자리에 확인 — 확인 뒤 다른 기관 논문이면 아님)", () => {
    const topOf = (id: string) => ({ gr: "g" } as Record<string, string>)[id] ?? id;
    const columns = buildAuthorColumns([
      cell("ann", "oai", "2020-05-28", "gpt3"), cell("ann", "ant", "2021-12-01", "hh"),
      cell("bob", "oai", "2020-05-28", "gpt3"),
      cell("dan", "gr", "2019-01-01", "t5", { alongside: ["oai"] }), // 첫 쪽에 Google Research와 OpenAI가 함께 적힘
      cell("eve", "oai", "2021-07-07", "codex"),
      cell("fay", "ant", "2026-11-01", "late"),
    ], [
      person("ann"), person("bob", { instId: "ant", date: "2026-09-20" }), person("cat", { instId: "oai", date: "2026-09-21" }), person("dan"),
      person("eve", { instId: "oai", date: "2026-10-01" }), person("fay", { instId: "oai", date: "2026-09-01" }),
    ], { tail: true });
    const counts = peopleAt(columns.map((c) => positionsOf(c, PCTX(topOf))), "family");
    expect(counts.get("oai")).toEqual({
      printed: ["ann", "bob", "dan", "eve"],
      arrived: [],
      departed: ["ann", "bob", "fay"],
      confirmedNow: [{ authorId: "cat", date: "2026-09-21" }, { authorId: "eve", date: "2026-10-01" }],
    });
    expect(counts.get("ant")).toEqual({
      printed: ["ann", "fay"], arrived: ["ann", "bob", "fay"], departed: [], confirmedNow: [{ authorId: "bob", date: "2026-09-20" }],
    });
    expect(counts.get("g")!.printed).toEqual(["dan"]);
  });

  it("서재 논문 행이 없는 저자 행은 사람이 아니다 — 팀 이름 행에 남은 확인 칸이 \"지금 확인\"에 들지 않는다(저자 스펙 §17.7)", async () => {
    const db = await createTestDb();
    const s = await kingmaStage(db);
    // 팀 이름으로 만들어져 저자 검증이 지금 소속까지 적은 행 — 정리로 논문 행이 빠졌다
    const team = await seedAuthorRow(db, "example-team", { name: "Example Team" });
    await settleCurrentAffiliation(db, {
      authorId: team,
      observation: { authorId: team, raw: "OpenAI", validFrom: "2026-11-16", source: "author_verify", evidence: { url: "https://example.org/team", quote: "Example Team, OpenAI" } },
    });
    const confirmedAtOpenAI = async () => peopleAt((await loadPositionsBook(db, { checks: true })).authors, "family").get(s.openai)?.confirmedNow.map((c) => c.authorId) ?? [];
    expect((await loadPositionsBook(db, { checks: true })).byId.has(team)).toBe(false);
    expect(await confirmedAtOpenAI()).not.toContain(team);
    // 같은 행이 서재 논문에 적혀 있으면(정리 전) 그 확인이 사람으로 섰다 — 갈림은 논문 행 하나다
    await linkAuthor(db, s.adam, team, 2, null);
    expect(await confirmedAtOpenAI()).toContain(team);
  });
});

describe("동명이인 위험 — ambiguousPerson(검증기 판정 ambiguous · 흔한 이름 합침 위험)", () => {
  it("판정 ambiguous · 같은 이름 두 행(검증 전) · S2 id 없이 이름으로만 이어진 행(검증 전) → 표지 · 검증을 지난 사람·S2 id가 있는 단독 이름은 아님 · 판정 ambiguous는 뒤 자리가 없다", async () => {
    const db = await createTestDb();
    const s = await kingmaStage(db);
    const mk = async (slug: string, name: string, over: { s2?: string | null; verdict?: "confirmed" | "ambiguous" | null } = {}) => {
      const id = await seedAuthorRow(db, slug, { name });
      await db.update(authors).set({ s2AuthorId: over.s2 === undefined ? `s2-${slug}` : over.s2, identityVerdict: over.verdict ?? null }).where(eq(authors.id, id));
      await linkAuthor(db, s.adam, id, 10 + slug.length, "OpenAI");
      return id;
    };
    const amb = await mk("amb", "Amb Person", { verdict: "ambiguous" });
    const w1 = await mk("wei-wang", "Wei Wang");
    const w2 = await mk("wei-wang-2", "Wei Wang");
    const nameOnly = await mk("name-only", "Name Only", { s2: null });
    const checked = await mk("checked", "Checked Person", { s2: null, verdict: "confirmed" });
    const book = await loadPositionsBook(db, { checks: true });
    const flag = (id: string) => [book.byId.get(id)!.identity, book.byId.get(id)!.ambiguousPerson, book.byId.get(id)!.runs[0].ambiguousPerson];
    expect(flag(amb)).toEqual([{ verified: false, ambiguousVerdict: true, commonName: false }, true, true]);
    expect(flag(w1)).toEqual([{ verified: false, ambiguousVerdict: false, commonName: true }, true, true]);
    expect(flag(w2)[1]).toBe(true);
    expect(flag(nameOnly)).toEqual([{ verified: false, ambiguousVerdict: false, commonName: true }, true, true]);
    expect(flag(checked)).toEqual([{ verified: true, ambiguousVerdict: false, commonName: false }, false, false]);
    expect(flag(s.kingma)[1]).toBe(false);
    // 판정 ambiguous는 논문 도우미가 뒤 자리를 세우지 않는다(남의 사실이 붙을 수 있다 — §16.2) · 흔한 이름은 세우되 표지를 단다
    const { papers: pp } = await loadPaperPositions(db, [s.adam]);
    const byAuthor = new Map(pp.get(s.adam)!.authors.map((a) => [a.authorId, a] as const));
    expect(byAuthor.get(amb)!.ambiguousPerson).toBe(true);
    expect(laterPositionsAt(pp.get(s.adam)!.frame, book.byId.get(amb)!, book.ctx)).toEqual([]);
  });
});

describe("논문 도우미 · 기관 도우미", () => {
  it("논문 도우미(Adam) — Kingma의 이 논문 자리(Amsterdam)와 그 뒤 다른 계열: OpenAI(함께 적힘 · 2017-01 개정판 · 이 논문 자신) · Google Brain(자리 · 2020-11 논문 · 2023-04-20부터 Google DeepMind) · Ba는 없음", async () => {
    const db = await createTestDb();
    const s = await kingmaStage(db);
    const { papers: pp } = await loadPaperPositions(db, [s.adam]);
    const adam = pp.get(s.adam)!;
    expect(adam.frame).toMatchObject({ paperId: s.adam, date: { date: "2014-12-22", basis: "v1" }, skipped: null });
    const [k, b] = adam.authors;
    expect([k.authorId, k.atPaper?.institutionId, b.authorId, b.atPaper?.institutionId, b.later]).toEqual([s.kingma, s.uva, s.ba, s.uoft, []]);
    expect(k.later.map((l) => [l.kind, l.institutionId, l.thenId, l.familyId, l.now, l.firstSeen, l.asOfOnly, l.verifiedOnly, l.evidence.map((e) => [e.paperId, e.ofThisPaper, e.with])])).toEqual([
      ["coListed", s.openai, s.openai, s.openai, null, { date: "2017-01-30", kind: "version" }, false, false, [[s.adam, true, [s.uva]]]],
      ["run", s.gdm, s.brain, s.google, { id: s.gdm, since: "2023-04-20" }, { date: "2020-11-26", kind: "paper" }, false, false, [[s.sde, false, []]]],
    ]);
  });

  it("기관 도우미 — OpenAI: Adam(Kingma 함께 적힘) · Google 계열: Adam(Kingma 2020 Google Brain) · 저자 검증뿐(Shazeer)은 사람마다 한 줄(논문 둘을 품는다 · 행이 아니다)", async () => {
    const db = await createTestDb();
    const s = await kingmaStage(db);
    const z = await shazeerStage(db, s);
    const oai = await loadInstitutionBefore(db, s.openai, "family");
    expect(oai.rows.map((r) => [r.paperId, r.persons.map((p) => [p.author.id, p.later.map((l) => [l.kind, l.firstSeen.date])])])).toEqual([
      [s.adam, [[s.kingma, [["coListed", "2017-01-30"]]]]],
    ]);
    expect(oai.verifiedOnly.map((v) => [v.author.id, v.later.asOfOnly, v.later.verifiedOnly, v.later.firstSeen, v.papers.map((p) => p.paperId)])).toEqual([
      [z.shazeer, true, true, { date: "2026-09-20", kind: "check" }, [z.sw, z.attention]],
    ]);
    const g = await loadInstitutionBefore(db, s.google, "family");
    expect(g.familyWide).toBe(true);
    expect(g.rows.map((r) => [r.paperId, r.persons.map((p) => [p.author.id, p.later.map((l) => [l.thenId, l.firstSeen.date])])])).toEqual([
      [s.adam, [[s.kingma, [[s.brain, "2020-11-26"]]]]],
    ]);
    expect((await loadInstitutionBefore(db, s.uva, "direct")).rows).toEqual([]); // Amsterdam 뒤로 온 사람이 없다
  });
});

describe("회귀 핀 — 같은 사람에 같은 답(Kingma의 Adam 뒤 자리 · Shazeer의 확인)", () => {
  it("논문 도우미 · 오간 사람 렌즈 · 기관 도우미 · 유입·유출 · 사람 수 · 자리 줄 · 스포트라이트가 Kingma의 뒤 자리를 같은 기관(그때 Google Brain · 계열 Google)·같은 날(2020-11-26)·같은 해(2020)로 낸다", async () => {
    const db = await createTestDb();
    const s = await kingmaStage(db, { secondBrain: true });
    await shazeerStage(db, s);
    const book = await loadPositionsBook(db, { checks: true });
    const k = book.byId.get(s.kingma)!;
    const truth = k.familyTransitions.find((t) => t.to.familyId === s.google)!;
    expect([truth.to.thenId, truth.before.date, truth.year, truth.after.date]).toEqual([s.brain, "2020-11-26", "2020", "2017-01-30"]);

    // ① 논문 도우미(Adam)
    const { papers: pp } = await loadPaperPositions(db, [s.adam]);
    const later = pp.get(s.adam)!.authors.find((a) => a.authorId === s.kingma)!.later.find((l) => l.familyId === s.google)!;
    expect([later.thenId, later.firstSeen.date, later.run.firstSeen.date]).toEqual([truth.to.thenId, truth.before.date, truth.before.date]);

    // ② 오간 사람 렌즈(load.ts와 같은 재료 — 접기 none·확인 칸 열)
    const insts = await loadInstitutionsById(db);
    const family = institutionFamily(insts);
    const log = buildMoveLog({
      columns: await loadAuthorColumns(db, { fold: "none", tail: true }), topOf: family.topOf, onSky: new Set([s.adam, s.sde]), verified: new Set(),
      institutions: new Map([...insts.values()].map((i) => [i.id, { name: i.name, slug: i.slug }] as const)),
    });
    const lensMove = log.moves.find((m) => m.authorId === s.kingma)!;
    expect([lensMove.to.familyId, lensMove.to.thenId, lensMove.to.date, lensMove.year, lensMove.from.date]).toEqual([s.google, truth.to.thenId, truth.before.date, truth.year, truth.after.date]);
    expect(log.groups.year.find((g) => g.moves.some((i) => log.moves[i].authorId === s.kingma))!.key).toBe("2020:university-of-amsterdam~google");

    // ③ 기관 도우미(Google 계열 — 오기 전)
    const g = await loadInstitutionBefore(db, s.google, "family");
    const before = g.rows.find((r) => r.paperId === s.adam)!.persons.find((p) => p.author.id === s.kingma)!.later[0];
    expect([before.thenId, before.firstSeen.date]).toEqual([truth.to.thenId, truth.before.date]);

    // ④ 유입·유출(movement.ts flowsOf — 기관 페이지 ⑧)
    const flows = flowsOf(await institutionMovements(db, { fold: "none", tail: true }), s.uva, family);
    expect(flows.outbound.map((m) => [m.authorId, m.toId, m.toCell.thenId, m.toDate, m.year])).toEqual([[s.kingma, s.gdm, truth.to.thenId, truth.before.date, truth.year]]);

    // ⑤ 사람 수 — Kingma는 Google로 온 사람 · Amsterdam에서 간 사람(OpenAI는 함께 적힘 — 적힌 사람이지 온 사람이 아니다)
    const counts = peopleAt(book.authors, "family");
    expect([counts.get(s.google)!.arrived.includes(s.kingma), counts.get(s.uva)!.departed.includes(s.kingma)]).toEqual([true, true]);
    expect([counts.get(s.openai)!.printed.includes(s.kingma), counts.get(s.openai)!.arrived.includes(s.kingma)]).toEqual([true, false]);

    // ⑥ 자리 줄(논문 페이지 저자 블록 — §17.2 · 출처 보이기 B) — 길 = OpenAI(함께 적힘 · 2017) → Google Brain(그때 이름 · 2020) · 사람 카드의 그 줄 근거
    const block = await loadPaperAuthorBlock(db, s.adam, { state: "read", mismatch: false, refetching: false });
    const kRow = block.rows.find((r) => r.key === s.kingma)!;
    expect(kRow.trail.map((p) => [p.name, p.year, p.coListed])).toEqual([["OpenAI", "2017", true], ["Google Brain", truth.year, false]]);
    // 사람 카드의 Google Brain 줄 — 해는 truth.before(2020-11-26 논문)부터 · 근거는 가장 늦은 것(2021 논문) 한 줄 + 나머지 수
    const brainLine = kRow.card!.lines.find((l) => l.cells[0].map((sg) => sg.text).join("") === "Google Brain")!;
    expect([brainLine.cells[1].map((sg) => sg.text).join(""), brainLine.source?.quote, brainLine.source?.parts[0].text, brainLine.more]).toEqual(["2020–2021", "Google Brain", "2021년 7월 논문 ", 1]);

    // ⑦ 스포트라이트 "기관을 옮긴 저자"(확인 칸 없음 — 도착 자리 2칸) — 같은 쌍·같은 해
    const drafts: CardDraft[] = [];
    const ctx = await buildCollectCtx(db, new Date());
    for (const c of DISCOVERY_COLLECTORS.filter((c) => c.name === "author_move")) drafts.push(...(await c.collect(ctx)));
    expect(drafts.map((d) => [d.key, (d.payload as { year: string | null }).year])).toEqual([[`author_move:${s.kingma}:${s.uva}:${s.google}`, truth.year]]);
  });
});

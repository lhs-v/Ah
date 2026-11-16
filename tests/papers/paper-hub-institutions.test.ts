/**
 * 논문 허브 "기관" 레인(기관 후속 ① · 기관 스펙 §15) — paper_institutions ⋈ institutions. 흡수된 기관은 재구축이 이미 흡수처로
 * 적으므로(rebuild.ts resolveMerged — 병합 경로인 승격 apply가 같은 트랜잭션에서 재구축) 허브는 링크를 그대로 읽는다.
 * 정렬 authorCount desc → name asc. via paper_org·paper_byline 링크도 포함(authorCount 0 · 펼친 칸 한 마디가 기관 페이지 배지와 같은 근거 말로
 * 시작한다 — PAPER_INSTITUTION_VIA_LABEL). 칩에 title(호버 문구)은 없다 — 그리는 곳이 없다.
 * 원천은 논문 첫 쪽에 적힌 소속 하나(§15): 시드는 읽기 원본(papers.printed_affiliations)을 심고 저자 행(paper_authors.affiliations)은
 * 소속 읽기 잡과 같은 투영(printed-shape paperTimeNamesByPosition)으로 펼친다.
 * 칩마다 authors = 그 기관으로 접힌 이 논문 저자 · note = 그 칩을 세운 첫 쪽 원문(종류별 앞말) · profile = 칩 기관과 어긋나는 S2 프로필 ·
 * now = now_at 각주, 없으면 다른 기관의 확인된 현 소속. printed = 첫 쪽 읽기 상태(레인 아래 기준 한 마디·저자 목록 어긋남 줄의 재료) —
 * 안 읽은 논문은 첫 쪽 글이 없음(noFirstPage) · 저자 행에 지난 값이 남음(rereading) · 그 밖(unread)으로 가르고, s2Pending = S2를 다시 받기로 해 둠.
 * 저자 목록이 어긋난 읽기는 위치가 다른 사람을 가리키므로 바이라인 원문은 bylineEntries로 찾고 위치로 "지금" 각주를 짝짓지 않는다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, paperInstitutions, papers, type PrintedAffiliations, type PrintedInstitution, type PrintedKind } from "@/db/schema";
import {
  footnoteLine, loadPaperHubData, nowLine, printedBasis, printedMismatchNote, printedState, type PaperPrinted,
} from "@/app/papers/[id]/paper-hub-data";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import { paperTimeNamesByPosition, PRINTED_MIN_FIRST_PAGE, readOf } from "@/institutions/printed-shape";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "../institutions/fixture";

/** 소속 읽기 잡이 읽는 길이의 첫 쪽 글(PRINTED_MIN_FIRST_PAGE 이상) — "아직 안 읽음"이 "첫 쪽 글 없음"과 갈리게. */
const FIRST_PAGE = "x".repeat(PRINTED_MIN_FIRST_PAGE);
async function setFirstPage(db: TestDb, paperId: string, text: string | null = FIRST_PAGE): Promise<void> {
  await db.update(papers).set({ firstPage: text }).where(eq(papers.id, paperId));
}

type Read = Extract<PrintedAffiliations, { status: "read" }>;

/** 첫 쪽에 적힌 기관 하나(§15.1). */
const at = (name: string, kind: PrintedKind, printed: string, authorPositions: number[]): PrintedInstitution =>
  ({ name, unit: null, printed, kind, authorPositions });

/** 읽기 원본 — 기본은 소속을 찾았고 첫 쪽 저자와 서재 저자 목록이 같다. */
const reading = (institutions: PrintedInstitution[], over: Partial<Read> = {}): Read => ({
  v: 1, status: "read", source: "llm", readAt: "2026-11-15T00:00:00.000Z", model: null,
  hasInfo: true, authorListMatches: true, unassigned: [], institutions, ...over,
});

async function setPrinted(db: TestDb, paperId: string, v: PrintedAffiliations): Promise<void> {
  await db.update(papers).set({ printedAffiliations: v }).where(eq(papers.id, paperId));
}

/** 읽기 원본을 심고 저자 행을 소속 읽기 잡과 같은 투영으로 펼친다(위치 = authorIds 순서 · 없는 위치는 비운다). */
async function seedRead(db: TestDb, paperId: string, authorIds: string[], v: PrintedAffiliations): Promise<void> {
  await setPrinted(db, paperId, v);
  const r = readOf(v);
  const byPos = r ? paperTimeNamesByPosition(r) : new Map<number, string[]>();
  for (const [pos, id] of authorIds.entries()) {
    const names = byPos.get(pos) ?? [];
    await linkAuthor(db, paperId, id, pos, names[0] ?? null, names);
  }
}

/** 바이라인 링크(§15.2 ②) — 재구축이 이미 만들었으면 그대로 두고, 아직 없으면 심는다(이 파일은 허브의 읽기만 본다). */
async function bylineLink(db: TestDb, paperId: string, institutionId: string): Promise<void> {
  await db.insert(paperInstitutions).values({ paperId, institutionId, via: "paper_byline", authorCount: 0 }).onConflictDoNothing();
}

describe("loadPaperHubData — 기관 칩(논문 첫 쪽에 적힌 소속)", () => {
  it("authorCount desc → name asc · 흡수된 기관은 흡수처로 접혀 한 칩 · 칩에 소속 저자 수 · note = 첫 쪽 원문", async () => {
    const db = await createTestDb();
    const zeta = await seedInstitution(db, "zeta", { name: "Zeta Institute" });
    const oldZeta = await seedInstitution(db, "old-zeta", { name: "Old Zeta", mergedIntoId: zeta });
    const alpha = await seedInstitution(db, "alpha", { name: "Alpha Lab" });
    await seedAlias(db, "Zeta", zeta);
    await seedAlias(db, "Old Zeta", oldZeta);
    await seedAlias(db, "Alpha", alpha);
    const p = await seedPaper(db, { title: "P", date: "2023-01-01" });
    const a1 = await seedAuthorRow(db, "a1"); const a2 = await seedAuthorRow(db, "a2");
    const a3 = await seedAuthorRow(db, "a3"); const a4 = await seedAuthorRow(db, "a4");
    await seedRead(db, p, [a1, a2, a3, a4], reading([
      at("Alpha", "affiliation", "1Alpha", [0]),
      at("Zeta", "affiliation", "2Zeta", [1, 3]),
      at("Old Zeta", "affiliation", "3Old Zeta", [2]), // 흡수 → Zeta로 합산
    ]));
    await rebuildPaperInstitutions(db);
    const hub = await loadPaperHubData(db, p);
    const row = (id: string, slug: string, note: string) => ({ id, slug, name: slug, source: "printed", note, now: null, profile: null });
    expect(hub.institutions).toEqual([
      {
        key: zeta, slug: "zeta", name: "Zeta Institute", authorCount: 3, emptyNote: null,
        authors: [row(a2, "a2", "2Zeta"), row(a3, "a3", "3Old Zeta"), row(a4, "a4", "2Zeta")], // 흡수된 표기도 흡수처 칩의 저자 — 근거는 그 표기의 원문
      },
      {
        key: alpha, slug: "alpha", name: "Alpha Lab", authorCount: 1, emptyNote: null,
        authors: [row(a1, "a1", "1Alpha")],
      },
    ]);
    expect(hub.printed).toEqual({ state: "read", unassigned: 0, authorListMatches: true, s2Pending: false });
  });

  it("같은 authorCount는 name asc · 첫 쪽 링크가 없는 논문의 via paper_org 칩은 그대로(아직 안 읽음)", async () => {
    const db = await createTestDb();
    const b = await seedInstitution(db, "b", { name: "Beta" });
    const a = await seedInstitution(db, "a", { name: "Aleph" });
    await seedAlias(db, "Beta", b);
    await seedAlias(db, "Aleph", a);
    const p = await seedPaper(db, { title: "P", date: "2023-01-01" });
    const x = await seedAuthorRow(db, "x"); const y = await seedAuthorRow(db, "y");
    await seedRead(db, p, [x, y], reading([at("Beta", "affiliation", "1Beta", [0]), at("Aleph", "affiliation", "2Aleph", [1])]));
    const q = await seedPaper(db, { title: "Q", date: "2023-01-01", org: "Beta" });
    await setFirstPage(db, q); // 첫 쪽 글은 있다 — 소속 읽기 잡이 아직 읽지 않았다
    const z = await seedAuthorRow(db, "z");
    await linkAuthor(db, q, z, 0, null); // 첫 쪽을 아직 안 읽어 저자 소속이 비었다(§15.5 ③)
    await rebuildPaperInstitutions(db);
    expect((await loadPaperHubData(db, p)).institutions.map((i) => i.name)).toEqual(["Aleph", "Beta"]);
    const hq = await loadPaperHubData(db, q);
    expect(hq.institutions).toEqual([
      // via paper_org — 펼친 칸이 링크 근거를 기관 페이지 배지와 같은 말("논문 단위 기관")로 시작한다
      { key: b, slug: "b", name: "Beta", authorCount: 0, authors: [], emptyNote: "논문 단위 기관 · 저자 줄이 아니라 서재에 적어 둔 기관 값으로 붙었습니다" },
    ]);
    expect(hq.printed).toEqual({ state: "unread", unassigned: 0, authorListMatches: null, s2Pending: false });
  });

  it("note — 저자 칸은 원문 그대로 · 메일은 도메인만 · 팀·연구한 곳·방문은 앞말 · now_at은 근거가 아니다 · 원문을 못 찾으면 소속 이름", async () => {
    const db = await createTestDb();
    const google = await seedInstitution(db, "google", { name: "Google" });
    const pi = await seedInstitution(db, "physical-intelligence", { name: "Physical Intelligence" });
    const beta = await seedInstitution(db, "beta", { name: "Beta" });
    const gamma = await seedInstitution(db, "gamma", { name: "Gamma" });
    const delta = await seedInstitution(db, "delta", { name: "Delta" });
    const eps = await seedInstitution(db, "epsilon", { name: "Epsilon" });
    await seedAlias(db, "Google", google);
    await seedAlias(db, "Physical Intelligence", pi);
    await seedAlias(db, "Beta University", beta); // 인쇄 이름 ≠ 정본 이름 — 별칭으로 접힌다
    await seedAlias(db, "Gamma", gamma);
    await seedAlias(db, "Delta", delta);
    await seedAlias(db, "Epsilon", eps);
    const p = await seedPaper(db, { title: "P", date: "2016-09-26" });
    const x0 = await seedAuthorRow(db, "x0"); const x1 = await seedAuthorRow(db, "x1"); const x2 = await seedAuthorRow(db, "x2");
    const x3 = await seedAuthorRow(db, "x3"); const x4 = await seedAuthorRow(db, "x4");
    await seedRead(db, p, [x0, x1, x2, x3], reading([
      at("Epsilon", "now_at", "†Now at Epsilon.", [0]), // 같은 기관으로 접혀도 각주는 note에 오지 않는다(논문 당시 소속만)
      at("Epsilon", "affiliation", "1Epsilon", [0]),
      at("Google", "email_domain", "{yonghui|schuster}@google.com; qvl@Google.com.", [0, 1]),
      at("Physical Intelligence", "team", "Physical Intelligence", [1]),
      at("Beta University", "work_done_at", "†Work done at Beta.", [2]),
      at("Gamma", "visiting", "‡Visiting Gamma.", [3]),
    ]));
    await linkAuthor(db, p, x4, 4, "Delta"); // 읽기와 어긋난 저자 행(읽기에 이 위치가 없다)
    await rebuildPaperInstitutions(db);
    const chips = (await loadPaperHubData(db, p)).institutions;
    expect(chips.map((c) => [c.name, c.authors.map((a) => [a.name, a.source, a.note])])).toEqual([
      ["Google", [["x0", "printed", "메일 주소 google.com"], ["x1", "printed", "메일 주소 google.com"]]], // 주소 목록 대신 도메인 하나
      ["Beta", [["x2", "printed", "연구한 곳 †Work done at Beta."]]],
      ["Delta", [["x4", "printed", "Delta"]]],
      ["Epsilon", [["x0", "printed", "1Epsilon"]]],
      ["Gamma", [["x3", "printed", "방문 ‡Visiting Gamma."]]],
      ["Physical Intelligence", [["x1", "printed", "팀 이름 Physical Intelligence"]]],
    ]);
  });

  it("profile — S2 프로필(authors.s2_affiliations, 날짜 없음)은 칩 기관과 모기업 수준으로 어긋날 때만 원문을 잇는다 · 비면 null", async () => {
    const db = await createTestDb();
    const google = await seedInstitution(db, "google", { name: "Google" });
    const brain = await seedInstitution(db, "google-brain", { name: "Google Brain", parentId: google });
    const stanford = await seedInstitution(db, "stanford", { name: "Stanford University" });
    await seedAlias(db, "Google", google);
    await seedAlias(db, "Google Brain", brain);
    await seedAlias(db, "Stanford University", stanford);
    const p = await seedPaper(db, { title: "GNMT", date: "2016-09-26" });
    const w0 = await seedAuthorRow(db, "w0"); const w1 = await seedAuthorRow(db, "w1");
    const w2 = await seedAuthorRow(db, "w2"); const w3 = await seedAuthorRow(db, "w3");
    await db.update(authors).set({ s2Affiliations: ["Stanford University", "Some Lab"] }).where(eq(authors.id, w0)); // 다른 기관 + 원장에 없는 이름
    await db.update(authors).set({ s2Affiliations: ["Google Brain"] }).where(eq(authors.id, w1)); // 하위 조직 — 모기업 Google로 접힌다
    await db.update(authors).set({ s2Affiliations: ["Google"] }).where(eq(authors.id, w3)); // 칩이 하위 조직이어도 모기업 수준으로 견준다
    await seedRead(db, p, [w0, w1, w2, w3], reading([
      at("Google", "email_domain", "yonghui,schuster,qvl@google.com", [0, 1, 2]),
      at("Google Brain", "affiliation", "2Google Brain", [3]),
    ]));
    await rebuildPaperInstitutions(db);
    const chips = (await loadPaperHubData(db, p)).institutions;
    expect(chips.map((c) => [c.name, c.authors.map((a) => [a.name, a.profile])])).toEqual([
      ["Google", [["w0", "Stanford University, Some Lab"], ["w1", null], ["w2", null]]], // w2는 S2 프로필이 비었다
      ["Google Brain", [["w3", null]]],
    ]);
  });

  it("now — 첫 쪽 now_at 각주가 먼저 · 없으면 확인된 현 소속이 다른 모기업일 때만(확인 달) · 겸직은 두 칩에 각각", async () => {
    const db = await createTestDb();
    const gamma = await seedInstitution(db, "gamma", { name: "Gamma" });
    const gammaR = await seedInstitution(db, "gamma-research", { name: "Gamma Research", parentId: gamma });
    const beta = await seedInstitution(db, "beta", { name: "Beta" });
    await seedAlias(db, "Gamma", gamma);
    await seedAlias(db, "Gamma Research", gammaR);
    await seedAlias(db, "Beta", beta);
    const p = await seedPaper(db, { title: "P", date: "2016-01-01" });
    const x = await seedAuthorRow(db, "x", { currentAffiliation: "Gamma" });
    const y = await seedAuthorRow(db, "y", { currentAffiliation: "Gamma" });
    const z = await seedAuthorRow(db, "z", { currentAffiliation: "Gamma" });
    await db.update(authors).set({ identityCheckedAt: new Date(Date.UTC(2026, 9, 15, 12)) }).where(eq(authors.id, y));
    await seedRead(db, p, [x, y, z], reading([
      at("Gamma Research", "affiliation", "1Gamma Research", [0]),
      at("Beta", "affiliation", "2Beta", [0, 1, 2]),
      at("Google DeepMind", "now_at", "†Now at Google DeepMind.", [2]),
      at("Delta Labs", "now_at", "‡Now at Delta Labs.", [2]),
    ], { version: "v2", versionDate: "2019-05-20" }));
    await rebuildPaperInstitutions(db);
    const chips = (await loadPaperHubData(db, p)).institutions;
    // 날짜 없는 "지금"은 쓰지 않는다(사용자 결정 11-16) — 각주는 읽은 쪽의 판 날짜, 현 소속은 확인 달이 붙는다
    expect(chips.map((c) => [c.name, c.authors.map((a) => [a.name, a.now])])).toEqual([
      ["Beta", [
        ["x", "확인 기준 Gamma · 확인 날짜 없음"], // 확인 날짜가 없으면 그 사실을 적는다
        ["y", "2026년 10월 확인 기준 Gamma"],
        ["z", "2019년 5월 판 각주에 Google DeepMind, Delta Labs"], // 논문이 직접 적은 각주가 확인된 현 소속보다 먼저 — 그 판 날짜의 사실
      ]],
      ["Gamma Research", [["x", null]]], // 현 소속 Gamma와 같은 모기업 — 말하지 않는다
    ]);
    for (const c of chips) for (const a of c.authors) expect(a.now ?? "").not.toMatch(/지금|나중에/);
  });

  it("footnoteLine·nowLine(순수) — 판 날짜를 모르는 각주 · 확인 날짜는 UTC 날짜의 달", () => {
    expect(footnoteLine(["Anthropic"], "2022-03-04")).toBe("2022년 3월 판 각주에 Anthropic");
    expect(footnoteLine(["Anthropic", "ARC"], null)).toBe("첫 쪽 각주에 Anthropic, ARC · 판 날짜 없음");
    expect(nowLine("OpenAI", new Date(Date.UTC(2026, 10, 30, 23, 30)))).toBe("2026년 11월 확인 기준 OpenAI");
    expect(nowLine("OpenAI", null)).toBe("확인 기준 OpenAI · 확인 날짜 없음");
  });

  it("바이라인 칩(via paper_byline) — 저자 줄 없이 첫 쪽 원문을 말한다 · Qwen Team은 실제 표기 그대로(상위 Alibaba로 접는 것은 사람 보기·지도 몫)", async () => {
    const db = await createTestDb();
    const alibaba = await seedInstitution(db, "alibaba", { name: "Alibaba" });
    const qwen = await seedInstitution(db, "qwen-team", { name: "Qwen Team", parentId: alibaba });
    const google = await seedInstitution(db, "google", { name: "Google" });
    await seedAlias(db, "Qwen Team", qwen);
    await seedAlias(db, "Google", google);
    const p = await seedPaper(db, { title: "Qwen3 Technical Report", date: "2025-05-14" });
    const a = await seedAuthorRow(db, "a");
    await seedRead(db, p, [a], reading([at("Qwen Team", "team", "Qwen Team", [])], { authorListMatches: null })); // 첫 쪽에 저자 이름이 없다(팀 보고서)
    const q = await seedPaper(db, { title: "Gemini", date: "2023-12-19" });
    await seedRead(db, q, [], reading([at("Google", "team", "Gemini Team, Google1", [])], { authorListMatches: null }));
    const r = await seedPaper(db, { title: "R" }); // 링크는 있는데 읽기 원본에 그 원문이 없다(다시 읽기 전) — 원문 없이 말한다
    await rebuildPaperInstitutions(db);
    await bylineLink(db, p, qwen);
    await bylineLink(db, q, google);
    await bylineLink(db, r, google);
    const hp = await loadPaperHubData(db, p);
    expect(hp.institutions).toEqual([
      // 펼친 칸 한 마디는 기관 페이지 배지와 같은 근거 말("첫 쪽 바이라인")로 시작한다(PAPER_INSTITUTION_VIA_LABEL)
      { key: qwen, slug: "qwen-team", name: "Qwen Team", authorCount: 0, authors: [], emptyNote: "첫 쪽 바이라인 · 저자별 표시 없이 적힌 소속 · Qwen Team" },
    ]);
    expect(hp.printed).toEqual({ state: "read", unassigned: 0, authorListMatches: null, s2Pending: false });
    expect((await loadPaperHubData(db, q)).institutions.map((c) => [c.name, c.emptyNote])).toEqual([
      ["Google", "첫 쪽 바이라인 · 저자별 표시 없이 적힌 소속 · Gemini Team, Google1"],
    ]);
    expect((await loadPaperHubData(db, r)).institutions.map((c) => c.emptyNote)).toEqual(["첫 쪽 바이라인 · 저자별 표시 없이 적힌 소속"]);
  });

  it("저자 목록이 어긋난 읽기 — 바이라인 원문은 bylineEntries로(저자 표시가 있던 항목도) · 위치로 근거·\"지금\" 각주를 짝짓지 않는다", async () => {
    const db = await createTestDb();
    const umontreal = await seedInstitution(db, "umontreal", { name: "Université de Montréal" });
    const deepmind = await seedInstitution(db, "deepmind", { name: "DeepMind" });
    await seedAlias(db, "Université de Montréal", umontreal);
    await seedAlias(db, "DeepMind", deepmind);
    // 첫 쪽은 0번 자리에 몬트리올 소속과 now_at 각주를 적었지만 서재 저자 목록이 다른 논문의 것이다(S2가 다른 논문을 붙였을 때)
    const gan = (): Read => reading([
      at("Université de Montréal", "affiliation", "Département d'informatique, Université de Montréal", [0]),
      at("DeepMind", "now_at", "†Now at DeepMind.", [0]),
    ], { authorListMatches: false });
    // ① 정상 경로 — 잡이 저자별로 펼치지 않아(빈 지도) 저자 행이 비고, 재구축 ②가 논문 당시 항목 전부를 바이라인으로 둔다
    const p = await seedPaper(db, { title: "Generative Adversarial Nets", date: "2014-06-10" });
    const a0 = await seedAuthorRow(db, "a0");
    await seedRead(db, p, [a0], gan());
    // ② 방어 — 어긋난 읽기인데 저자 행에 소속이 남은 논문(위치가 다른 사람을 가리킨다): 근거 원문·각주를 그 위치로 끌어오지 않는다
    const q = await seedPaper(db, { title: "Q", date: "2014-06-10" });
    const b0 = await seedAuthorRow(db, "b0");
    await setPrinted(db, q, gan());
    await linkAuthor(db, q, b0, 0, "Université de Montréal");
    await rebuildPaperInstitutions(db);
    const hp = await loadPaperHubData(db, p);
    expect(hp.institutions.map((c) => [c.name, c.authors, c.emptyNote])).toEqual([
      ["Université de Montréal", [], "첫 쪽 바이라인 · 첫 쪽 저자가 서재 저자 목록과 달라 저자별로 묶지 않은 소속 · Département d'informatique, Université de Montréal"],
    ]);
    const hq = await loadPaperHubData(db, q);
    expect(hq.institutions.map((c) => [c.name, c.authors.map((a) => [a.name, a.note, a.now])])).toEqual([
      ["Université de Montréal", [["b0", "Université de Montréal", null]]], // 첫 쪽 원문·"†Now at DeepMind" 각주 없이 소속 이름 그대로
    ]);
  });

  it("printed — 첫 쪽 읽기 상태: 안 읽음 · 읽음(못 찾은 저자 수) · 표기 없음(now_at 각주만이어도) · 실패 · 저자 목록 어긋남은 칩이 없어도 싣는다", async () => {
    const db = await createTestDb();
    const unread = await seedPaper(db, { title: "U" });
    await setFirstPage(db, unread);
    const read = await seedPaper(db, { title: "R" });
    await setPrinted(db, read, reading([at("Beta", "affiliation", "1Beta", [0])], { unassigned: [2, 3, 3] }));
    const none = await seedPaper(db, { title: "N" });
    await setPrinted(db, none, reading([], { hasInfo: false }));
    const nowOnly = await seedPaper(db, { title: "O" });
    await setPrinted(db, nowOnly, reading([at("Anthropic", "now_at", "§Anthropic.", [1])]));
    const failed = await seedPaper(db, { title: "F" });
    await setPrinted(db, failed, { v: 1, status: "failed", attempts: 1, at: "2026-11-15T00:00:00.000Z", error: "답을 읽지 못함" });
    const other = await seedPaper(db, { title: "Generative Adversarial Nets" });
    await setPrinted(db, other, reading([at("Université de Montréal", "affiliation", "Université de Montréal", [0])], { authorListMatches: false }));
    const got = async (id: string) => (await loadPaperHubData(db, id)).printed;
    const off = { s2Pending: false };
    expect(await got(unread)).toEqual({ state: "unread", unassigned: 0, authorListMatches: null, ...off });
    expect(await got(read)).toEqual({ state: "read", unassigned: 2, authorListMatches: true, ...off }); // 같은 위치는 한 번
    expect(await got(none)).toEqual({ state: "noInfo", unassigned: 0, authorListMatches: true, ...off });
    expect(await got(nowOnly)).toEqual({ state: "noInfo", unassigned: 0, authorListMatches: true, ...off }); // now_at은 논문 당시 소속이 아니다
    expect(await got(failed)).toEqual({ state: "failed", unassigned: 0, authorListMatches: null, ...off });
    const gan = await loadPaperHubData(db, other);
    expect([gan.institutions, gan.printed.authorListMatches]).toEqual([[], false]); // 링크가 없어도(기관 목록에 없는 이름) 어긋남은 싣는다
  });

  it("printed — 안 읽은 논문 셋: 첫 쪽 글 없음·짧음(잡이 읽지 않는다) · 저자 행에 지난 첫 쪽 값(다시 읽는 중) · 그 밖 · s2Pending = s2_id 있고 s2_fetched_at 빔", async () => {
    const db = await createTestDb();
    const blank = await seedPaper(db, { title: "B" }); // first_page null
    const short = await seedPaper(db, { title: "S" });
    await setFirstPage(db, short, "x".repeat(PRINTED_MIN_FIRST_PAGE - 1)); // 99자 모델 카드 같은 추출 실패 쪽
    const exact = await seedPaper(db, { title: "E" });
    await setFirstPage(db, exact); // 하한 그대로는 읽는다(잡 술어 length >= 하한)
    const again = await seedPaper(db, { title: "A" });
    await setFirstPage(db, again);
    const w = await seedAuthorRow(db, "w"); const v = await seedAuthorRow(db, "v");
    await linkAuthor(db, again, w, 0, null); // 비었다
    await linkAuthor(db, again, v, 1, "Beta", ["Beta"]); // 저자 목록이 바뀌어 읽기 원본은 비워졌고 저자 행은 지난 첫 쪽 값을 옮겨 왔다
    const got = async (id: string) => (await loadPaperHubData(db, id)).printed.state;
    expect([await got(blank), await got(short), await got(exact), await got(again)]).toEqual(["noFirstPage", "noFirstPage", "unread", "rereading"]);
    // s2Pending — S2를 다시 받기로 해 두었다(어긋남을 읽은 잡이 s2_fetched_at을 비운다). id가 없으면 받을 것도 없다.
    await db.update(papers).set({ s2Id: "s2-a" }).where(eq(papers.id, exact));
    await db.update(papers).set({ s2Id: "s2-b", s2FetchedAt: new Date("2026-11-15T00:00:00Z") }).where(eq(papers.id, again));
    const pending = async (id: string) => (await loadPaperHubData(db, id)).printed.s2Pending;
    expect([await pending(blank), await pending(exact), await pending(again)]).toEqual([false, true, false]);
  });

  it("printedState(순수) — 읽기 원본이 있으면 첫 쪽 길이와 무관 · 첫 쪽이 없으면 남은 저자 값이 있어도 noFirstPage(잡이 읽지 않으니 다시 읽는 중이 아니다)", () => {
    const facts = (firstPageLength: number | null, authorsWithAffiliations = 0) => ({ firstPageLength, authorsWithAffiliations, s2Pending: false });
    expect(printedState(reading([at("Beta", "affiliation", "1Beta", [0])]), facts(null)).state).toBe("read");
    expect(printedState({ v: 1, status: "failed", attempts: 3, at: "2026-11-15T00:00:00.000Z", error: "x" }, facts(null)).state).toBe("failed");
    expect(printedState(null, facts(null, 2)).state).toBe("noFirstPage");
    expect(printedState(null, facts(PRINTED_MIN_FIRST_PAGE, 2)).state).toBe("rereading");
    expect(printedState(null, facts(PRINTED_MIN_FIRST_PAGE)).state).toBe("unread");
  });

  it("printedBasis — 레인 아래 기준 한 마디(상태마다 하나 · 못 찾은 저자 수는 읽음에서만)", () => {
    const b = (state: PaperPrinted["state"], unassigned = 0) => printedBasis({ state, unassigned, authorListMatches: null, s2Pending: false });
    expect(b("read")).toBe("논문 첫 쪽에 적힌 소속");
    expect(b("read", 2)).toBe("논문 첫 쪽에 적힌 소속 · 첫 쪽에서 소속을 못 찾은 저자 2명");
    expect(b("noInfo", 3)).toBe("첫 쪽에 소속 표기 없음");
    expect(b("unread")).toBe("첫 쪽 소속을 아직 읽지 않았습니다");
    expect(b("failed")).toBe("첫 쪽 소속을 읽지 못했습니다");
    expect(b("noFirstPage")).toBe("첫 쪽 글이 없어 소속을 읽지 않았습니다");
    expect(b("rereading")).toBe("저자 목록이 바뀌어 첫 쪽 소속을 다시 읽는 중 · 지난 첫 쪽 값");
  });

  it("printedMismatchNote — 어긋남이 읽혔을 때만 · \"S2를 다시 받는 중\"은 다시 받기로 해 둔 동안만, 아니면 서재 목록 쪽 사실", () => {
    const p = (authorListMatches: boolean | null, s2Pending: boolean): PaperPrinted => ({ state: "read", unassigned: 0, authorListMatches, s2Pending });
    expect(printedMismatchNote(p(true, true))).toBeNull();
    expect(printedMismatchNote(p(null, true))).toBeNull();
    expect(printedMismatchNote(p(false, true))).toBe("첫 쪽 저자가 서재 저자 목록과 다릅니다 · S2를 다시 받는 중");
    expect(printedMismatchNote(p(false, false))).toBe("첫 쪽 저자가 서재 저자 목록과 다릅니다 · 서재 저자 목록이 다른 논문의 것일 수 있습니다");
  });

  it("링크 0이면 빈 배열(빈 레인 생략 규칙으로 레인이 숨는다)", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, { title: "P" });
    expect((await loadPaperHubData(db, p)).institutions).toEqual([]);
  });
});

describe("논문 페이지 배선(§15.5 — 시안을 지우고 칩은 DB만 읽는다)", () => {
  it("시험값 파일·?aff= 비교 없이 hub 칩 한 벌 · 기준 한 마디 = printedBasis · 저자 목록 어긋남 한 줄 = printedMismatchNote · 히어로 기관 = display.ts 한 줄", () => {
    const dir = path.join(process.cwd(), "src", "app", "papers", "[id]");
    const page = fs.readFileSync(path.join(dir, "page.tsx"), "utf8");
    expect(fs.existsSync(path.join(dir, "printed-affiliations-prototype.ts"))).toBe(false);
    expect(page).not.toContain("printed-affiliations-prototype");
    expect(page).not.toMatch(/searchParams\.aff\b/);
    expect(page).toContain("items={hub.institutions}");
    expect(page).toContain("basis={printedBasis(hub.printed)}");
    expect(page).toContain("const mismatchNote = printedMismatchNote(hub.printed);");
    expect(page).toMatch(/\{mismatchNote && \(\s*<div[^>]*>\{mismatchNote\}<\/div>/);
    expect(page).not.toContain("S2를 다시 받는 중"); // 문구는 printedMismatchNote 한 곳(다시 받기로 해 둔 동안만)
    // 히어로 기관 = 지도·서재·팔레트와 같은 한 규칙(옛 "서재 org → 1저자 소속" 사슬 금지)
    expect(page).toContain("const org = orgLine((await loadPaperOrgs(db, [id])");
    expect(page).not.toMatch(/paper\.org\s*\?\?/);
    expect(page).not.toMatch(/first\?\.affiliation/);
  });
});

/**
 * 대화 포착 원장의 백필(2026-11-24 S2 답 · 2026-11-25 S2가 알아본 옛 행을 서재로 — src/capture/s2-backfill.ts backfillCaptureS2).
 *   ① 대상 = 아직 답이 없는 미해결 ref + S2가 이미 알아본 미해결 ref(s2_record — 0079 전의 서재 밖 논문) · arXiv·빈 ref는 묻지 않는다 · 다시 묻기 기억이 있는
 *      ref는 뒤 · limit
 *   ② DOI는 묶음 한 번("DOI:…" — 한 편씩 부르지 않는다 · 모르는 DOI = null도 답) · 묶음이 던지면 한 편씩 · 제목은 포착과 같은 대조 · 알아본 ref는 S2 id 묶음
 *      (지금의 S2 — 묶음이 던지거나 모르면 원장의 서지)
 *   ③ 셈은 쓰기 0 · 적용은 settleS2Answer(알아본 논문은 들인다: arXiv ID면 arXiv 입구 · 아니면 수집 입구(공개 PDF가 없으면 서지만 있는 논문) · 모르는 논문은
 *      답한 시각만 · 그 사이 서재에 생겼으면 S2 없이 잇는다) · 다시 돌리면 들인 ref·답을 받은 ref는 건너뛴다(S2 0회) · S2가 답하지 못하면 다시 묻기 기억 · 멈춤
 * S2는 가짜 deps(실 네트워크 0). ref·DOI는 운영 원장의 모양(ACM·IEEE DOI · 꼬리 달린 제목).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { ingestJobs, jobUnitFailures, paperCaptures, papers } from "@/db/schema";
import { backfillCaptureS2, type CaptureS2BackfillDeps } from "@/capture/s2-backfill";
import { recaptureUnitId, stripCitationTail } from "@/capture/capture";
import { countUnresolvedCaptures } from "@/capture/ledger";
import { clearUnitCooldowns } from "@/jobs/runners/cooldown";
import type { PaperMeta } from "@/ingest/semantic-scholar";
import type { CaptureS2Record } from "@/capture/vocab";
import { cmpStr } from "@/lib/cmp";

const NOW = new Date(Date.UTC(2026, 10, 24, 10, 0));
const T = (min: number) => new Date(Date.UTC(2026, 10, 1, 9, min));
const S2_429 = 'Semantic Scholar 429: {"message": "Too Many Requests."}';

function meta(p: Partial<PaperMeta> & { s2Id: string; title: string }): PaperMeta {
  return {
    abstract: null, venue: null, publicationDate: null, arxivId: null, citationCount: null, influentialCitationCount: null,
    referenceCount: null, fieldsOfStudy: [], tldr: null, doi: null, openAccessPdfUrl: null, publicationVenue: null, authors: [], ...p,
  };
}

const ACM = "10.1145/238386.238530";
const IEEE = "10.1109/VL.1996.545307";
const NOPE = "10.1000/unknown";
const TITLE = "Designing Calm Technology (Mark Weiser, John Seely Brown, 1995)";

/** 부른 기록이 남는 가짜 S2 — 묶음은 표에서, 한 편씩도 같은 표에서. */
/** 가짜 S2 제목 맞추기 — 표의 열쇠는 ref 원문이어도 된다(포착은 출처 꼬리를 뗀 제목으로 묻는다 — capture.ts identify, 2026-11-24). */
const byTitleKey = (table: Record<string, PaperMeta> | undefined, t: string): PaperMeta | null =>
  table?.[t] ?? Object.entries(table ?? {}).find(([k]) => stripCitationTail(k) === t)?.[1] ?? null;
function fakeS2(
  table: { byDoi?: Record<string, PaperMeta>; byTitle?: Record<string, PaperMeta>; byS2Id?: Record<string, PaperMeta> } = {},
  opts: { batchThrows?: boolean; titleThrows?: boolean } = {},
) {
  const calls: string[] = [];
  const deps: CaptureS2BackfillDeps = {
    s2ByDoi: async (d) => { calls.push(`doi:${d}`); return table.byDoi?.[d] ?? null; },
    s2MatchByTitle: async (t) => {
      calls.push(`title:${t}`);
      if (opts.titleThrows) throw new Error(S2_429);
      return byTitleKey(table.byTitle, t);
    },
    batch: async (ids) => {
      calls.push(`batch:${ids.join(",")}`);
      if (opts.batchThrows) throw new Error(S2_429);
      return new Map(ids.map((id) => [id, (id.startsWith("DOI:") ? table.byDoi?.[id.slice("DOI:".length)] : table.byS2Id?.[id]) ?? null] as const));
    },
  };
  return { deps, calls };
}

async function seed(): Promise<TestDb> {
  const db = await createTestDb();
  await db.insert(paperCaptures).values([
    { refRaw: ACM, resolvedBy: "none", why: "정보 시각화 역사", capturedAt: T(0) },
    { refRaw: `${ACM} `, resolvedBy: "none", why: "다른 대화에서 다시", capturedAt: T(5) }, // 같은 ref(trim)
    { refRaw: IEEE, resolvedBy: "none", why: "시각 언어", capturedAt: T(1) },
    { refRaw: NOPE, resolvedBy: "none", why: "S2도 모름", capturedAt: T(2) },
    { refRaw: TITLE, resolvedBy: "none", why: "조용한 기술", capturedAt: T(3) },
    { refRaw: "2401.00001", resolvedBy: "none", why: "arXiv 갈래(묻지 않는다)", capturedAt: T(4) },
    { refRaw: "Ignored Ref", resolvedBy: "none", why: "무시함", capturedAt: T(4), undoneAt: T(6) },
  ]);
  return db;
}
const S2_TABLE = {
  byDoi: {
    [ACM]: meta({ s2Id: "S-ACM", title: "The Information Visualizer", doi: ACM, venue: "CHI", year: 1991, openAccessPdfUrl: "https://example.org/iv.pdf" }),
    [IEEE]: meta({ s2Id: "S-IEEE", title: "The Eyes Have It", doi: IEEE, venue: "VL", year: 1996 }),
  },
  byTitle: { [TITLE]: meta({ s2Id: "S-CALM", title: "Designing Calm Technology", year: 1995 }) },
};
const rowsOf = async (db: TestDb, ref: string) => (await db.select().from(paperCaptures)).filter((r) => r.refRaw.trim() === ref);

const papersOf = async (db: TestDb) => db.select().from(papers);
const jobsOf = async (db: TestDb, paperId: string) => (await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, paperId))).map((j) => j.step);

describe("backfillCaptureS2 — 셈(기본 — 쓰기 0)", () => {
  beforeEach(() => clearUnitCooldowns());

  it("대상은 아직 답이 없는 미해결 ref · DOI는 묶음 한 번(한 편씩 안 부름) · 제목은 포착과 같은 길 · arXiv ref는 묻지 않는다", async () => {
    const db = await seed();
    const before = await db.select().from(paperCaptures);
    const { deps, calls } = fakeS2(S2_TABLE);
    const r = await backfillCaptureS2(db, deps, { now: NOW });
    expect(r).toMatchObject({
      apply: false, targets: 5, known: 0, seen: 5, skipped: 1, byKind: { doi: 3, title: 1 },
      counts: { library: 3, arxiv: 0, linked: 0, unknown: 1, failed: 0 }, batch: { asked: 3, known: 2, failed: false }, stopped: false,
    });
    expect(calls).toEqual([`batch:DOI:${ACM},DOI:${IEEE},DOI:${NOPE}`, `title:${stripCitationTail(TITLE)}`]);
    expect(r.examples.library.map((e) => e.title)).toEqual(["The Information Visualizer", "The Eyes Have It", "Designing Calm Technology"]);
    expect(await db.select().from(paperCaptures)).toEqual(before); // 쓰기 0
    expect(await papersOf(db)).toEqual([]);
  });

  it("limit = 앞에서 몇 개 ref(먼저 포착한 순) · 다시 묻기 기억이 있는 ref는 뒤로", async () => {
    const db = await seed();
    await db.insert(jobUnitFailures).values({ job: "s2", unitId: recaptureUnitId(ACM), failures: 1, lastFailedAt: T(0), lastError: S2_429 });
    const { deps, calls } = fakeS2(S2_TABLE);
    const r = await backfillCaptureS2(db, deps, { now: NOW, limit: 2 });
    expect(r).toMatchObject({ targets: 5, seen: 2, byKind: { doi: 2, title: 0 } });
    expect(calls).toEqual([`batch:DOI:${IEEE},DOI:${NOPE}`]); // ACM(기억 있음)은 맨 뒤라 앞 2개에 안 든다
  });
});

describe("backfillCaptureS2 — 적용", () => {
  beforeEach(() => clearUnitCooldowns());

  it("S2가 알아본 arXiv 밖 논문은 수집 입구로 들이고 그 ref의 미해결 행 전부를 잇는다(공개 PDF 있음 → fetch_pdf · 없음 → 서지만) · 모르는 DOI는 답한 시각만 · 무시한 행은 그대로", async () => {
    const db = await seed();
    expect(await countUnresolvedCaptures(db)).toBe(5);
    const r = await backfillCaptureS2(db, fakeS2(S2_TABLE).deps, { apply: true, now: NOW });
    expect(r.counts).toEqual({ library: 3, arxiv: 0, linked: 0, unknown: 1, failed: 0 });
    const ps = await papersOf(db);
    expect(ps.map((p) => p.s2Id).sort()).toEqual(["S-ACM", "S-CALM", "S-IEEE"]);
    expect(ps.every((p) => p.entryVia === "chat_capture" && p.entryBy === "agent" && p.arxivId == null)).toBe(true);
    const acm = ps.find((p) => p.s2Id === "S-ACM")!;
    const ieee = ps.find((p) => p.s2Id === "S-IEEE")!;
    expect([acm.noPdfReason, ieee.noPdfReason]).toEqual([null, "no_open_pdf"]);
    expect([await jobsOf(db, acm.id), await jobsOf(db, ieee.id)]).toEqual([["fetch_pdf"], ["metadata"]]);
    expect((await rowsOf(db, ACM)).map((x) => [x.paperId, x.resolvedBy])).toEqual([[acm.id, "doi"], [acm.id, "doi"]]);
    expect(acm.whyNote).toContain("정보 시각화 역사");
    expect(await rowsOf(db, NOPE)).toEqual([expect.objectContaining({ s2CheckedAt: NOW, s2Record: null, paperId: null })]);
    expect(await rowsOf(db, "Ignored Ref")).toEqual([expect.objectContaining({ s2CheckedAt: null, s2Record: null, paperId: null })]);
    expect(await countUnresolvedCaptures(db)).toBe(2); // 모르는 DOI 하나 + arXiv ref 하나
  });

  it("다시 돌리면 들인 ref·답을 받은 ref는 건너뛴다(S2 0회 — 실린 해 백필의 교훈)", async () => {
    const db = await seed();
    await backfillCaptureS2(db, fakeS2(S2_TABLE).deps, { apply: true, now: NOW });
    const again = fakeS2(S2_TABLE);
    const r = await backfillCaptureS2(db, again.deps, { apply: true, now: NOW });
    expect(r).toMatchObject({ targets: 1, seen: 1, skipped: 1 }); // 남은 것은 arXiv ref 하나(묻지 않는다)
    expect(again.calls).toEqual([]);
    expect(await papersOf(db)).toHaveLength(3);
  });

  it("S2가 arXiv ID를 주면 arXiv 입구로 만들고 그 ref의 행을 잇는다 · 그 사이 서재에 생긴 ref는 S2 없이 잇는다", async () => {
    const db = await seed();
    const [p] = await db.insert(papers).values({ kind: "uploaded", title: "The Eyes Have It", doi: IEEE }).returning();
    const table = { ...S2_TABLE, byTitle: { [TITLE]: meta({ s2Id: "S-CALM", title: "Designing Calm Technology", arxivId: "2402.00009" }) } };
    const { deps, calls } = fakeS2(table);
    const r = await backfillCaptureS2(db, deps, { apply: true, now: NOW });
    expect(r.counts).toMatchObject({ linked: 1, arxiv: 1, library: 1, unknown: 1 });
    expect(calls).toEqual([`batch:DOI:${ACM},DOI:${IEEE},DOI:${NOPE}`, `title:${stripCitationTail(TITLE)}`]);
    expect((await rowsOf(db, IEEE)).map((x) => [x.paperId, x.resolvedBy])).toEqual([[p.id, "doi"]]);
    const [created] = await db.select().from(papers).where(eq(papers.arxivId, "2402.00009"));
    expect(created).toMatchObject({ entryVia: "chat_capture", entryBy: "agent", whyNote: "조용한 기술" });
    expect((await rowsOf(db, TITLE)).map((x) => x.paperId)).toEqual([created.id]);
  });

  it("묶음이 던지면 그 DOI들은 한 편씩(같은 답) · 제목에 S2가 답하지 못하면 다시 묻기 기억(답이 없으니 다음 백필도 다시 묻는다)", async () => {
    const db = await seed();
    const { deps, calls } = fakeS2(S2_TABLE, { batchThrows: true, titleThrows: true });
    const r = await backfillCaptureS2(db, deps, { apply: true, now: NOW, log: () => {} });
    expect(r.batch).toEqual({ asked: 3, known: 0, failed: true });
    expect(r.counts).toEqual({ library: 2, arxiv: 0, linked: 0, unknown: 1, failed: 1 });
    expect(calls).toEqual([`batch:DOI:${ACM},DOI:${IEEE},DOI:${NOPE}`, `doi:${ACM}`, `doi:${IEEE}`, `doi:${NOPE}`, `title:${stripCitationTail(TITLE)}`]);
    expect(await db.select({ unitId: jobUnitFailures.unitId, failures: jobUnitFailures.failures }).from(jobUnitFailures))
      .toEqual([{ unitId: recaptureUnitId(TITLE), failures: 1 }]);
    expect(await rowsOf(db, TITLE)).toEqual([expect.objectContaining({ s2CheckedAt: null, s2Record: null, paperId: null })]);
  });

  it("다시 묻기 기억이 있던 ref도 S2가 답하면 기억을 지운다(포착·s2 회차와 같은 규칙)", async () => {
    const db = await seed();
    await db.insert(jobUnitFailures).values({ job: "s2", unitId: recaptureUnitId(ACM), failures: 2, lastFailedAt: T(0), lastError: S2_429 });
    await backfillCaptureS2(db, fakeS2(S2_TABLE).deps, { apply: true, now: NOW });
    expect(await db.select().from(jobUnitFailures)).toEqual([]);
  });

  it("회로가 멈춰도 묶음으로 받은 DOI 답은 끝까지 쓴다 — S2를 불러야 하는 ref(제목)만 다음 백필로 남긴다", async () => {
    const db = await seed();
    const { deps, calls } = fakeS2(S2_TABLE);
    let batched = false;
    const r = await backfillCaptureS2(db, {
      ...deps, batch: async (ids) => { const m = await deps.batch!(ids); batched = true; return m; }, shouldStop: () => batched,
    }, { apply: true, now: NOW });
    expect(r).toMatchObject({ stopped: true, seen: 3, counts: { library: 2, unknown: 1, failed: 0 } });
    expect(calls).toEqual([`batch:DOI:${ACM},DOI:${IEEE},DOI:${NOPE}`]); // 한 편씩 부르지 않았다
    expect((await rowsOf(db, ACM)).every((x) => x.paperId != null)).toBe(true);
    expect(await rowsOf(db, TITLE)).toEqual([expect.objectContaining({ s2CheckedAt: null, s2Record: null })]); // 제목은 다음 백필
  });

  it("recheckUnknown — S2가 모른다던 제목 ref를 꼬리를 뗀 제목으로 다시 묻는다(모르는 DOI는 다시 묻지 않는다)", async () => {
    const db = await seed();
    await backfillCaptureS2(db, fakeS2({ byDoi: S2_TABLE.byDoi }).deps, { apply: true, now: NOW }); // 제목 표가 비어 TITLE은 "모름"
    expect(await rowsOf(db, TITLE)).toEqual([expect.objectContaining({ s2Record: null, s2CheckedAt: expect.any(Date) })]);
    expect((await backfillCaptureS2(db, fakeS2(S2_TABLE).deps, { now: NOW })).targets).toBe(1); // 보통은 arXiv ref뿐(묻지 않는 갈래)
    const { deps, calls } = fakeS2(S2_TABLE);
    const r = await backfillCaptureS2(db, deps, { apply: true, now: NOW, recheckUnknown: true });
    expect(r.targets).toBe(2); // arXiv ref + 다시 묻는 제목 — 모르는 DOI(NOPE)는 빠진다
    expect(calls).toEqual([`title:${stripCitationTail(TITLE)}`]);
    expect(r.counts).toMatchObject({ library: 1, unknown: 0 });
    expect((await rowsOf(db, TITLE))[0].paperId).not.toBeNull();
  });

  it("shouldStop이 서면 남은 ref는 세지 않고 stopped", async () => {
    const db = await seed();
    const { deps } = fakeS2(S2_TABLE);
    let n = 0;
    const r = await backfillCaptureS2(db, { ...deps, shouldStop: () => n++ >= 3 }, { apply: true, now: NOW });
    expect(r.stopped).toBe(true);
    expect(r.seen).toBeLessThan(5);
  });
});

// ── 0079 — S2가 이미 알아본 옛 행(그때는 서재 밖 논문으로 원장에만 남았다)을 서재로 ─────────────────────────────────────────────
const REC = (s2Id: string, title: string, extra: Partial<CaptureS2Record> = {}): CaptureS2Record => ({
  s2Id, title, year: 2021, venue: "CHI", doi: null, openPdfUrl: null, ...extra,
});
async function seedKnown(): Promise<TestDb> {
  const db = await createTestDb();
  const ACM_REC = REC("S-ACM", "The Information Visualizer", { doi: ACM, openPdfUrl: "https://dl.acm.org/doi/pdf/10.1145/238386.238530" });
  await db.insert(paperCaptures).values([
    { refRaw: ACM, resolvedBy: "none", why: "DOI로", capturedAt: T(0), s2CheckedAt: T(0), s2Record: ACM_REC },
    { refRaw: "The Information Visualizer (Card 1991)", resolvedBy: "none", why: "제목으로", capturedAt: T(1), s2CheckedAt: T(1), s2Record: ACM_REC },
    // EarDynamic 실례 — S2 externalIds에 ArXiv가 없는데 공개 PDF가 arXiv 주소였다
    { refRaw: "EarDynamic (Wang 2021)", resolvedBy: "none", why: "귀 인증", capturedAt: T(2), s2CheckedAt: T(2), s2Record: REC("S-EAR", "EarDynamic", { openPdfUrl: "https://arxiv.org/pdf/2108.05432" }) },
    { refRaw: "Now On ArXiv (Kim 2025)", resolvedBy: "none", why: "그 사이 arXiv 판", capturedAt: T(3), s2CheckedAt: T(3), s2Record: REC("S-NEW", "Now On ArXiv") },
    { refRaw: "No Open PDF (Lee 2019)", resolvedBy: "none", why: "공개 PDF 없음", capturedAt: T(4), s2CheckedAt: T(4), s2Record: REC("S-NOPDF", "No Open PDF") },
  ]);
  return db;
}
const KNOWN_S2 = {
  byS2Id: {
    "S-ACM": meta({ s2Id: "S-ACM", title: "The Information Visualizer", doi: ACM, openAccessPdfUrl: "https://dl.acm.org/doi/pdf/10.1145/238386.238530" }),
    "S-NEW": meta({ s2Id: "S-NEW", title: "Now On ArXiv", arxivId: "2501.00011" }),
    "S-NOPDF": meta({ s2Id: "S-NOPDF", title: "No Open PDF" }),
  },
};

describe("backfillCaptureS2 — S2가 이미 알아본 옛 행을 서재로(0079 — 11-25)", () => {
  beforeEach(() => clearUnitCooldowns());

  it("지금의 S2를 S2 id 묶음 한 번으로 읽어 들인다 · 같은 논문의 두 ref는 한 편 · 공개 PDF가 arXiv 주소면 arXiv 논문 · S2가 모르는 id는 원장의 서지로", async () => {
    const db = await seedKnown();
    const { deps, calls } = fakeS2(KNOWN_S2);
    const dry = await backfillCaptureS2(db, deps, { now: NOW });
    expect(dry).toMatchObject({ targets: 5, known: 5, counts: { library: 3, arxiv: 2, linked: 0, unknown: 0, failed: 0 }, fromLedger: 1 });
    expect(await papersOf(db)).toEqual([]); // 셈은 쓰기 0
    expect(calls).toEqual(["batch:S-ACM,S-EAR,S-NEW,S-NOPDF"]);
    const r = await backfillCaptureS2(db, fakeS2(KNOWN_S2).deps, { apply: true, now: NOW });
    // 같은 논문의 둘째 ref는 첫 ref가 만든 논문에 잇는다(linked) — 셈은 앞 ref가 아직 없을 때라 library로 센다
    expect(r.counts).toEqual({ library: 2, arxiv: 2, linked: 1, unknown: 0, failed: 0 });
    const ps = await papersOf(db);
    expect(ps.map((p) => [p.s2Id, p.arxivId, p.noPdfReason]).sort((a, b) => cmpStr(String(a[1] ?? a[0]), String(b[1] ?? b[0]))))
      .toEqual([["S-EAR", "2108.05432", null], ["S-NEW", "2501.00011", null], ["S-ACM", null, null], ["S-NOPDF", null, "no_open_pdf"]]); // arXiv 입구도 S2 신원을 적는다
    expect((await db.select().from(paperCaptures)).every((x) => x.paperId != null)).toBe(true);
    // 다시 돌리면 대상이 없다(들인 ref는 paper_id가 섰다)
    const again = fakeS2(KNOWN_S2);
    expect(await backfillCaptureS2(db, again.deps, { apply: true, now: NOW })).toMatchObject({ targets: 0, seen: 0 });
    expect(again.calls).toEqual([]);
  });

  it("묶음이 던지면 원장의 서지로 들인다(fromLedger) — 한 편씩 부르지 않는다 · 회로가 서도 알아본 ref는 끝까지(S2를 다시 부르지 않는다)", async () => {
    const db = await seedKnown();
    const { deps, calls } = fakeS2(KNOWN_S2, { batchThrows: true });
    const r = await backfillCaptureS2(db, { ...deps, shouldStop: () => calls.length > 0 }, { apply: true, now: NOW, log: () => {} });
    // 넷은 원장의 서지로(같은 논문의 둘째 ref는 첫 ref가 만든 논문을 로컬 제목으로 찾아 S2 없이 잇는다 — findLocal)
    expect(r).toMatchObject({ stopped: false, fromLedger: 4, batch: { failed: true }, counts: { linked: 1 } });
    expect(calls).toEqual(["batch:S-ACM,S-EAR,S-NEW,S-NOPDF"]);
    // 원장의 서지에는 S-NEW의 arXiv 판이 없다 — 수집 입구로 들어오고, 나중에 인입 metadata가 S2에서 arXiv ID를 받으면 arXiv 논문이 된다(steps.ts)
    expect((await papersOf(db)).map((p) => p.arxivId).filter((x) => x != null)).toEqual(["2108.05432"]);
    expect((await db.select().from(paperCaptures)).every((x) => x.paperId != null)).toBe(true);
  });
});

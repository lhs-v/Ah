/**
 * 대화 포착 원장의 S2 답 백필(2026-11-24 — src/capture/s2-backfill.ts backfillCaptureS2).
 *   ① 대상 = 아직 답이 없는 미해결 ref(trim 단위) · arXiv·빈 ref는 묻지 않는다 · 다시 묻기 기억이 있는 ref는 뒤 · limit
 *   ② DOI는 묶음 한 번("DOI:…" — 한 편씩 부르지 않는다 · 모르는 DOI = null도 답) · 묶음이 던지면 한 편씩 · 제목은 포착과 같은 대조
 *   ③ 셈은 쓰기 0 · 적용은 settleS2Answer(서재 밖 논문은 카드에서 회색 목록으로 · 모르는 논문은 답한 시각만 · arXiv ID면 만들고 잇는다 ·
 *      그 사이 서재에 생겼으면 S2 없이 잇는다) · 다시 돌리면 답을 받은 ref는 건너뛴다(S2 0회) · S2가 답하지 못하면 다시 묻기 기억 · 멈춤
 * S2는 가짜 deps(실 네트워크 0). ref·DOI는 운영 원장의 모양(ACM·IEEE DOI · 꼬리 달린 제목).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { jobUnitFailures, paperCaptures, papers } from "@/db/schema";
import { backfillCaptureS2, type CaptureS2BackfillDeps } from "@/capture/s2-backfill";
import { recaptureUnitId, stripCitationTail } from "@/capture/capture";
import { countUnresolvedCaptures, listOutsideCaptures } from "@/capture/ledger";
import { clearUnitCooldowns } from "@/jobs/runners/cooldown";
import type { PaperMeta } from "@/ingest/semantic-scholar";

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
function fakeS2(table: { byDoi?: Record<string, PaperMeta>; byTitle?: Record<string, PaperMeta> } = {}, opts: { batchThrows?: boolean; titleThrows?: boolean } = {}) {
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
      return new Map(ids.map((id) => [id, table.byDoi?.[id.slice("DOI:".length)] ?? null] as const));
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

describe("backfillCaptureS2 — 셈(기본 — 쓰기 0)", () => {
  beforeEach(() => clearUnitCooldowns());

  it("대상은 아직 답이 없는 미해결 ref · DOI는 묶음 한 번(한 편씩 안 부름) · 제목은 포착과 같은 길 · arXiv ref는 묻지 않는다", async () => {
    const db = await seed();
    const before = await db.select().from(paperCaptures);
    const { deps, calls } = fakeS2(S2_TABLE);
    const r = await backfillCaptureS2(db, deps, { now: NOW });
    expect(r).toMatchObject({
      apply: false, targets: 5, seen: 5, skipped: 1, byKind: { doi: 3, title: 1 },
      counts: { outside: 3, unknown: 1, resolved: 0, failed: 0 }, batch: { asked: 3, known: 2, failed: false }, stopped: false,
    });
    expect(calls).toEqual([`batch:DOI:${ACM},DOI:${IEEE},DOI:${NOPE}`, `title:${stripCitationTail(TITLE)}`]);
    expect(r.examples.outside.map((e) => e.title)).toEqual(["The Information Visualizer", "The Eyes Have It", "Designing Calm Technology"]);
    expect(await db.select().from(paperCaptures)).toEqual(before); // 쓰기 0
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

  it("서재 밖 논문은 그 ref의 미해결 행 전부에 서지 · 카드에서 회색 목록으로 · 모르는 DOI는 답한 시각만(카드 그대로) · 무시한 행은 그대로", async () => {
    const db = await seed();
    expect(await countUnresolvedCaptures(db)).toBe(5);
    const r = await backfillCaptureS2(db, fakeS2(S2_TABLE).deps, { apply: true, now: NOW });
    expect(r.counts).toEqual({ outside: 3, unknown: 1, resolved: 0, failed: 0 });
    expect((await rowsOf(db, ACM)).map((x) => [x.s2CheckedAt, x.s2Record?.s2Id])).toEqual([[NOW, "S-ACM"], [NOW, "S-ACM"]]);
    expect(await rowsOf(db, NOPE)).toEqual([expect.objectContaining({ s2CheckedAt: NOW, s2Record: null })]);
    expect(await rowsOf(db, "Ignored Ref")).toEqual([expect.objectContaining({ s2CheckedAt: null, s2Record: null })]);
    expect(await countUnresolvedCaptures(db)).toBe(2); // 모르는 DOI 하나 + arXiv ref 하나
    expect((await listOutsideCaptures(db)).map((o) => [o.key, o.refs, o.repeats])).toEqual([["s2:S-ACM", [ACM], 2], ["s2:S-CALM", [TITLE], 1], ["s2:S-IEEE", [IEEE], 1]]);
  });

  it("다시 돌리면 답을 받은 ref는 건너뛴다(S2 0회 — 실린 해 백필의 교훈)", async () => {
    const db = await seed();
    await backfillCaptureS2(db, fakeS2(S2_TABLE).deps, { apply: true, now: NOW });
    const again = fakeS2(S2_TABLE);
    const r = await backfillCaptureS2(db, again.deps, { apply: true, now: NOW });
    expect(r).toMatchObject({ targets: 1, seen: 1, skipped: 1 }); // 남은 것은 arXiv ref 하나(묻지 않는다)
    expect(again.calls).toEqual([]);
  });

  it("S2가 arXiv ID를 주면 만들고 그 ref의 행을 잇는다 · 그 사이 서재에 생긴 ref는 S2 없이 잇는다", async () => {
    const db = await seed();
    const [p] = await db.insert(papers).values({ kind: "uploaded", title: "The Eyes Have It", doi: IEEE }).returning();
    const table = { ...S2_TABLE, byTitle: { [TITLE]: meta({ s2Id: "S-CALM", title: "Designing Calm Technology", arxivId: "2402.00009" }) } };
    const { deps, calls } = fakeS2(table);
    const r = await backfillCaptureS2(db, deps, { apply: true, now: NOW });
    expect(r.counts).toMatchObject({ resolved: 2, outside: 1, unknown: 1 });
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
    expect(r.counts).toEqual({ outside: 2, unknown: 1, resolved: 0, failed: 1 });
    expect(calls).toEqual([`batch:DOI:${ACM},DOI:${IEEE},DOI:${NOPE}`, `doi:${ACM}`, `doi:${IEEE}`, `doi:${NOPE}`, `title:${stripCitationTail(TITLE)}`]);
    expect(await db.select({ unitId: jobUnitFailures.unitId, failures: jobUnitFailures.failures }).from(jobUnitFailures))
      .toEqual([{ unitId: recaptureUnitId(TITLE), failures: 1 }]);
    expect(await rowsOf(db, TITLE)).toEqual([expect.objectContaining({ s2CheckedAt: null, s2Record: null })]);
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
    expect(r).toMatchObject({ stopped: true, seen: 3, counts: { outside: 2, unknown: 1, resolved: 0, failed: 0 } });
    expect(calls).toEqual([`batch:DOI:${ACM},DOI:${IEEE},DOI:${NOPE}`]); // 한 편씩 부르지 않았다
    expect((await rowsOf(db, ACM)).every((x) => x.s2Record != null)).toBe(true);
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
    expect(r.counts).toMatchObject({ outside: 1, unknown: 0 });
    expect((await rowsOf(db, TITLE))[0].s2Record).toMatchObject({ s2Id: "S-CALM", title: "Designing Calm Technology" });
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

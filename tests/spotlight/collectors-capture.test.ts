/**
 * 수집기 — 대화에서 들어온 논문(captured_from_chat, 2026-10-19 MCP 커넥터 포착 §4-6) + 그 카드의 [되돌리기] 배선.
 *   ① 최근 30일 ∧ 논문 있음 ∧ undone_at null 원장만, 논문당 한 장(최신 행 재료 · 창 안 포착 횟수 = 크기)
 *   ② 화면형에 행동 하나(되돌리기 → POST /api/capture/<최신 원장 id>/undo) — 다른 종류에는 없다
 *   ③ 되돌리기: 그 논문의 원장 전부 undone_at + map_status shelved + 카드 즉시 닫힘 → 다음 회차에도 안 나온다
 *   ④ spotlightHasWork — 성공 회차 뒤 논문에 이어진 새 포착이면 돈다(unresolved는 아니다)
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { jobRuns, paperCaptures, papers, spotlightCards } from "@/db/schema";
import { DAY_MS, buildCollectCtx } from "@/spotlight/collectors/ctx";
import { CAPTURE_LOOKBACK_DAYS, capturedFromChat } from "@/spotlight/collectors/capture";
import { filterDrafts } from "@/spotlight/filters";
import { capturedFromChatCardKey } from "@/spotlight/kinds";
import { runSpotlight, spotlightHasWork } from "@/spotlight/run";
import { loadScoredWithContext, toCardViews } from "@/spotlight/load";
import { undoCapture } from "@/capture/actions";
import type { CardDraft } from "@/spotlight/types";

const NOW = new Date(Date.UTC(2026, 9, 19, 12, 0));
const ago = (days: number) => new Date(NOW.getTime() - days * DAY_MS);

async function collect(db: TestDb): Promise<CardDraft[]> {
  return capturedFromChat.collect(await buildCollectCtx(db, NOW));
}

async function seed() {
  const db = await createTestDb();
  const [a, b, untitled, old, undone] = await db.insert(papers).values([
    { kind: "external", title: "Alpha", arxivId: "2401.00001", mapStatus: "active" },
    { kind: "external", title: "Beta", arxivId: "2401.00002" },
    { kind: "external", title: null, arxivId: "2401.00003" },
    { kind: "external", title: "Old", arxivId: "2401.00004" },
    { kind: "external", title: "Undone", arxivId: "2401.00005" },
  ]).returning();
  const rows = await db.insert(paperCaptures).values([
    { paperId: a.id, refRaw: "2401.00001", resolvedBy: "arxiv", why: "처음 다룸", surface: "app", capturedAt: ago(3) },
    { paperId: a.id, refRaw: "Alpha", resolvedBy: "title", why: "다시 다룸", surface: "code", capturedAt: ago(1) },
    { paperId: b.id, refRaw: "2401.00002", resolvedBy: "arxiv", why: "베타 이유", capturedAt: ago(2) },
    { paperId: untitled.id, refRaw: "2401.00003", resolvedBy: "arxiv", why: "막 들어옴", surface: "web", capturedAt: ago(0) },
    { paperId: old.id, refRaw: "2401.00004", resolvedBy: "arxiv", why: "오래됨", capturedAt: ago(CAPTURE_LOOKBACK_DAYS + 1) },
    { paperId: undone.id, refRaw: "2401.00005", resolvedBy: "arxiv", why: "되돌림", capturedAt: ago(1), undoneAt: ago(0) },
    { paperId: null, refRaw: "Unresolved", resolvedBy: "none", why: "못 찾음", capturedAt: ago(1) },
  ]).returning();
  return { db, a, b, untitled, rows };
}

describe("captured_from_chat 수집기", () => {
  it("최근 30일 ∧ 논문 있음 ∧ 되돌리지 않은 행만 · 논문당 한 장(최신 행 재료 · 횟수 = 크기) · 제목이 없으면 ref 원문", async () => {
    const { db, a, b, untitled, rows } = await seed();
    const ds = await collect(db);
    expect(ds.map((d) => d.subjectId).sort()).toEqual([a.id, b.id, untitled.id].sort());
    expect(ds.find((d) => d.subjectId === a.id)).toEqual(expect.objectContaining({
      key: capturedFromChatCardKey(a.id), kind: "captured_from_chat", subjectKind: "paper", href: `/papers/${a.id}`,
      payload: { title: "Alpha", why: "다시 다룸", surface: "code", capturedAt: ago(1).toISOString(), captures: 2, captureId: rows[1].id },
      occurredAt: ago(1), magnitudeRaw: 2, verify: 1, paperIds: [a.id], actor: "llm", subjectAlive: true,
    }));
    expect(ds.find((d) => d.subjectId === untitled.id)?.payload).toMatchObject({ title: "2401.00003", surface: "web", captures: 1 });
    expect(filterDrafts(ds).kept).toHaveLength(3); // actor llm — filters가 빼지 않는다
  });

  it("화면형: 대화 포착 카드만 [되돌리기](최신 원장 행 주소) — 문장은 text.ts 한 벌", async () => {
    const { db, a, rows } = await seed();
    await runSpotlight(db, { now: NOW, collectors: [capturedFromChat] });
    const { scored, visits } = await loadScoredWithContext(db, NOW);
    const views = await toCardViews(db, scored, visits);
    const va = views.find((v) => v.href === `/papers/${a.id}`)!;
    expect(va).toMatchObject({
      kind: "captured_from_chat", kindLabel: "대화에서 들어온 논문", auto: false, subject: "Alpha", payload: "“다시 다룸”",
      reason: "Code 대화 · 2026-10-18 · 2번 다룸", action: { label: "되돌리기", post: `/api/capture/${rows[1].id}/undo` },
    });
  });
});

describe("[되돌리기] — 원장 전부 · shelved · 카드 즉시 닫힘", () => {
  it("논문에 이어진 행을 되돌리면 그 논문의 원장 전부 undone_at · map_status shelved · 카드 expired · 다음 회차에도 안 나온다", async () => {
    const { db, a, rows } = await seed();
    await runSpotlight(db, { now: NOW, collectors: [capturedFromChat] });
    const key = capturedFromChatCardKey(a.id);
    expect((await db.select().from(spotlightCards).where(eq(spotlightCards.key, key)))[0].status).toBe("active");

    expect(await undoCapture(db, rows[0].id, NOW)).toEqual({ status: 200, body: { kind: "undone", paperId: a.id } });
    const ledger = await db.select().from(paperCaptures).where(eq(paperCaptures.paperId, a.id));
    expect(ledger.map((r) => r.undoneAt)).toEqual([NOW, NOW]);
    expect((await db.select().from(papers).where(eq(papers.id, a.id)))[0].mapStatus).toBe("shelved");
    expect((await db.select().from(spotlightCards).where(eq(spotlightCards.key, key)))[0].status).toBe("expired");
    expect((await collect(db)).some((d) => d.subjectId === a.id)).toBe(false);
    expect((await undoCapture(db, rows[1].id, NOW)).status).toBe(409);
  });
});

describe("spotlightHasWork — 대화 포착 원장", () => {
  it("성공 회차 뒤 논문에 이어진 새 포착이면 돈다 · unresolved 행만 있으면 쉰다", async () => {
    const db = await createTestDb();
    const start = new Date(NOW.getTime() - 3_600_000);
    await db.insert(jobRuns).values({ job: "spotlight", status: "ok", startedAt: start, finishedAt: new Date(start.getTime() + 1000) });
    await db.insert(paperCaptures).values({ paperId: null, refRaw: "x", resolvedBy: "none", why: "y", capturedAt: NOW });
    expect(await spotlightHasWork(db, NOW)).toBe(false);
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    await db.insert(paperCaptures).values({ paperId: p.id, refRaw: "P", resolvedBy: "title", why: "y", capturedAt: NOW });
    expect(await spotlightHasWork(db, NOW)).toBe(true);
  });
});

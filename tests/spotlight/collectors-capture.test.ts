/**
 * 수집기 — 대화에서 들어온 논문(captured_from_chat, 2026-10-19 MCP 커넥터 포착 §4-6 — 같은 날 사용자 결정으로 내 기록 갈래·포착 고유 요인)
 * + 그 카드의 [되돌리기] 배선.
 *   ① 최근 30일 ∧ 논문 있음 ∧ undone_at null 원장만, 논문당 한 장(최신 행 재료 · 창 안 포착 횟수 = 크기)
 *   ② 준비도: 정리 노트 없음(paper_notes 행 없음 ∨ status ≠ ready) → demote 0.6 · noteReady false / 있음 → 낮춤 없음 · true ·
 *      준비 여부가 키에 들어 준비되면 새 카드(옛 pending 카드는 expired)
 *   ③ 열어 보면 닫힘: 논문 방문이 1 이상이면 초안 없음 → 다음 회차에 카드가 닫힌다
 *   ④ 화면형에 행동 하나(되돌리기 → POST /api/capture/<최신 원장 id>/undo) — 다른 종류에는 없다
 *   ⑤ 되돌리기: 그 논문의 원장 전부 undone_at + map_status shelved + 카드 즉시 닫힘 → 다음 회차에도 안 나온다
 *   ⑥ spotlightHasWork — 성공 회차 뒤 논문에 이어진 새 포착이면 돈다(unresolved는 아니다)
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { jobRuns, paperCaptures, paperNotes, papers, spotlightCards } from "@/db/schema";
import { DAY_MS, buildCollectCtx } from "@/spotlight/collectors/ctx";
import { CAPTURE_LOOKBACK_DAYS, CAPTURE_NOT_READY_DEMOTE, capturedFromChat } from "@/spotlight/collectors/capture";
import { filterDrafts } from "@/spotlight/filters";
import { capturedFromChatCardKey, capturedFromChatCardKeys } from "@/spotlight/kinds";
import { runSpotlight, spotlightHasWork } from "@/spotlight/run";
import { loadScoredWithContext, toCardViews } from "@/spotlight/load";
import { bumpVisit } from "@/spotlight/store";
import { undoCapture } from "@/capture/actions";
import type { CardDraft } from "@/spotlight/types";

const NOW = new Date(Date.UTC(2026, 9, 19, 12, 0));
const ago = (days: number) => new Date(NOW.getTime() - days * DAY_MS);

async function collect(db: TestDb, now: Date = NOW): Promise<CardDraft[]> {
  return capturedFromChat.collect(await buildCollectCtx(db, now));
}

/** 정리 노트 한 행(재료는 수집기가 보지 않는다 — 행의 존재만). */
const note = (paperId: string) =>
  ({ paperId, sections: {}, signals: {}, contextSnapshot: {}, model: "m", promptVersion: "v", sourceHash: `h-${paperId}` });

const cardByKey = async (db: TestDb, key: string) => (await db.select().from(spotlightCards).where(eq(spotlightCards.key, key)))[0];

async function seed() {
  const db = await createTestDb();
  const [a, b, untitled, old, undone, reviewing, opened] = await db.insert(papers).values([
    { kind: "external", title: "Alpha", arxivId: "2401.00001", mapStatus: "active", status: "ready" }, // 노트 있음 ∧ ready → 준비됨
    { kind: "external", title: "Beta", arxivId: "2401.00002" },                                        // processing · 노트 없음
    { kind: "external", title: null, arxivId: "2401.00003", status: "ready" },                         // ready지만 노트 행 없음
    { kind: "external", title: "Old", arxivId: "2401.00004" },
    { kind: "external", title: "Undone", arxivId: "2401.00005" },
    { kind: "external", title: "Reviewing", arxivId: "2401.00006", status: "needs_review" },           // 노트 행 있지만 ready 아님
    { kind: "external", title: "Opened", arxivId: "2401.00007", status: "ready" },                     // 준비됐고 이미 열어 봄
  ]).returning();
  await db.insert(paperNotes).values([note(a.id), note(reviewing.id), note(opened.id)]);
  const rows = await db.insert(paperCaptures).values([
    { paperId: a.id, refRaw: "2401.00001", resolvedBy: "arxiv", why: "처음 다룸", surface: "app", capturedAt: ago(3) },
    { paperId: a.id, refRaw: "Alpha", resolvedBy: "title", why: "다시 다룸", surface: "code", capturedAt: ago(1) },
    { paperId: b.id, refRaw: "2401.00002", resolvedBy: "arxiv", why: "베타 이유", capturedAt: ago(2) },
    { paperId: untitled.id, refRaw: "2401.00003", resolvedBy: "arxiv", why: "막 들어옴", surface: "web", capturedAt: ago(0) },
    { paperId: old.id, refRaw: "2401.00004", resolvedBy: "arxiv", why: "오래됨", capturedAt: ago(CAPTURE_LOOKBACK_DAYS + 1) },
    { paperId: undone.id, refRaw: "2401.00005", resolvedBy: "arxiv", why: "되돌림", capturedAt: ago(1), undoneAt: ago(0) },
    { paperId: null, refRaw: "Unresolved", resolvedBy: "none", why: "못 찾음", capturedAt: ago(1) },
    { paperId: reviewing.id, refRaw: "2401.00006", resolvedBy: "arxiv", why: "검토 중", capturedAt: ago(1) },
    { paperId: opened.id, refRaw: "2401.00007", resolvedBy: "arxiv", why: "열어 봄", capturedAt: ago(1) },
  ]).returning();
  await bumpVisit(db, "paper", opened.id, NOW);
  return { db, a, b, untitled, reviewing, opened, rows };
}

describe("captured_from_chat 수집기", () => {
  it("최근 30일 ∧ 논문 있음 ∧ 되돌리지 않은 ∧ 안 연 논문만 · 논문당 한 장(최신 행 재료 · 횟수 = 크기) · 제목이 없으면 ref 원문", async () => {
    const { db, a, b, untitled, reviewing, rows } = await seed();
    const ds = await collect(db);
    expect(ds.map((d) => d.subjectId).sort()).toEqual([a.id, b.id, untitled.id, reviewing.id].sort());
    const da = ds.find((d) => d.subjectId === a.id)!;
    expect(da).toEqual(expect.objectContaining({
      key: capturedFromChatCardKey(a.id, true), kind: "captured_from_chat", subjectKind: "paper", href: `/papers/${a.id}`,
      payload: {
        title: "Alpha", why: "다시 다룸", surface: "code", capturedAt: ago(1).toISOString(), captures: 2, captureId: rows[1].id, noteReady: true,
      },
      occurredAt: ago(1), magnitudeRaw: 2, verify: 1, paperIds: [a.id], actor: "llm", subjectAlive: true,
    }));
    expect("demote" in da).toBe(false); // 준비됨 — 낮춤 키 자체가 없다(factors.demote도 생기지 않는다)
    expect(ds.find((d) => d.subjectId === untitled.id)?.payload).toMatchObject({ title: "2401.00003", surface: "web", captures: 1 });
    expect(filterDrafts(ds).kept).toHaveLength(4); // actor llm — filters가 빼지 않는다
  });

  it("준비도 — 노트 행 없음(processing·ready) · 노트 행 있지만 status ≠ ready는 demote 0.6 · noteReady false · pending 키", async () => {
    const { db, b, untitled, reviewing } = await seed();
    const ds = await collect(db);
    expect(CAPTURE_NOT_READY_DEMOTE).toBe(0.6);
    for (const p of [b, untitled, reviewing]) {
      const d = ds.find((x) => x.subjectId === p.id)!;
      expect({ title: p.title, key: d.key, demote: d.demote, noteReady: (d.payload as { noteReady: boolean }).noteReady })
        .toEqual({ title: p.title, key: capturedFromChatCardKey(p.id, false), demote: 0.6, noteReady: false });
    }
    expect(capturedFromChatCardKey(b.id, false)).toBe(`captured_from_chat:${b.id}:pending`);
    expect(capturedFromChatCardKey(b.id, true)).toBe(`captured_from_chat:${b.id}:ready`);
  });

  it("노트가 준비되면 새 카드(ready 키 · 낮춤 없음) — 옛 pending 카드는 그 회차에 expired", async () => {
    const { db, b } = await seed();
    await runSpotlight(db, { now: NOW, collectors: [capturedFromChat] });
    const pending = await cardByKey(db, capturedFromChatCardKey(b.id, false));
    expect(pending).toMatchObject({ status: "active", family: "mine" });
    expect(pending.factors.demote).toBe(0.6);

    await db.insert(paperNotes).values(note(b.id));
    await db.update(papers).set({ status: "ready" }).where(eq(papers.id, b.id));
    const later = new Date(NOW.getTime() + 3_600_000);
    await runSpotlight(db, { now: later, collectors: [capturedFromChat] });
    expect((await cardByKey(db, capturedFromChatCardKey(b.id, false))).status).toBe("expired");
    const ready = await cardByKey(db, capturedFromChatCardKey(b.id, true));
    expect(ready).toMatchObject({ status: "active", family: "mine", payload: expect.objectContaining({ noteReady: true }) });
    expect(ready.factors.demote).toBeUndefined();
  });

  it("열어 보면 닫힘 — 방문이 생기면 다음 회차에 초안이 없어 카드가 expired", async () => {
    const { db, a, opened } = await seed();
    expect((await collect(db)).some((d) => d.subjectId === opened.id)).toBe(false); // 이미 연 논문은 처음부터 카드가 아니다
    await runSpotlight(db, { now: NOW, collectors: [capturedFromChat] });
    const key = capturedFromChatCardKey(a.id, true);
    expect((await cardByKey(db, key)).status).toBe("active");
    await bumpVisit(db, "paper", a.id, NOW);
    await runSpotlight(db, { now: new Date(NOW.getTime() + 3_600_000), collectors: [capturedFromChat] });
    expect((await cardByKey(db, key)).status).toBe("expired");
  });

  it("화면형: 대화 포착 카드만 [되돌리기](최신 원장 행 주소) — 문장은 text.ts 한 벌", async () => {
    const { db, a, rows } = await seed();
    await runSpotlight(db, { now: NOW, collectors: [capturedFromChat] });
    const { scored, visits } = await loadScoredWithContext(db, NOW);
    const views = await toCardViews(db, scored, visits);
    const va = views.find((v) => v.href === `/papers/${a.id}`)!;
    expect(va).toMatchObject({
      kind: "captured_from_chat", family: "mine", kindLabel: "대화에서 들어온 논문", auto: false, subject: "Alpha", payload: "“다시 다룸”",
      reason: "Code 대화 · 2026-10-18 · 2번 다룸 · 노트 준비됨", action: { label: "되돌리기", post: `/api/capture/${rows[1].id}/undo` },
    });
  });
});

describe("[되돌리기] — 원장 전부 · shelved · 카드 즉시 닫힘", () => {
  it("논문에 이어진 행을 되돌리면 그 논문의 원장 전부 undone_at · map_status shelved · 카드 expired · 다음 회차에도 안 나온다", async () => {
    const { db, a, rows } = await seed();
    await runSpotlight(db, { now: NOW, collectors: [capturedFromChat] });
    const key = capturedFromChatCardKey(a.id, true);
    expect((await cardByKey(db, key)).status).toBe("active");

    expect(await undoCapture(db, rows[0].id, NOW)).toEqual({ status: 200, body: { kind: "undone", paperId: a.id } });
    const ledger = await db.select().from(paperCaptures).where(eq(paperCaptures.paperId, a.id));
    expect(ledger.map((r) => r.undoneAt)).toEqual([NOW, NOW]);
    expect((await db.select().from(papers).where(eq(papers.id, a.id)))[0].mapStatus).toBe("shelved");
    expect((await cardByKey(db, key)).status).toBe("expired");
    expect((await collect(db)).some((d) => d.subjectId === a.id)).toBe(false);
    expect((await undoCapture(db, rows[1].id, NOW)).status).toBe(409);
  });

  it("되돌리기는 준비 전·후·옛 키(10-19 첫 판 `captured_from_chat:<id>`)를 전부 닫는다", async () => {
    const { db, b, rows } = await seed();
    const keys = capturedFromChatCardKeys(b.id);
    expect(keys).toEqual([`captured_from_chat:${b.id}:pending`, `captured_from_chat:${b.id}:ready`, `captured_from_chat:${b.id}`]);
    await runSpotlight(db, { now: NOW, collectors: [capturedFromChat] });
    const [pending] = await db.select().from(spotlightCards).where(eq(spotlightCards.key, keys[0]));
    // 옛 키 행 — 첫 판이 저장한 꼴(같은 재료, 키만 다르다)
    const { id: _id, ...legacy } = pending;
    await db.insert(spotlightCards).values({ ...legacy, key: keys[2] });
    expect(await undoCapture(db, rows[2].id, NOW)).toEqual({ status: 200, body: { kind: "undone", paperId: b.id } });
    for (const k of [keys[0], keys[2]]) expect((await cardByKey(db, k)).status).toBe("expired");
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

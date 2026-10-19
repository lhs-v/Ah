/**
 * 대화 포착 unresolved → 인박스 수집 복구 카드(2026-10-19 MCP 커넥터 포착 §4-3 · §6 "unresolved 카드").
 *   ① 덱·카운트: paper_id null ∧ undone_at null 원장 행이 여정 카드 뒤에 서고 loadInboxCounts.repair에 더해진다(되돌림·풀린 행은 아님)
 *   ② 렌더: 질문 · 꼬리표 · 제목(ref 원문) · 이유 · 출처 줄 · arXiv 검색 링크 · 입력칸 · 행동 둘(포착 재시도 강조 · 무시, 둘 다 되돌릴 수 없음)
 *   ③ 행동 본체: 재시도(형식 400 · 생성 201 · 서재에 있던 논문 200 · 두 번째 409) · 무시(그 행 undone_at → 덱에서 빠짐)
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createTestDb } from "../helpers/db";
import { paperCaptures, papers } from "@/db/schema";
import { loadRepairDeck, type CaptureRepairItem } from "@/inbox/load-repair";
import { loadInboxCounts } from "@/inbox/counts";
import { retryCapture, undoCapture } from "@/capture/actions";
import InboxStage from "@/app/inbox/inbox-stage";
import { CAPTURE_QUESTION, CAPTURE_TAG, arxivSearchHref } from "@/app/inbox/capture-card";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (el: React.ReactElement) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);

const AT = new Date(Date.UTC(2026, 9, 19, 5, 30)); // vitest TZ=UTC → "10-19 05:30"

async function seed() {
  const db = await createTestDb();
  const [rep] = await db.insert(papers).values({ title: "repair", status: "failed" }).returning();
  const [linked] = await db.insert(papers).values({ kind: "external", title: "Linked", arxivId: "2312.11805" }).returning();
  const [open, ignored, resolved] = await db.insert(paperCaptures).values([
    { refRaw: "Venue Only Paper", resolvedBy: "none", why: "학회 논문을 비교하다가", surface: "app", topic: "MoE", capturedAt: AT },
    { refRaw: "Ignored", resolvedBy: "none", why: "x", capturedAt: AT, undoneAt: AT },
    { refRaw: "2312.11805", paperId: linked.id, resolvedBy: "arxiv", why: "y", capturedAt: AT },
  ]).returning();
  return { db, rep, linked, open, ignored, resolved };
}

describe("덱·카운트", () => {
  it("unresolved(paper_id null ∧ undone_at null)만 여정 카드 뒤에 · repair 수 = 여정 + unresolved", async () => {
    const { db, rep, open } = await seed();
    const deck = await loadRepairDeck(db);
    expect(deck.items.map((c) => (c.stage === "capture" ? `capture:${c.capture.id}` : c.paper.id))).toEqual([rep.id, `capture:${open.id}`]);
    expect(deck.items[1]).toEqual({
      stage: "capture",
      capture: { id: open.id, refRaw: "Venue Only Paper", why: "학회 논문을 비교하다가", surface: "app", topic: "MoE", capturedAt: AT.toISOString() },
    });
    expect(deck.total).toBe(2);
    expect((await loadInboxCounts(db)).repair).toBe(2);
  });
});

describe("렌더", () => {
  const item: CaptureRepairItem = {
    stage: "capture",
    capture: { id: "c-1", refRaw: "Venue Only Paper", why: "학회 논문을 비교하다가", surface: "app", topic: "MoE", capturedAt: AT.toISOString() },
  };
  const html = render(<InboxStage stream="repair" items={[item]} />);

  it("질문 · 꼬리표 · 제목 · 이유 · 출처 줄", () => {
    expect(html).toContain(CAPTURE_QUESTION);
    expect(html).toContain(CAPTURE_TAG);
    expect(html).toContain("Venue Only Paper");
    expect(html).toContain("이유: 학회 논문을 비교하다가");
    expect(html).toContain("앱 대화 · 10-19 05:30 · 주제 MoE");
  });

  it("arXiv 검색 링크 · 입력칸 · 행동 둘(포착 재시도 강조 · 무시) — 둘 다 되돌릴 수 없음", () => {
    expect(html).toContain(`href="${arxivSearchHref("Venue Only Paper").replace(/&/g, "&amp;")}"`);
    expect(html).toContain('aria-label="대화 포착 arXiv ID"');
    expect(html).toMatch(/border:1px solid var\(--accent-gold\)[^>]*>포착 재시도<\/button><span[^>]*>되돌릴 수 없음/);
    expect(html).toMatch(/<button[^>]*>무시<\/button><span[^>]*>되돌릴 수 없음/);
  });
});

describe("행동 본체", () => {
  it("재시도: 형식 400 · 없는 행 404 · 새 arXiv면 201(생성 + 행 갱신 + why 채움) · 다시 누르면 409", async () => {
    const { db, open } = await seed();
    expect((await retryCapture(db, open.id, { arxivId: "not an id" })).status).toBe(400);
    expect((await retryCapture(db, "00000000-0000-0000-0000-000000000000", { arxivId: "2401.00001" })).status).toBe(404);
    const r = await retryCapture(db, open.id, { arxivId: "https://arxiv.org/abs/2401.00001v2" });
    expect(r.status).toBe(201);
    const paperId = r.body.paperId as string;
    const [row] = await db.select().from(paperCaptures).where(eq(paperCaptures.id, open.id));
    expect(row).toMatchObject({ paperId, resolvedBy: "arxiv", undoneAt: null });
    const [p] = await db.select().from(papers).where(eq(papers.id, paperId));
    // 입장 경로(0068): 대화가 데려온 논문 · 들인 손은 arXiv ID를 넣은 사람
    expect(p).toMatchObject({ arxivId: "2401.00001", whyNote: "학회 논문을 비교하다가", entryVia: "chat_capture", entryBy: "user" });
    expect((await retryCapture(db, open.id, { arxivId: "2401.00001" })).status).toBe(409);
    expect((await loadInboxCounts(db)).repair).toBe(1); // 여정 카드 하나만 남는다
  });

  it("재시도: 서재에 이미 있는 arXiv ID면 그 논문에 잇는다(200 · 생성 없음)", async () => {
    const { db, open, linked } = await seed();
    const r = await retryCapture(db, open.id, { arxivId: "2312.11805" });
    expect(r).toEqual({ status: 200, body: { paperId: linked.id, existing: true } });
    expect(await db.select().from(papers)).toHaveLength(2);
  });

  it("무시: 그 행에만 undone_at — 덱·카운트에서 빠진다 · 두 번째는 409", async () => {
    const { db, open, rep } = await seed();
    expect(await undoCapture(db, open.id, AT)).toEqual({ status: 200, body: { kind: "ignored" } });
    const deck = await loadRepairDeck(db);
    expect(deck.items.map((c) => (c.stage === "capture" ? c.capture.id : c.paper.id))).toEqual([rep.id]);
    expect((await undoCapture(db, open.id, AT)).status).toBe(409);
  });
});

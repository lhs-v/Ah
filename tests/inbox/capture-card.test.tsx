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
import OutsideLibrary, { outsideMetaParts } from "@/app/inbox/outside-library";
import { OUTSIDE_LIBRARY_ANCHOR, OUTSIDE_LIBRARY_NOTE, outsideLibraryHeading } from "@/app/inbox/outside-words";
import type { OutsideCapture } from "@/capture/ledger";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (el: React.ReactElement) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);

const AT = new Date(Date.UTC(2026, 9, 19, 5, 30)); // vitest TZ=UTC → "10-19 05:30"
const LATER = new Date(Date.UTC(2026, 9, 19, 7, 0)); // 다른 대화가 같은 ref를 다시 포착(ref 단위 — 일지 2묶음 F)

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
      capture: {
        id: open.id, refRaw: "Venue Only Paper", why: "학회 논문을 비교하다가", surface: "app", topic: "MoE", capturedAt: AT.toISOString(),
        repeats: 1, lastCapturedAt: AT.toISOString(),
      },
    });
    expect(deck.total).toBe(2);
    expect((await loadInboxCounts(db)).repair).toBe(2);
  });
});

describe("렌더", () => {
  const item: CaptureRepairItem = {
    stage: "capture",
    capture: {
      id: "c-1", refRaw: "Venue Only Paper", why: "학회 논문을 비교하다가", surface: "app", topic: "MoE", capturedAt: AT.toISOString(),
      repeats: 1, lastCapturedAt: AT.toISOString(),
    },
  };
  const html = render(<InboxStage stream="repair" items={[item]} />);

  it("ref 단위: 같은 ref를 두 번 이상 포착했으면 출처 줄에 'n번 포착'(title = 마지막 시각) · 한 번이면 없음", () => {
    expect(html).not.toContain("번 포착");
    const twice = render(<InboxStage stream="repair" items={[{ ...item, capture: { ...item.capture, repeats: 3, lastCapturedAt: LATER.toISOString() } }]} />);
    expect(twice).toMatch(/<span title="마지막 포착 10-19 07:00">(<!-- -->)? · (<!-- -->)?3(<!-- -->)?번 포착<\/span>/);
  });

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

describe("ref 단위(일지 2묶음 F — 같은 ref를 다른 대화가 다시 포착)", () => {
  /** open(05:30) + 같은 ref 재포착 둘(앞뒤 공백 달라도 같은 ref · 07:00) + 다른 ref 하나. 대표 = 가장 이른 행. */
  async function seedRepeats() {
    const s = await seed();
    const [again, again2, other] = await s.db.insert(paperCaptures).values([
      { refRaw: " Venue Only Paper ", resolvedBy: "none", why: "다른 대화에서 다시", surface: "code", capturedAt: LATER },
      { refRaw: "Venue Only Paper", resolvedBy: "none", why: "학회 논문을 비교하다가", surface: "app", capturedAt: LATER },
      { refRaw: "Another Paper", resolvedBy: "none", why: "z", capturedAt: LATER },
    ]).returning();
    return { ...s, again, again2, other };
  }

  it("덱은 ref당 한 장(대표 = 가장 이른 행 · repeats · lastCapturedAt) · 대기 수 = 서로 다른 ref 수", async () => {
    const { db, rep, open, other } = await seedRepeats();
    const deck = await loadRepairDeck(db);
    const caps = deck.items.flatMap((c) => (c.stage === "capture" ? [c.capture] : []));
    expect(caps.map((c) => [c.id, c.repeats, c.lastCapturedAt])).toEqual([
      [open.id, 3, LATER.toISOString()],
      [other.id, 1, LATER.toISOString()],
    ]);
    expect(deck.items[0]).toMatchObject({ paper: { id: rep.id } });
    expect(deck.total).toBe(3); // 여정 1 + ref 2
    expect((await loadInboxCounts(db)).repair).toBe(3);
  });

  it("재시도: 같은 ref의 unresolved 행 전부 그 논문에 잇는다(이유도 이어 쓰기 · 다른 ref는 그대로)", async () => {
    const { db, open, again, again2, other } = await seedRepeats();
    const r = await retryCapture(db, open.id, { arxivId: "2401.00001" }, LATER);
    expect(r.status).toBe(201);
    const paperId = r.body.paperId as string;
    for (const id of [open.id, again.id, again2.id]) {
      const [row] = await db.select().from(paperCaptures).where(eq(paperCaptures.id, id));
      expect(row, id).toMatchObject({ paperId, resolvedBy: "arxiv", undoneAt: null });
    }
    const [o] = await db.select().from(paperCaptures).where(eq(paperCaptures.id, other.id));
    expect(o.paperId).toBeNull();
    const [p] = await db.select().from(papers).where(eq(papers.id, paperId));
    expect(p.whyNote).toContain("학회 논문을 비교하다가");
    expect(p.whyNote).toContain("다른 대화에서 다시");
    expect(p.whyNote!.match(/학회 논문을 비교하다가/g)).toHaveLength(1); // 같은 문장은 한 번
    expect((await loadInboxCounts(db)).repair).toBe(2); // 여정 1 + 남은 ref 1
  });

  it("무시: 같은 ref의 unresolved 행 전부 undone_at — 다음 행이 카드로 다시 서지 않는다", async () => {
    const { db, open, again, again2, other } = await seedRepeats();
    expect(await undoCapture(db, open.id, AT)).toEqual({ status: 200, body: { kind: "ignored" } });
    for (const id of [open.id, again.id, again2.id]) {
      const [row] = await db.select().from(paperCaptures).where(eq(paperCaptures.id, id));
      expect(row.undoneAt, id).not.toBeNull();
    }
    const deck = await loadRepairDeck(db);
    expect(deck.items.flatMap((c) => (c.stage === "capture" ? [c.capture.id] : []))).toEqual([other.id]);
  });
});

describe("서재 밖 논문(2026-11-24 — S2가 알아봤는데 arXiv 판 없음)은 카드가 아니라 회색 기록 목록", () => {
  const RECORD = { s2Id: "S-ACM", title: "The Information Visualizer", year: 1991, venue: "CHI", doi: "10.1145/108844.108874", openPdfUrl: "https://example.org/iv.pdf" };

  it("덱·대기 수에 들지 않고 deck.outside에 선다(ref 단위 · 포착 횟수 · 가장 늦은 이유) — 카드 술어와 겹치지 않는다", async () => {
    const { db, rep, open } = await seed();
    await db.insert(paperCaptures).values([
      { refRaw: "10.1145/108844.108874", resolvedBy: "none", why: "처음", capturedAt: AT, s2CheckedAt: AT, s2Record: RECORD },
      { refRaw: "10.1145/108844.108874", resolvedBy: "none", why: "다른 대화에서 다시", capturedAt: LATER, s2CheckedAt: AT, s2Record: RECORD },
      { refRaw: "Unknown To S2", resolvedBy: "none", why: "S2도 모름", capturedAt: LATER, s2CheckedAt: AT }, // 답은 했지만 모름 — 카드
    ]);
    const deck = await loadRepairDeck(db);
    expect(deck.items.map((c) => (c.stage === "capture" ? c.capture.refRaw : c.paper.id))).toEqual([rep.id, "Venue Only Paper", "Unknown To S2"]);
    expect(deck.total).toBe(3);
    expect((await loadInboxCounts(db)).repair).toBe(3);
    expect(deck.outside).toEqual([{ key: "s2:S-ACM", refs: ["10.1145/108844.108874"], record: RECORD, repeats: 2, why: "다른 대화에서 다시", lastCapturedAt: LATER.toISOString() }]);
    expect(open.id).toBeTruthy();
  });

  const item = (extra: Partial<OutsideCapture["record"]> = {}, repeats = 2): OutsideCapture => ({
    key: "s2:S-ACM", refs: ["10.1145/108844.108874"], record: { ...RECORD, ...extra }, repeats, why: "다른 대화에서 다시", lastCapturedAt: LATER.toISOString(),
  });

  it("목록 머리(접힌 줄) · 펼친 첫 줄 · 한 줄 = 제목 / 해 · 출처 · DOI 링크 · 공개 PDF · N번 포착 / 이유(마지막 포착 시각 title)", () => {
    const html = render(<OutsideLibrary items={[item()]} />).replace(/<!-- -->/g, "");
    expect(html).toContain(`<details id="${OUTSIDE_LIBRARY_ANCHOR}"`);
    expect(html).toContain(`${outsideLibraryHeading(1)}</summary>`);
    expect(outsideLibraryHeading(1)).toBe("서재 밖 논문 — arXiv에 없는 논문(Semantic Scholar 확인) 1편 · 판단할 것 없음");
    expect(html).toContain(OUTSIDE_LIBRARY_NOTE);
    expect(OUTSIDE_LIBRARY_NOTE).toBe("서재는 arXiv 논문만 들인다. 대화에서 다룬 기록과 이유는 여기 남는다.");
    expect(html).toContain(">The Information Visualizer</div>");
    expect(html).toContain('href="https://doi.org/10.1145/108844.108874"');
    expect(html).toContain(">DOI 10.1145/108844.108874 ↗</a>");
    expect(html).toContain('href="https://example.org/iv.pdf"');
    expect(html).toContain(">공개 PDF ↗</a>");
    expect(html).toContain('title="마지막 포착 10-19 07:00">이유: 다른 대화에서 다시</div>');
    expect(outsideMetaParts(item()).map((p) => p.text)).toEqual(["1991", "CHI", "DOI 10.1145/108844.108874 ↗", "공개 PDF ↗", "2번 포착"]);
  });

  it("DOI가 없으면 Semantic Scholar 링크 · 공개 PDF·해·출처가 없으면 그 조각을 빼고 잇는다 · 한 번 포착도 적는다", () => {
    const parts = outsideMetaParts(item({ doi: null, openPdfUrl: null, year: null, venue: null }, 1));
    expect(parts).toEqual([
      { key: "s2", text: "Semantic Scholar ↗", href: "https://www.semanticscholar.org/paper/S-ACM" },
      { key: "count", text: "1번 포착" },
    ]);
  });

  it("목록이 비면 아무것도 그리지 않는다 · 카드가 없어도 수집 복구 무대 아래 목록은 선다(진행할 목록 없음 + 회색 목록)", () => {
    expect(render(<OutsideLibrary items={[]} />)).toBe("");
    const html = render(<InboxStage stream="repair" items={[]} below={<OutsideLibrary items={[item()]} />} />);
    expect(html).toContain("진행할 목록 없음");
    expect(html).toContain(outsideLibraryHeading(1));
  });
});

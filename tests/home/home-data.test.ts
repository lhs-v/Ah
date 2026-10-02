import { describe, it, expect, vi } from "vitest";
import { loadHomeData } from "@/app/home/home-data";
import { createTestDb } from "../helpers/db";
import { papers, highlights } from "@/db/schema";

describe("loadHomeData — 정리 칩 재료(여정 큐 §6.3)", () => {
  it("여정 큐와 첫 논문 카드를 싣는다(구 pendingEntry·인박스 집계는 없다)", async () => {
    const db = await createTestDb();
    // 복구 단계 1편(status needs_review → getJourneyStage 1순위) + 이미 끝난 1편.
    const [broken] = await db
      .insert(papers)
      .values({ title: "Broken Paper", status: "needs_review" })
      .returning();
    await db.insert(papers).values({
      title: "Done Paper",
      status: "ready",
      pdfPath: "/x.pdf",
      triageConfirmedAt: new Date(),
    });

    const data = await loadHomeData(db);

    expect(data.journey.items.map((i) => i.paperId)).toEqual([broken.id]);
    expect(data.journey.remaining).toBe(1);
    expect(data.journeyFirstCard?.stage).toBe("repair");
    expect(data.journeyFirstCard?.paper.id).toBe(broken.id);
    // 대체된 필드는 페이로드에서 사라진다 — 남아 있으면 New 절이 되살아날 여지가 남는다(§6.3 D8).
    expect("pendingEntry" in data).toBe(false);
    expect("inbox" in data).toBe(false);
  });

  it("여정이 비면 첫 카드는 null(홈은 '정리할 것 없음')", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({
      title: "Done Paper",
      status: "ready",
      pdfPath: "/x.pdf",
      triageConfirmedAt: new Date(),
    });

    const data = await loadHomeData(db);
    expect(data.journey.items).toEqual([]);
    expect(data.journey.remaining).toBe(0);
    expect(data.journeyFirstCard).toBeNull();
  });
});

describe("loadHomeData — 상태 줄·이어읽기 재료(2026-10-02 §1: 페이지가 논문 표를 다시 읽지 않는다)", () => {
  it("논문 수·이번 주 추가·제목 맵·최근 추가 폴백을 같은 한 번의 읽기에서 싣는다", async () => {
    const db = await createTestDb();
    const now = new Date("2026-10-02T12:00:00Z");
    const [old] = await db.insert(papers).values({ title: "Old", status: "ready", createdAt: new Date("2026-09-01T00:00:00Z") }).returning();
    const [fresh] = await db.insert(papers).values({ title: null, createdAt: new Date("2026-09-30T00:00:00Z") }).returning();

    const data = await loadHomeData(db, now);

    expect(data.total).toBe(2);
    expect(data.weekNew).toBe(1); // 7일 이내 = fresh 하나
    expect(data.titles).toEqual({ [old.id]: "Old", [fresh.id]: "(제목 인식 중)" });
    expect(data.recentFallback).toEqual({ id: fresh.id, title: "(제목 인식 중)" }); // createdAt 내림 첫 행
  });

  it("빈 서재 — 0편 · 폴백 없음", async () => {
    const db = await createTestDb();
    const data = await loadHomeData(db);
    expect(data.total).toBe(0);
    expect(data.weekNew).toBe(0);
    expect(data.titles).toEqual({});
    expect(data.recentFallback).toBeNull();
  });

  it("회고 인용 재료는 페이로드에 없다(블록과 함께 내렸다 — SP12, '내 기록' 카드가 흡수)", async () => {
    const db = await createTestDb();
    expect("highlights" in (await loadHomeData(db))).toBe(false);
  });
});

describe("loadHomeData — 읽기 큐 행의 하이라이트 수(큐 논문만 읽는다)", () => {
  const hl = (paperId: string) => ({ paperId, page: 1, position: {}, selectedText: "x" });

  it("큐에 든 논문의 하이라이트만 센다", async () => {
    const db = await createTestDb();
    const [q] = await db.insert(papers).values({ title: "Queued", queueState: "pinned" }).returning();
    const [other] = await db.insert(papers).values({ title: "Other" }).returning();
    await db.insert(highlights).values([hl(q.id), hl(q.id), hl(other.id)]);

    const data = await loadHomeData(db);
    expect(data.queue.pinned.map((r) => [r.id, r.highlights])).toEqual([[q.id, 2]]);
  });

  it("큐가 비면 하이라이트를 읽지 않는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "Not queued" }).returning();
    await db.insert(highlights).values(hl(p.id));
    // select(...).from(표)에 넘어간 표를 모은다 — 읽기 질의의 대상만 본다.
    const tables: unknown[] = [];
    const select = db.select.bind(db);
    vi.spyOn(db, "select").mockImplementation(((...args: Parameters<typeof db.select>) => {
      const b = select(...args);
      const from = b.from.bind(b);
      (b as { from: unknown }).from = (t: Parameters<typeof from>[0]) => {
        tables.push(t);
        return from(t);
      };
      return b;
    }) as typeof db.select);

    const data = await loadHomeData(db);
    expect(data.queue).toEqual({ pinned: [], later: [] });
    expect(tables).toContain(papers); // 가로채기가 실제로 걸렸다
    expect(tables).not.toContain(highlights);
  });
});

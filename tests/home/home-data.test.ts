import { describe, it, expect } from "vitest";
import { todaySeed, hashSeed, loadHomeData } from "@/app/home/home-data";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";

describe("todaySeed", () => {
  it("같은 날짜 Date는 같은 시드를 반환한다", () => {
    const a = todaySeed(new Date("2026-07-15T00:00:00"));
    const b = todaySeed(new Date("2026-07-15T23:59:59"));
    expect(a).toBe(b);
    expect(a).toBe("2026-07-15");
  });

  it("다른 날짜는 다른 시드를 반환한다", () => {
    const a = todaySeed(new Date("2026-07-15T12:00:00"));
    const b = todaySeed(new Date("2026-07-16T12:00:00"));
    expect(a).not.toBe(b);
  });
});

describe("hashSeed", () => {
  it("같은 문자열은 항상 같은 숫자를 반환한다", () => {
    expect(hashSeed("2026-07-15")).toBe(hashSeed("2026-07-15"));
  });

  it("다른 날짜 시드는 다른 해시값을 반환한다", () => {
    // FNV-1a 32bit — 연속 날짜 충돌 가능성 극히 낮음.
    expect(hashSeed("2026-07-15")).not.toBe(hashSeed("2026-07-16"));
  });

  it("고정 입력 배열에서 같은 날 → 같은 3개 선택", () => {
    const pool = ["a", "b", "c", "d", "e"];
    function pick3(seed: string) {
      const offset = hashSeed(seed) % pool.length;
      return [0, 1, 2].map((i) => pool[(offset + i) % pool.length]);
    }
    const day1a = pick3("2026-07-15");
    const day1b = pick3("2026-07-15");
    expect(day1a).toEqual(day1b);
    // 다른 날 → 다른 선택(연속 날짜는 offset이 달라 다른 3개를 반환).
    const day2 = pick3("2026-07-16");
    expect(day1a).not.toEqual(day2);
  });
});

describe("loadHomeData — 오늘의 관측 '정리' 재료(§6.3)", () => {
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

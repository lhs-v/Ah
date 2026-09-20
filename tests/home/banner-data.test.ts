/**
 * 관측 배너의 초기 값(스펙 §3.1 · H2 "배너는 자리 예약") — 컴포넌트는 값의 의미를 모르고, 지표를
 * 바꿀 때 고치는 곳은 이 로더 하나다. 그래서 여기서 잡는 것은 형태(big 하나·lines ≤3·격자 182)와
 * 초기 지표의 **창**(노트 7일·도착 182일·소식 14일)이다.
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, paperNotes, paperEvents } from "@/db/schema";
import { loadBannerData } from "@/app/home/banner-data";

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

async function seedPaper(db: Awaited<ReturnType<typeof createTestDb>>, createdAt: Date, title = "T") {
  const [p] = await db.insert(papers).values({ status: "ready", title, createdAt }).returning();
  return p;
}
async function seedNote(db: Awaited<ReturnType<typeof createTestDb>>, paperId: string, createdAt: Date) {
  await db.insert(paperNotes).values({
    paperId, sections: {}, signals: {}, contextSnapshot: {},
    model: "m", promptVersion: "v", sourceHash: `h-${paperId}`, createdAt,
  });
}

describe("loadBannerData", () => {
  it("지배 숫자는 이번 주(7일) 정리 노트 수 — 그보다 오래된 노트는 안 센다", async () => {
    const db = await createTestDb();
    const a = await seedPaper(db, daysAgo(1));
    const b = await seedPaper(db, daysAgo(2));
    const c = await seedPaper(db, daysAgo(20));
    await seedNote(db, a.id, daysAgo(1));
    await seedNote(db, b.id, daysAgo(6));
    await seedNote(db, c.id, daysAgo(10)); // 창 밖

    const banner = await loadBannerData(db);

    expect(banner.big).toEqual({ value: 2, unit: "편", label: "이번 주 정리 노트" });
    // 첫 줄의 분자는 **전 기간** 노트 수다 — 지배 숫자(이번 주)와 다른 창이라 둘이 같은 말을 하지 않는다.
    expect(banner.lines[0]).toBe("정리 노트 있는 논문 3 / 3편");
  });

  it("비어 있어도 0으로 선다(빈 껍데기가 아니라 '아직 없음'이 사실이다)", async () => {
    const db = await createTestDb();
    const banner = await loadBannerData(db);
    expect(banner.big.value).toBe(0);
    expect(banner.lines[0]).toBe("정리 노트 있는 논문 0 / 0편");
  });

  it("문장은 최대 3줄 — 0인 항목은 아예 쓰지 않는다(현행 상태줄 규약)", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, daysAgo(1));
    await db.insert(paperEvents).values({ paperId: p.id, kind: "citation_surge", title: "인용 급증" });

    const banner = await loadBannerData(db, 4);

    expect(banner.lines.length).toBeLessThanOrEqual(3);
    // 첫 줄은 상태 한 줄("논문 N편 · 이번 주 +M")과 **겹치지 않는다**(리뷰 라운드 1 Minor 8).
    expect(banner.lines[0]).toBe("정리 노트 있는 논문 0 / 1편");
    expect(banner.lines[0]).not.toContain("이번 주 +");
    expect(banner.lines).toContain("변경 소식 1건(최근 2주)");
    expect(banner.lines).toContain("정리 대기 4편");
  });

  it("소식 0건·정리 0편이면 그 줄이 없다", async () => {
    const db = await createTestDb();
    await seedPaper(db, daysAgo(30));
    const banner = await loadBannerData(db, 0);
    expect(banner.lines).toEqual(["정리 노트 있는 논문 0 / 1편"]);
  });

  it("격자는 182셀 — 도착한 날에 편수가, 노트가 붙은 날에 done이 선다", async () => {
    const db = await createTestDb();
    const a = await seedPaper(db, daysAgo(3));
    await seedPaper(db, daysAgo(3));
    await seedPaper(db, daysAgo(300)); // 창 밖 도착
    await seedNote(db, a.id, daysAgo(1));

    const banner = await loadBannerData(db);

    expect(banner.grid.weeks).toBe(26);
    expect(banner.grid.cells).toHaveLength(182);
    const total = banner.grid.cells.reduce((s, c) => s + c.n, 0);
    expect(total).toBe(2); // 창 밖 1편 제외
    const day = banner.grid.cells.find((c) => c.n === 2)!;
    // done은 **도착일** 기준이다(그날 도착분 중 노트가 붙은 편이 있는가) — 노트를 쓴 날이 아니다.
    expect(day.done).toBe(true);
    expect(banner.grid.cells.filter((c) => c.done)).toHaveLength(1);
  });
});

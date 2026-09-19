import { describe, it, expect } from "vitest";
import { todaySeed, hashSeed, loadHomeData } from "@/app/home/home-data";
import { createTestDb } from "../helpers/db";
import { classifyInbox, papers } from "@/db/schema";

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

describe("loadHomeData — 인박스 집계(nav 뱃지 SSOT 정합)", () => {
  it("인박스 집계는 여정 큐와 같은 원천이다(논문 수 — 카드 수가 아니다)", async () => {
    const db = await createTestDb();
    // 제안 카드 2장이 한 논문에서 나와도 1편이다 — 구 계산(카드 수)이면 2였다.
    const [p] = await db.insert(papers).values({
      title: "P", status: "ready", pdfPath: "/a.pdf", metaSource: "arxiv_id", triageConfirmedAt: new Date(),
    }).returning();
    await db.insert(classifyInbox).values([
      { kind: "note_concept_link", payload: { paperId: p.id, slug: "attn" }, status: "pending" },
      { kind: "note_task_link", payload: { paperId: p.id, slug: "lm" }, status: "pending" },
      { kind: "note_area_suggest", payload: { paperId: p.id, slug: "lm" }, status: "pending" }, // 여정 밖(§5e)
    ]);
    const data = await loadHomeData(db);
    expect(data.inbox.remaining).toBe(1);
  });
});

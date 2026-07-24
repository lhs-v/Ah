import { describe, it, expect } from "vitest";
import { todaySeed, hashSeed, loadHomeData } from "@/app/home/home-data";
import { createTestDb } from "../helpers/db";
import { classifyInbox } from "@/db/schema";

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

describe("loadHomeData — 분류 제안 카운트(하드닝 H — nav 뱃지 SSOT 정합)", () => {
  it("note_task_link·note_concept_link는 포함, note_area_suggest만 제외(processed 행도 제외)", async () => {
    const db = await createTestDb();
    await db.insert(classifyInbox).values([
      { kind: "unmapped_task", payload: { taskId: "t1" }, status: "pending" }, // 포함
      { kind: "note_task_link", payload: { paperId: "p1", slug: "lm" }, status: "pending" }, // 포함(H-2a)
      { kind: "note_concept_link", payload: { paperId: "p1", slug: "attn" }, status: "pending" }, // 포함(H-2a)
      { kind: "note_area_suggest", payload: { paperId: "p1", slug: "lm" }, status: "pending" }, // 제외(§5e)
      { kind: "unmapped_task", payload: { taskId: "t2" }, status: "approved" }, // 제외(처리됨)
    ]);
    const data = await loadHomeData(db);
    expect(data.inbox.classify).toBe(3);
  });
});

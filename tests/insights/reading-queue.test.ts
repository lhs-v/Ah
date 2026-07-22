/**
 * TDD: G-2c §4 — 읽기 큐 순수 정렬(orderQueue).
 *   입력: {id, queueState, createdAtMs}. 출력: 주력(pinned)·나중에(later) 두 목록,
 *   각각 createdAt 내림(최근 먼저)·동률은 id 오름 — 결정적. queueState=null은 큐 미포함.
 */
import { describe, it, expect } from "vitest";
import { orderQueue } from "@/insights/reading-queue";

const row = (id: string, queueState: "pinned" | "later" | null, createdAtMs: number) => ({
  id,
  queueState,
  createdAtMs,
});

describe("orderQueue", () => {
  it("pinned·later를 분리하고 null은 제외한다", () => {
    const q = orderQueue([row("a", "pinned", 1), row("b", "later", 2), row("c", null, 3)]);
    expect(q.pinned.map((r) => r.id)).toEqual(["a"]);
    expect(q.later.map((r) => r.id)).toEqual(["b"]);
  });

  it("각 목록은 createdAt 내림(최근 먼저)", () => {
    const q = orderQueue([row("old", "pinned", 100), row("new", "pinned", 200)]);
    expect(q.pinned.map((r) => r.id)).toEqual(["new", "old"]);
  });

  it("createdAt 동률은 id 오름 — 결정적", () => {
    const q = orderQueue([row("b", "later", 5), row("a", "later", 5)]);
    expect(q.later.map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("빈 입력은 빈 큐", () => {
    const q = orderQueue([]);
    expect(q.pinned).toEqual([]);
    expect(q.later).toEqual([]);
  });
});

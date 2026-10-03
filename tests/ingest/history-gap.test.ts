import { describe, it, expect } from "vitest";
import { dueForPoint, MIN_POINT_GAP_MS } from "@/ingest/history-gap";

const H = 3600_000;

describe("dueForPoint — 이력 점 간격(24시간, 0061)", () => {
  const now = new Date(100 * H);
  it("마지막 점이 없으면(첫 관측) 점을 남긴다", () => {
    expect(dueForPoint(null, now)).toBe(true);
    expect(dueForPoint(undefined, now)).toBe(true);
  });
  it("23시간 전 점이 있으면 남기지 않는다(수동 수확 연타)", () => {
    expect(dueForPoint(new Date(now.getTime() - 23 * H), now)).toBe(false);
  });
  it("정확히 24시간이 지났으면 남긴다(경계 포함)", () => {
    expect(MIN_POINT_GAP_MS).toBe(24 * H);
    expect(dueForPoint(new Date(now.getTime() - 24 * H), now)).toBe(true);
  });
});

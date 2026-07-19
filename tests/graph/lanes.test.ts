import { describe, it, expect } from "vitest";
import { LANES, OTHER_LANE } from "@/graph/lanes";

// (구 laneOfFields 테스트는 07-19 제거 — 함수 자체가 이정표 철거로 데드. LANES 구조만 검증.)
describe("LANES", () => {
  it("기타(OTHER_LANE)가 포함된다", () => {
    expect(LANES).toContain(OTHER_LANE);
  });
});

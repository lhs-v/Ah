import { describe, it, expect } from "vitest";
import { LANES, laneOfFields, OTHER_LANE } from "@/graph/lanes";

describe("laneOfFields (스펙 §4 — fields 정규화 맵)", () => {
  it("첫 주제 태그의 레인을 채택한다", () => {
    expect(laneOfFields(["LLM", "Alignment"])).toBe("NLP·LLM");
    expect(laneOfFields(["Vision"])).toBe("Vision");
    expect(laneOfFields(["Diffusion"])).toBe("Generative");
    expect(laneOfFields(["World Model", "Robotics"])).toBe("RL·Agent");
  });

  it("속성 태그(Open·Efficiency·Scaling 등)는 건너뛴다", () => {
    expect(laneOfFields(["Open", "LLM"])).toBe("NLP·LLM");
    expect(laneOfFields(["Efficiency", "Vision"])).toBe("Vision");
  });

  it("주제 태그가 없으면 null (호출자가 추정 또는 기타 처리)", () => {
    expect(laneOfFields([])).toBeNull();
    expect(laneOfFields(["Open", "Scaling"])).toBeNull();
  });

  it("LANES에 기타가 포함된다", () => {
    expect(LANES).toContain(OTHER_LANE);
  });
});

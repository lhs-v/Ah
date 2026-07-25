/**
 * TDD tests: classify/area-bridge.ts (F-1 Task 2)
 * areaFromCwcArea — CWC의 분류 사실(tasks.areaCwcId)을 내 Area로 잇는 순수 함수.
 *
 * 계약: CWC area가 지배적으로 하나의 내 Area에 대응하는 것만 결정론 매핑한다.
 * General(3)·Other(8)·null은 CWC 자신도 뭉뚱그린 catch-all이라 결정론을 걸지 않는다(사람 판단).
 */
import { describe, it, expect } from "vitest";
import { areaFromCwcArea, CWC_AREA_TO_MY_AREA } from "@/classify/area-bridge";

describe("areaFromCwcArea — CWC 사실 기반 결정론 매핑", () => {
  it("CWC area가 지배적으로 대응되는 것만 결정론 매핑한다", () => {
    expect(areaFromCwcArea("1")).toBe("vision"); // Vision (실측: vision 17 · generative 3)
    expect(areaFromCwcArea("2")).toBe("lm"); // Language (실측: lm 7 · audio 1 · generative 1)
    expect(areaFromCwcArea("6")).toBe("audio"); // Audio (실측: audio 5 · generative 2)
    expect(areaFromCwcArea("9")).toBe("vision"); // Video (실측: vision 8 · generative 1)
  });

  it("CWC 자체 catch-all(General·Other)과 null은 매핑하지 않는다(모호 — 사람 판단)", () => {
    expect(areaFromCwcArea("3")).toBeNull(); // General → rl-agents 5·lm 3·vision 2 (모호)
    expect(areaFromCwcArea("8")).toBeNull(); // Other (분포 근거 없음 — catch-all)
    expect(areaFromCwcArea(null)).toBeNull();
    expect(areaFromCwcArea(undefined)).toBeNull();
  });

  it("정의되지 않은 임의의 area id도 매핑하지 않는다(안전한 기본값 null)", () => {
    expect(areaFromCwcArea("999")).toBeNull();
    expect(areaFromCwcArea("")).toBeNull();
  });

  it("CWC_AREA_TO_MY_AREA는 결정론 4건만 담는다(3·8·null은 테이블에 없음)", () => {
    expect(CWC_AREA_TO_MY_AREA).toEqual({
      "1": "vision",
      "2": "lm",
      "6": "audio",
      "9": "vision",
    });
  });
});

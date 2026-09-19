import { describe, it, expect } from "vitest";
import { parsePassMode, PASS_MODES } from "@/notes/stage-mode";

describe("parsePassMode", () => {
  it("인자 없으면 both(기존 동작 — A→B 연속)", () => {
    expect(parsePassMode(null)).toBe("both");
  });

  it("a·b·d·both를 그대로 받는다", () => {
    expect(parsePassMode("a")).toBe("a");
    expect(parsePassMode("b")).toBe("b");
    expect(parsePassMode("d")).toBe("d");
    expect(parsePassMode("both")).toBe("both");
  });

  // 검증 라인(V 큐) 편입 — 어휘만 늘고 폴백·throw 규칙은 그대로다(오타가 조용히 both로 돌면 최악).
  it("parsePassMode('v') — PASS_MODES에 v 편입, 미지 값은 기존과 동일 폴백", () => {
    expect(parsePassMode("v")).toBe("v");
    expect(parsePassMode(null)).toBe("both"); // 인자 없음 폴백은 그대로 both
    expect(() => parsePassMode("V")).toThrow();
    expect(() => parsePassMode("bv")).toThrow();
  });

  it("모르는 값은 throw(오타로 엉뚱한 pass가 도는 것 차단 — 구독 소모)", () => {
    expect(() => parsePassMode("A")).toThrow();
    expect(() => parsePassMode("ab")).toThrow();
    expect(() => parsePassMode("c")).toThrow(); // Pass C는 이 러너에 없다
    expect(() => parsePassMode("")).toThrow();
  });

  // Task 9의 수용 명령이 `--pass d`라 이 값이 빠지면 그 명령이 throw로 죽는다(v도 같은 이유 —
  // 검증 라인 V-Task 6의 실측 명령이 `--pass v --limit 1`이다).
  it("PASS_MODES는 a·b·d·v·both 다섯 개다", () => {
    expect([...PASS_MODES]).toEqual(["a", "b", "d", "v", "both"]);
  });
});

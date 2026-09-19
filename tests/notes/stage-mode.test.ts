import { describe, it, expect } from "vitest";
import { parseStageMode, STAGE_MODES } from "@/notes/stage-mode";

describe("parseStageMode", () => {
  it("인자 없으면 all(기존 동작 — note→suggest 연속)", () => {
    expect(parseStageMode(null)).toBe("all");
  });

  it("note·suggest·enrich·all을 그대로 받는다", () => {
    expect(parseStageMode("note")).toBe("note");
    expect(parseStageMode("suggest")).toBe("suggest");
    expect(parseStageMode("enrich")).toBe("enrich");
    expect(parseStageMode("all")).toBe("all");
  });

  // 검증 라인(V 큐) 편입 — 어휘만 늘고 폴백·throw 규칙은 그대로다(오타가 조용히 all로 돌면 최악).
  it("parseStageMode('verify') — STAGE_MODES에 verify 편입, 미지 값은 기존과 동일 폴백", () => {
    expect(parseStageMode("verify")).toBe("verify");
    expect(parseStageMode(null)).toBe("all"); // 인자 없음 폴백은 그대로 all
    expect(() => parseStageMode("VERIFY")).toThrow();
    expect(() => parseStageMode("suggest_verify")).toThrow();
  });

  it("모르는 값은 throw(오타로 엉뚱한 stage가 도는 것 차단 — 구독 소모)", () => {
    expect(() => parseStageMode("NOTE")).toThrow();
    expect(() => parseStageMode("note_suggest")).toThrow();
    expect(() => parseStageMode("classify")).toThrow(); // 분류는 이 러너에 없다
    expect(() => parseStageMode("")).toThrow();
  });

  // Task 9의 수용 명령이 `--stage enrich`라 이 값이 빠지면 그 명령이 throw로 죽는다(verify도 같은 이유 —
  // 검증 라인 V-Task 6의 실측 명령이 `--stage verify --limit 1`이다).
  it("STAGE_MODES는 note·suggest·enrich·verify·all 다섯 개다", () => {
    expect([...STAGE_MODES]).toEqual(["note", "suggest", "enrich", "verify", "all"]);
  });
});

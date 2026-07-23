import { describe, it, expect } from "vitest";
import { NOTE_SECTIONS, parsePassAOutput, parsePassBOutput } from "@/notes/types";

describe("notes/types", () => {
  it("섹션 키 11종·한국어 라벨·그룹을 노출한다", () => {
    expect(NOTE_SECTIONS).toHaveLength(11);
    // H-1e C+D: group 필드 추가(서사 4단계). background는 motivation(왜) 그룹.
    expect(NOTE_SECTIONS[0]).toEqual({ key: "background", label: "연구 배경·동기", group: "motivation" });
  });

  it("parsePassAOutput: 정상 JSON을 NoteSections+NoteSignals로 파싱한다", () => {
    const raw = JSON.stringify({
      sections: {
        background: { md: "GPT 이후 **scaling law** 탐구.", anchors: [{ quote: "scaling laws" }], status: "ok" },
      },
      signals: { concepts: ["scaling law"], methods: ["transformer"], problems: ["장문 일반화"] },
    });
    const out = parsePassAOutput(raw);
    expect(out.sections.background.status).toBe("ok");
    expect(out.signals.concepts).toEqual(["scaling law"]);
    // 미제출 섹션은 na로 채워진다(§2 정직 표기 — 누락≠오류)
    expect(out.sections.limitations.status).toBe("na");
  });

  it("parsePassAOutput: 코드펜스 감싼 JSON도 허용, 깨진 JSON은 throw", () => {
    expect(parsePassAOutput("```json\n{\"sections\":{},\"signals\":{}}\n```").sections.background.status).toBe("na");
    expect(() => parsePassAOutput("not json")).toThrow();
  });

  it("parsePassAOutput: 명시적 na는 md가 있어도 존중한다(정직 표기 우회 방지 — 최종 리뷰 Issue 3)", () => {
    const raw = JSON.stringify({
      sections: { use_cases: { md: "본문에 해당 서술 없음", anchors: [], status: "na" } },
      signals: {},
    });
    expect(parsePassAOutput(raw).sections.use_cases.status).toBe("na");
  });

  it("parsePassBOutput: 제안 배열을 파싱하고 빈 근거는 걸러낸다", () => {
    const raw = JSON.stringify({
      areaSuggest: { slug: "lm", reason: "LLM 사전학습", quotes: ["language model pretraining"] },
      taskLinks: [{ slug: "language-modelling", reason: "", quotes: [] }],
      conceptLinks: [{ slug: "scaling-law", isNew: false, reason: "핵심 주제", quotes: ["scaling laws"] }],
    });
    const out = parsePassBOutput(raw);
    expect(out.areaSuggest?.slug).toBe("lm");
    expect(out.taskLinks).toHaveLength(0); // 근거 없는 제안은 버린다(블랙박스 금지)
    expect(out.conceptLinks[0].slug).toBe("scaling-law");
  });
});

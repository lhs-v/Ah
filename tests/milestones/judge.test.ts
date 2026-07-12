import { describe, it, expect } from "vitest";
import { judgeCandidates, parseDecisions } from "@/milestones/judge";
import type { PaperSignal } from "@/milestones/types";
import type { LlmProvider } from "@/llm/types";

function sig(over: Partial<PaperSignal> & { id: string }): PaperSignal {
  return {
    title: over.id, year: "2020", venue: null, org: null, corpusAxis: null, corpusReason: null,
    isMilestone: false, degree: 0, reception: 0, lane: "기타", ...over,
  };
}
const mockProvider = (texts: string[]): LlmProvider => {
  let i = 0;
  return async () => ({ text: texts[Math.min(i++, texts.length - 1)], provider: "mock", model: "mock" });
};
const candidates = {
  promote: [sig({ id: "p1", title: "Attention Is All You Need", degree: 9 }), sig({ id: "p2", title: "BERT", degree: 5 })], // ref 1, 2
  demote: [sig({ id: "m1", title: "GPT-1", isMilestone: true })], // ref 3
};
const input = { ...candidates, corpusTitles: ["A (2020)"], total: 10, milestoneCount: 1 };

describe("parseDecisions — 번호 매핑 (그래프 2.0 §7: UUID 에코 의존 제거)", () => {
  it("ref 번호를 paperId로 매핑하고 keep은 버린다", () => {
    const text = JSON.stringify({
      decisions: [
        { action: "promote", ref: 1, reason: "허브" },
        { action: "keep", ref: 3, reason: "유지" },
        { action: "add", arxivId: "2401.00001", title: "Missing", reason: "누락" },
      ],
    });
    const { decisions, dropped } = parseDecisions(text, candidates);
    expect(decisions).toHaveLength(2);
    expect(decisions[0]).toMatchObject({ action: "promote", paperId: "p1" });
    expect(decisions[1]).toMatchObject({ action: "add", arxivId: "2401.00001" });
    expect(Object.values(dropped).reduce((a, b) => a + b, 0)).toBe(0);
  });

  it("promote 번호가 demote 구간을 가리키면 드랍하고 카운트한다 (구간 검증)", () => {
    const text = JSON.stringify({ decisions: [{ action: "promote", ref: 3, reason: "x" }] });
    const { decisions, dropped } = parseDecisions(text, candidates);
    expect(decisions).toHaveLength(0);
    expect(dropped.wrong_section).toBe(1);
  });

  it("범위 밖·비정수 ref는 드랍하고 카운트한다", () => {
    const text = JSON.stringify({
      decisions: [
        { action: "promote", ref: 99, reason: "x" },
        { action: "demote", ref: "m1", reason: "x" },
      ],
    });
    const { decisions, dropped } = parseDecisions(text, candidates);
    expect(decisions).toHaveLength(0);
    expect(dropped.invalid_ref).toBe(2);
  });

  it("형식 불량 add는 bad_add로, 4번째 add부터는 add_capped로 카운트한다", () => {
    const adds = [
      { action: "add", arxivId: "abc/123", title: "T", reason: "x" },
      ...Array.from({ length: 4 }, (_, i) => ({ action: "add", arxivId: `2401.0000${i}`, title: `T${i}`, reason: "x" })),
    ];
    const { decisions, dropped } = parseDecisions(JSON.stringify({ decisions: adds }), candidates);
    expect(decisions.filter((d) => d.action === "add")).toHaveLength(3);
    expect(dropped.bad_add).toBe(1);
    expect(dropped.add_capped).toBe(1);
  });

  it("같은 ref 중복 판정은 첫 번째만 남기고 duplicate로 카운트한다", () => {
    const text = JSON.stringify({
      decisions: [
        { action: "promote", ref: 1, reason: "첫째" },
        { action: "promote", ref: 1, reason: "둘째" },
      ],
    });
    const { decisions, dropped } = parseDecisions(text, candidates);
    expect(decisions).toHaveLength(1);
    expect(dropped.duplicate).toBe(1);
  });

  it("decisions 배열이 없으면 throw한다 (재시도 트리거)", () => {
    expect(() => parseDecisions(JSON.stringify({ foo: 1 }), candidates)).toThrow();
  });

  it('문자열 ref("1")도 숫자로 관용 변환해 매핑한다 (qwen 실측 대응)', () => {
    const text = JSON.stringify({ decisions: [{ action: "promote", ref: "1", reason: "허브" }] });
    const { decisions, dropped } = parseDecisions(text, candidates);
    expect(decisions).toHaveLength(1);
    expect(decisions[0]).toMatchObject({ action: "promote", paperId: "p1" });
    expect(dropped.invalid_ref).toBe(0);
  });

  it("선행 산문이 붙은 JSON도 파싱한다 (claude 경로 보호)", () => {
    const text = "다음은 결과입니다:\n" + JSON.stringify({ decisions: [{ action: "promote", ref: 1, reason: "x" }] });
    expect(parseDecisions(text, candidates).decisions).toHaveLength(1);
  });
});

describe("judgeCandidates", () => {
  it("1차 불량 → 1회 재시도 후 성공", async () => {
    const good = JSON.stringify({ decisions: [{ action: "promote", ref: 1, reason: "허브" }] });
    const { decisions } = await judgeCandidates(input, mockProvider(["JSON 아님", good]));
    expect(decisions[0]).toMatchObject({ action: "promote", paperId: "p1" });
  });

  it("2회 연속 불량이면 throw", async () => {
    await expect(judgeCandidates(input, mockProvider(["x", "y"]))).rejects.toThrow();
  });

  it("system 프롬프트로 역할·한국어를 앵커한다", async () => {
    let seenSystem: string | undefined;
    const spy: LlmProvider = async (req) => {
      seenSystem = req.system;
      return { text: JSON.stringify({ decisions: [] }), provider: "mock", model: "mock" };
    };
    await judgeCandidates(input, spy);
    expect(seenSystem).toContain("한국어");
  });

  it("프롬프트에 후보가 [번호]로 제시되고 UUID는 노출되지 않는다", async () => {
    let seenPrompt = "";
    const spy: LlmProvider = async (req) => {
      seenPrompt = req.prompt;
      return { text: JSON.stringify({ decisions: [] }), provider: "mock", model: "mock" };
    };
    await judgeCandidates(input, spy);
    expect(seenPrompt).toContain("[1]");
    expect(seenPrompt).toContain("[3]"); // demote 후보는 promote 다음 번호
    expect(seenPrompt).not.toContain("p1"); // id 미노출
  });
});

describe("적극 승격 지시 (이정표 목표 하한 미달 시)", () => {
  it("milestoneCount가 total의 10% 미만이면 프롬프트에 지시가 들어가고, 충족하면 빠진다", async () => {
    let seenPrompt = "";
    const spy: LlmProvider = async (req) => {
      seenPrompt = req.prompt;
      return { text: JSON.stringify({ decisions: [] }), provider: "mock", model: "mock" };
    };
    await judgeCandidates({ ...candidates, corpusTitles: [], total: 100, milestoneCount: 0 }, spy);
    expect(seenPrompt).toContain("주저 말고 promote");
    await judgeCandidates({ ...candidates, corpusTitles: [], total: 100, milestoneCount: 15 }, spy);
    expect(seenPrompt).not.toContain("주저 말고 promote");
  });
});

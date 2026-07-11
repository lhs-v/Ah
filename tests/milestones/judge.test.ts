import { describe, it, expect } from "vitest";
import { judgeCandidates, parseDecisions } from "@/milestones/judge";
import type { PaperSignal } from "@/milestones/types";
import type { LlmProvider } from "@/llm/types";

function sig(over: Partial<PaperSignal> & { id: string }): PaperSignal {
  return {
    title: over.id, year: "2020", venue: null, org: null, corpusAxis: null, corpusReason: null,
    isMilestone: false, degree: 0, reception: 0, ...over,
  };
}
const mockProvider = (texts: string[]): LlmProvider => {
  let i = 0;
  return async () => ({ text: texts[Math.min(i++, texts.length - 1)], provider: "mock", model: "mock" });
};
const input = {
  promote: [sig({ id: "p1", degree: 9 })],
  demote: [sig({ id: "m1", isMilestone: true })],
  corpusTitles: ["A (2020)"],
  total: 10,
  milestoneCount: 1,
};

describe("parseDecisions", () => {
  const valid = { promoteIds: new Set(["p1"]), demoteIds: new Set(["m1"]) };

  it("promote/demote/add를 파싱하고 keep은 버린다", () => {
    const text = JSON.stringify({
      decisions: [
        { action: "promote", paperId: "p1", reason: "허브" },
        { action: "keep", paperId: "m1", reason: "유지" },
        { action: "add", arxivId: "2401.00001", title: "Missing Paper", reason: "누락" },
      ],
    });
    const out = parseDecisions(text, valid);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ action: "promote", paperId: "p1" });
    expect(out[1]).toMatchObject({ action: "add", arxivId: "2401.00001" });
  });

  it("후보 목록 밖 promote/demote는 무시한다 (LLM이 임의 논문을 못 건드리게)", () => {
    const text = JSON.stringify({ decisions: [{ action: "promote", paperId: "not-a-candidate", reason: "x" }] });
    expect(parseDecisions(text, valid)).toHaveLength(0);
  });

  it("형식이 틀린 arxivId의 add는 무시한다 (환각 ID 1차 차단)", () => {
    const text = JSON.stringify({ decisions: [{ action: "add", arxivId: "abc/123", title: "T", reason: "x" }] });
    expect(parseDecisions(text, valid)).toHaveLength(0);
  });

  it("add는 런당 3건으로 자른다", () => {
    const adds = Array.from({ length: 5 }, (_, i) => ({
      action: "add", arxivId: `2401.0000${i}`, title: `T${i}`, reason: "x",
    }));
    expect(parseDecisions(JSON.stringify({ decisions: adds }), valid).filter((d) => d.action === "add")).toHaveLength(3);
  });

  it("decisions 배열이 없으면 throw한다 (재시도 트리거)", () => {
    expect(() => parseDecisions(JSON.stringify({ foo: 1 }), valid)).toThrow();
  });

  it("같은 paperId의 중복 판정은 첫 번째만 남긴다", () => {
    const text = JSON.stringify({
      decisions: [
        { action: "promote", paperId: "p1", reason: "첫째" },
        { action: "promote", paperId: "p1", reason: "둘째" },
      ],
    });
    const out = parseDecisions(text, valid);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ reason: "첫째" });
  });

  it("같은 arxivId의 중복 add도 하나만 남긴다", () => {
    const text = JSON.stringify({
      decisions: [
        { action: "add", arxivId: "2401.00001", title: "T", reason: "a" },
        { action: "add", arxivId: "2401.00001", title: "T", reason: "b" },
      ],
    });
    expect(parseDecisions(text, valid)).toHaveLength(1);
  });

  it("선행 산문이 붙은 JSON도 파싱한다 (claude 경로 보호)", () => {
    const text = "다음은 결과입니다:\n" + JSON.stringify({ decisions: [{ action: "promote", paperId: "p1", reason: "x" }] });
    expect(parseDecisions(text, valid)).toHaveLength(1);
  });
});

describe("judgeCandidates", () => {
  it("1차 출력이 불량이면 1회 재시도한다 (위키 검증+재시도 패턴)", async () => {
    const bad = "이건 JSON이 아님";
    const good = JSON.stringify({ decisions: [{ action: "promote", paperId: "p1", reason: "허브" }] });
    const out = await judgeCandidates(input, mockProvider([bad, good]));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ action: "promote", paperId: "p1" });
  });

  it("재시도도 실패하면 throw한다", async () => {
    await expect(judgeCandidates(input, mockProvider(["x", "y"]))).rejects.toThrow();
  });

  it("코드펜스로 감싼 JSON도 파싱한다", async () => {
    const fenced = "```json\n" + JSON.stringify({ decisions: [] }) + "\n```";
    expect(await judgeCandidates(input, mockProvider([fenced]))).toHaveLength(0);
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
});

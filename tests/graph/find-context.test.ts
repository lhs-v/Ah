/**
 * 찾기 맥락 줄(src/graph/find-context.ts — 지도 보기 구조 2026-11-18 §4.3): 별을 누르면 카드는 언제나 논문 카드 · 찾기가 켜져 있으면 맨 위 한 줄 + ‹ ›.
 * 말은 기관 스펙 §17.1 용어집 "지도 구조" 절.
 */
import { describe, it, expect } from "vitest";
import {
  anchorFitText, findCountText, findLeadText, findPartLabel, hiddenRelationsText, orderFound, stepFound, type FindPart,
} from "@/graph/find-context";

const inst: FindPart = { kind: "institution", name: "OpenAI" };

describe("findCountText — 찾은 별 중 몇 번째", () => {
  it("찾기 하나 — 그 묶음의 이름 + N개 중 k번째(1부터)", () => {
    expect(findCountText([inst], 15, 4)).toBe("OpenAI 별 15개 중 5번째");
    expect(findCountText([{ kind: "search", query: "memory" }], 31, 3)).toBe("검색 'memory'와 맞는 별 31개 중 4번째");
    expect(findCountText([{ kind: "search", query: "Adam" }], 2, 0)).toBe("검색 'Adam'과 맞는 별 2개 중 1번째");
    expect(findCountText([{ kind: "venue", label: "NeurIPS" }], 38, 0)).toBe("NeurIPS 별 38개 중 1번째");
    expect(findCountText([{ kind: "anchor", label: "Agents", residual: false }], 37, 36)).toBe("Agents 앵커 별 37개 중 37번째");
    expect(findCountText([{ kind: "anchor", label: "잔여", residual: true }], 185, 0)).toBe("어느 앵커에도 들지 않은 별 185개 중 1번째");
    expect(findCountText([{ kind: "author", name: "Alec Radford" }], 9, 1)).toBe("Alec Radford의 별 9개 중 2번째");
    expect(findCountText([{ kind: "concept", name: "Adam" }], 55, 0)).toBe("개념 Adam을 쓴 별 55개 중 1번째");
    expect(findCountText([{ kind: "moves", from: "OpenAI", to: "Anthropic", who: null }], 12, 2)).toBe("OpenAI → Anthropic 오간 사람의 별 12개 중 3번째");
  });

  it("찾기 여럿(교집합) — `찾은 별` + 줄 끝에 무엇으로 찾았나", () => {
    expect(findCountText([{ kind: "search", query: "memory" }, inst, { kind: "venue", label: "NeurIPS" }], 5, 1))
      .toBe("찾은 별 5개 중 2번째 — 검색 'memory' · OpenAI · NeurIPS");
  });

  it("고른 별이 찾은 별이 아니면 그렇다고 말한다(‹ ›는 찾은 별로 데려간다)", () => {
    expect(findCountText([inst], 15, null)).toBe("이 별은 OpenAI 별 15개에 들지 않습니다");
    expect(findCountText([inst, { kind: "anchor", label: "Agents", residual: false }], 3, null)).toBe("이 별은 찾은 별 3개에 들지 않습니다 — OpenAI · Agents 앵커");
  });

  it("찾기가 없으면 빈 말", () => {
    expect(findCountText([], 0, null)).toBe("");
  });
});

describe("findLeadText — 이 별에서 그 찾기가 무엇인가", () => {
  it("기관 — 이 별의 OpenAI 저자 · 맨 앞 저자 외 N명", () => {
    expect(findLeadText(inst, { first: "Alec Radford", more: 2 })).toBe("이 별의 OpenAI 저자 · Alec Radford 외 2명");
    expect(findLeadText(inst, { first: "Ilya Sutskever", more: 0 })).toBe("이 별의 OpenAI 저자 · Ilya Sutskever");
  });
  it("오간 사람 — 이 별에 이어진 옮긴 사람", () => {
    expect(findLeadText({ kind: "moves", from: "OpenAI", to: "Anthropic", who: null }, { first: "Dario Amodei", more: 1 })).toBe("이 별의 오간 사람 · Dario Amodei 외 1명");
  });
  it("재료가 없거나 저자·검색 찾기면 null(수 부분이 이미 말한다)", () => {
    expect(findLeadText(inst, null)).toBeNull();
    expect(findLeadText({ kind: "author", name: "Alec Radford" }, { first: "Alec Radford", more: 0 })).toBeNull();
    expect(findLeadText({ kind: "search", query: "x" }, { first: "A", more: 0 })).toBeNull();
  });
  it("찾기 이름(여럿일 때 줄 끝)", () => {
    expect(findPartLabel({ kind: "moves", from: "OpenAI", to: "Anthropic", who: "Dario Amodei" })).toBe("Dario Amodei의 OpenAI → Anthropic");
    expect(findPartLabel({ kind: "concept", name: "Adam" })).toBe("개념 Adam");
  });
});

describe("orderFound · stepFound — ‹ ›가 걷는 순서(발표 시기 순)", () => {
  const nodes = [
    { id: "c", kind: "paper", t: 2021.5, title: "C" }, { id: "a", kind: "paper", t: 2017.2, title: "A" },
    { id: "s", kind: "stub", t: 2016, title: "Stub" }, { id: "n", kind: "paper", t: null, title: "No date" },
    { id: "b", kind: "paper", t: 2017.2, title: "B" }, { id: "z", kind: "paper", t: 2019, title: "Not found" },
  ];
  const found = new Set(["a", "b", "c", "n", "s"]);
  it("논문만 · 시기 오름 → 제목 → 시기 없는 별은 끝", () => {
    expect(orderFound(nodes, found)).toEqual(["a", "b", "c", "n"]);
  });
  it("다음·이전 — 끝에서 반대쪽 끝으로 돈다 · 찾은 별이 아니면 › = 첫 별 · ‹ = 마지막 별", () => {
    const order = orderFound(nodes, found);
    expect(stepFound(order, "a", 1)).toBe("b");
    expect(stepFound(order, "a", -1)).toBe("n");
    expect(stepFound(order, "n", 1)).toBe("a");
    expect(stepFound(order, "z", 1)).toBe("a");
    expect(stepFound(order, null, -1)).toBe("n");
    expect(stepFound([], "a", 1)).toBeNull();
  });
});

describe("숨긴 관계선 · 앵커 맞춤 한 줄", () => {
  it("찾은 별 밖 인용선", () => {
    expect(hiddenRelationsText(38, false)).toBe("찾은 별 밖으로 이어진 인용 38개는 지도에서 숨겼습니다");
    expect(hiddenRelationsText(38, true)).toBe("찾은 별 밖으로 이어진 인용 38개도 보입니다");
  });
  it("두 앵커 사이(군집 탭에서 옮겨 온 정보) · 잔여의 가장 가까운 앵커 · 분명한 별은 줄 없음", () => {
    expect(anchorFitText({ kind: "between", other: "Agent Memory" }, "Agents")).toBe("두 앵커 사이: Agents · Agent Memory");
    expect(anchorFitText({ kind: "far", nearest: "Reasoning" }, null)).toBe("어느 앵커에도 들지 않음 · 가장 가까운 앵커는 Reasoning");
    expect(anchorFitText(null, "Agents")).toBeNull();
    expect(anchorFitText({ kind: "between", other: "Agent Memory" }, null)).toBeNull();
  });
});

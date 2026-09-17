// 노트 러너가 `claude -p`에 넘길 인자 조립(순수 함수). 실제 CLI를 부르면 구독을 소모하므로
// 배열 조립만 단위 테스트한다 — note-run-guard.ts와 같은 방식(러너 판단 로직을 src로 분리).
import { describe, it, expect } from "vitest";
import { buildClaudeArgs } from "@/notes/claude-args";

describe("buildClaudeArgs", () => {
  it("model·effort가 모두 null이면 -p만 — effort 도입 전과 완전히 동일한 호출", () => {
    expect(buildClaudeArgs(null, null)).toEqual(["-p"]);
  });

  it("model만 있으면 -p --model X", () => {
    expect(buildClaudeArgs("sonnet", null)).toEqual(["-p", "--model", "sonnet"]);
  });

  it("effort만 있으면 -p --effort Y", () => {
    expect(buildClaudeArgs(null, "high")).toEqual(["-p", "--effort", "high"]);
  });

  it("둘 다 있으면 -p 뒤에 model·effort 순으로 붙는다", () => {
    expect(buildClaudeArgs("opus", "max")).toEqual(["-p", "--model", "opus", "--effort", "max"]);
  });

  it("빈 문자열은 값 없음으로 취급 — 빈 플래그를 흘리지 않는다", () => {
    expect(buildClaudeArgs("", "")).toEqual(["-p"]);
  });

  it("-p는 항상 첫 인자", () => {
    expect(buildClaudeArgs("sonnet", "low")[0]).toBe("-p");
  });

  // allowedTools(벤치마크 엔티티 Task 5) — Pass D benchmark 종만 WebSearch를 허용한다. 계약의 핵심은
  // **미지정 시 기존과 바이트 동일**이다: 이 옵션 도입이 개념·분야·Pass A/B의 기존 호출을 한 글자도
  // 바꾸지 않아야 한다(바뀌면 그 호출들의 CLI 동작이 조용히 달라진다).
  describe("allowedTools", () => {
    it("allowedTools가 있으면 --allowedTools를 붙인다", () => {
      expect(buildClaudeArgs("opus", "high", { allowedTools: ["WebSearch"] }))
        .toEqual(["-p", "--model", "opus", "--effort", "high", "--allowedTools", "WebSearch"]);
    });

    it("여러 도구는 쉼표로 잇는다 — win32 execCommand가 shell 경유라 공백 인자를 만들지 않는다", () => {
      expect(buildClaudeArgs(null, null, { allowedTools: ["WebSearch", "WebFetch"] }))
        .toEqual(["-p", "--allowedTools", "WebSearch,WebFetch"]);
    });

    it("🔴 미지정·빈 옵션·빈 배열은 기존 조립과 바이트 동일(기존 호출 불변 계약)", () => {
      expect(buildClaudeArgs("sonnet", "low", undefined)).toEqual(buildClaudeArgs("sonnet", "low"));
      expect(buildClaudeArgs("sonnet", "low", {})).toEqual(["-p", "--model", "sonnet", "--effort", "low"]);
      expect(buildClaudeArgs(null, null, { allowedTools: [] })).toEqual(["-p"]);
    });
  });
});

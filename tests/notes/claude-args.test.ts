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
});

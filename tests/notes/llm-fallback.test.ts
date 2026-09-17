import { describe, it, expect } from "vitest";
import { runWithFallback } from "@/notes/llm-fallback";

// 공급자 이중화 설계 §5 — 폴백은 "가용성" 사유(throw·빈 응답)만 본다. 응답 문자열의 내용(파싱
// 성공 여부)은 출력 품질이지 가용성이 아니므로 폴백 사유가 아니다.
const P = { label: "claude:cli-default" }, S = { label: "codex:gpt-6-astra" };

describe("llm-fallback/runWithFallback", () => {
  it("주 성공이면 보조를 부르지 않는다", () => {
    const calls: string[] = [];
    const r = runWithFallback(P, S, (c) => { calls.push(c.label); return '{"ok":1}'; });
    expect(r).toEqual({ text: '{"ok":1}', fellBack: false, used: P }); expect(calls).toEqual([P.label]);
  });
  it("주 throw → 보조 1회 성공 → fellBack", () => {
    const r = runWithFallback(P, S, (c) => { if (c === P) throw new Error("boom"); return "X"; });
    expect(r).toEqual({ text: "X", fellBack: true, used: S });
  });
  it("주 빈 응답(공백만)도 폴백 사유", () => {
    expect(runWithFallback(P, S, (c) => (c === P ? "  \n" : "Y")).fellBack).toBe(true);
  });
  it("둘 다 throw → 주의 원 예외", () => {
    expect(() => runWithFallback(P, S, (c) => { throw new Error(c === P ? "primary-err" : "secondary-err"); })).toThrow("primary-err");
  });
  it("보조 없음(폴백 off) → 주 예외 그대로·빈 응답은 그대로 반환", () => {
    expect(() => runWithFallback(P, null, () => { throw new Error("only"); })).toThrow("only");
    expect(runWithFallback(P, null, () => "").text).toBe("");
  });
  it("문자열이 돌아오면 내용을 해석하지 않는다(파싱 실패는 폴백 사유가 아니다)", () => {
    expect(runWithFallback(P, S, (c) => (c === P ? "not json" : "json")).used).toBe(P);
  });
});

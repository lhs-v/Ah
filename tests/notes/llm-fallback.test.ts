import { describe, it, expect } from "vitest";
import type { CallUsage, ExecResult } from "@/jobs/call-usage";
import { runWithFallback } from "@/notes/llm-fallback";
import { LimitError } from "@/notes/llm-limit";

// 공급자 이중화 설계 §5 — 폴백은 "가용성" 사유(throw·빈 응답)만 본다. 응답 문자열의 내용(파싱
// 성공 여부)은 출력 품질이지 가용성이 아니므로 폴백 사유가 아니다.
// 호출 종류 설계 §8 — 실행이 돌려주는 것은 답 본문 + 사용량(ExecResult)이다. 빈 응답 판정은 본문(.text)으로 하고, 사용량 · 답한 모델 id는 **답한 쪽**의 것이 그대로 따라온다.
const P = { label: "claude:cli-default" }, S = { label: "codex:gpt-6.2-astra" };
const done = (text: string, usage: CallUsage | null = null, answeredId: string | null = null): ExecResult => ({ text, usage, answeredId });
const USE: CallUsage = { input: 10, cached: 4, cacheWrite: 0, output: 3, reasoning: 1, webSearch: 0 };

describe("llm-fallback/runWithFallback", () => {
  it("주 성공이면 보조를 부르지 않는다", () => {
    const calls: string[] = [];
    const r = runWithFallback(P, S, (c) => { calls.push(c.label); return done('{"ok":1}'); });
    expect(r).toEqual({ text: '{"ok":1}', usage: null, answeredId: null, fellBack: false, used: P }); expect(calls).toEqual([P.label]);
  });
  it("주 throw → 보조 1회 성공 → fellBack", () => {
    const r = runWithFallback(P, S, (c) => { if (c === P) throw new Error("boom"); return done("X"); });
    expect(r).toEqual({ text: "X", usage: null, answeredId: null, fellBack: true, used: S });
  });
  it("주 빈 응답(공백만)도 폴백 사유", () => {
    expect(runWithFallback(P, S, (c) => done(c === P ? "  \n" : "Y")).fellBack).toBe(true);
  });
  it("둘 다 throw → 주의 원 예외", () => {
    // Error 인스턴스 매처(문자열 매처는 던져진 값이 Error가 아니면 공허 통과 — 아래 '빈 응답' 케이스 주석과 같은 구멍).
    expect(() => runWithFallback(P, S, (c) => { throw new Error(c === P ? "primary-err" : "secondary-err"); })).toThrow(new Error("primary-err"));
  });
  // 주가 "빈 응답"으로 좌초 판정된 뒤 보조까지 throw한 조합 — 던져지는 것은 주 쪽 사유이고
  // 보조 예외는 새지 않는다(둘 다 실패 시 원인 진단은 주 공급자 쪽이라는 계약과 같은 줄).
  // ⚠ 여기서 toThrow("빈 응답")(문자열 형태)은 쓰지 않는다 — vitest는 던져진 값이 Error가 아니면
  // (예: 구현이 primaryError=null 그대로 던지면) 문자열 매처를 **공허하게 통과**시킨다. Error
  // 인스턴스 매처는 Error임과 message를 함께 보므로 그 구멍을 막는다.
  it("주 빈 응답 + 보조 throw → 주의 '빈 응답' 예외(보조 예외는 새지 않는다)", () => {
    const run = () => runWithFallback(P, S, (c) => { if (c === P) return done(" "); throw new Error("secondary-err"); });
    expect(run).toThrow(new Error("빈 응답"));
  });
  it("보조 없음(폴백 off) → 주 예외 그대로·빈 응답은 그대로 반환", () => {
    expect(() => runWithFallback(P, null, () => { throw new Error("only"); })).toThrow("only");
    expect(runWithFallback(P, null, () => done("")).text).toBe("");
  });
  it("문자열이 돌아오면 내용을 해석하지 않는다(파싱 실패는 폴백 사유가 아니다)", () => {
    expect(runWithFallback(P, S, (c) => done(c === P ? "not json" : "json")).used).toBe(P);
  });

  // 사용량 · 답한 모델 id는 본문과 한 덩어리다 — 폴백이 답했으면 보조의 것이고, 답하지 못한 주의 것은 어디에도 남지 않는다(센 값은 답이 온 호출만 — kind-tally.ts).
  it("사용량 · 답한 모델 id는 답한 쪽의 것이다 — 주가 답하면 주 · 폴백이 답하면 보조", () => {
    const first = runWithFallback(P, S, (c) => (c === P ? done("A", USE, "claude-sonnet-5-5") : done("B", { ...USE, input: 99 })));
    expect(first).toEqual({ text: "A", usage: USE, answeredId: "claude-sonnet-5-5", fellBack: false, used: P });
    const empty = runWithFallback(P, S, (c) => (c === P ? done("  ", USE, "claude-sonnet-5-5") : done("B", { ...USE, input: 99 })));
    expect(empty).toEqual({ text: "B", usage: { ...USE, input: 99 }, answeredId: null, fellBack: true, used: S });
    const threw = runWithFallback(P, S, (c) => { if (c === P) throw new Error("boom"); return done("B", null); });
    expect(threw).toMatchObject({ usage: null, fellBack: true });
  });
  it("폴백 off + 빈 응답은 사용량까지 그대로 돌려준다(주의 동작 그대로)", () => {
    expect(runWithFallback(P, null, () => done("", USE))).toEqual({ text: "", usage: USE, answeredId: null, fellBack: false, used: P });
  });

  /**
   * 한도와 폴백(§8.2). 규칙은 한 줄이다 — **LimitError가 이 함수 밖으로 나가면 러너가 일시정지한다.**
   * 그래서 보조가 한도로 죽으면 그 LimitError를 올려야 하고(주의 원 예외로 덮으면 러너가 한도를 못
   * 본다), 주가 한도인데 보조가 다른 사유로 죽어도 주의 LimitError가 그대로 올라간다(이 회차엔
   * 시도할 수단이 없다 — 계약 밖 판단 2, 절 머리에 기록).
   * 폴백이 **성공**하면 아무 일도 없다: 주 공급자 한도는 보조가 답한 순간 회차의 문제가 아니다.
   */
  const limit = (p: "claude" | "codex") => new LimitError(p, null, "usage limit");

  it("주 한도 → 보조 성공이면 그냥 폴백(일시정지 아님 — 보조가 답했다)", () => {
    const r = runWithFallback(P, S, (c) => { if (c === P) throw limit("claude"); return done("X"); });
    expect(r).toEqual({ text: "X", usage: null, answeredId: null, fellBack: true, used: S });
  });

  it("주 한도 → 보조도 한도면 **보조의 LimitError**가 올라간다(둘 다 한도 → 일시정지)", () => {
    const secondary = limit("codex");
    let thrown: unknown = null;
    try { runWithFallback(P, S, (c) => { throw c === P ? limit("claude") : secondary; }); }
    catch (e) { thrown = e; }
    expect(thrown).toBe(secondary); // 동일성 — 메시지 비교로는 어느 쪽이 올라왔는지 못 가른다
  });

  it("주 한도 → 보조는 일반 실패면 주의 LimitError가 올라간다(더 시도할 수단이 없다)", () => {
    const primary = limit("claude");
    let thrown: unknown = null;
    try { runWithFallback(P, S, (c) => { if (c === P) throw primary; throw new Error("codex 미설치"); }); }
    catch (e) { thrown = e; }
    expect(thrown).toBe(primary);
  });

  it("둘 다 일반 실패면 기존대로 주의 원 예외(한도 갈래가 기존 동작을 바꾸지 않는다)", () => {
    expect(() => runWithFallback(P, S, (c) => { throw new Error(c === P ? "primary-err" : "secondary-err"); }))
      .toThrow(new Error("primary-err"));
  });

  it("폴백 off + 주 한도 → LimitError 그대로 전파(§8.2 '폴백 꺼짐'도 일시정지 경로)", () => {
    const primary = limit("claude");
    let thrown: unknown = null;
    try { runWithFallback(P, null, () => { throw primary; }); } catch (e) { thrown = e; }
    expect(thrown).toBe(primary);
  });
});

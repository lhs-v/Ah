/**
 * llm-exec의 순수 조립(DEP0190 제거 — 2026-09-24 이월 묶음 d). win32는 셸 경유라 Node가 file·args를 인용 없이 공백으로
 * 이었다(그리고 args를 넘기면 DEP0190 경고를 찍는다). 그래서 win32는 **우리가 한 문자열로 잇고 args는 비운다** — Node가
 * 하던 이음과 같은 명령줄이라 동작은 같고, 인용 규칙(공백 든 토큰만 감쌈·이미 감싼 토큰 유지)은 여기서 핀한다.
 * 실제 spawn은 하지 않는다(공급자 CLI 호출 금지).
 */
import { describe, it, expect } from "vitest";
import { buildShellCommandLine, execPlan } from "@/jobs/llm-exec";

describe("buildShellCommandLine", () => {
  it("공백 든 토큰만 감싸 공백으로 잇는다 · 이미 감싼 토큰은 그대로 · 공백 없는 값 인용(-c k=\"v\")도 그대로", () => {
    expect(buildShellCommandLine("C:/Program Files/Codex/codex.exe", ["exec", "-c", 'model_reasoning_effort="high"', "-"]))
      .toBe('"C:/Program Files/Codex/codex.exe" exec -c model_reasoning_effort="high" -');
    expect(buildShellCommandLine('"C:/Program Files/x.exe"', ["a b", '"c d"'])).toBe('"C:/Program Files/x.exe" "a b" "c d"');
    expect(buildShellCommandLine("claude", [])).toBe("claude");
  });
});

describe("execPlan — win32만 한 문자열 + 빈 args + shell", () => {
  it("win32: 명령줄 한 문자열 · args [] · shell true(DEP0190은 args가 있을 때만 난다)", () => {
    expect(execPlan("claude", ["-p", "--output-format", "json"], true))
      .toEqual({ file: "claude -p --output-format json", args: [], shell: true });
  });

  it("그 밖: file·args 그대로 · 셸 없음(인용하지 않는다)", () => {
    expect(execPlan("/usr/bin/codex", ["exec", "a b"], false)).toEqual({ file: "/usr/bin/codex", args: ["exec", "a b"], shell: false });
  });
});

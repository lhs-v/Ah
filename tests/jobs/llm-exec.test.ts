/**
 * llm-exec의 순수 조립(DEP0190 제거 — 2026-09-24 이월 묶음 d). win32는 셸 경유라 Node가 file·args를 인용 없이 공백으로
 * 이었다(그리고 args를 넘기면 DEP0190 경고를 찍는다). 그래서 win32는 **우리가 한 문자열로 잇고 args는 비운다** — Node가
 * 하던 이음과 같은 명령줄이라 동작은 같고, 인용 규칙(공백 든 토큰만 감쌈·이미 감싼 토큰 유지)은 여기서 핀한다.
 * 실제 spawn은 하지 않는다(공급자 CLI 호출 금지).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { buildShellCommandLine, execCommand, execPlan, llmWorkspace, parseCodexFeatureNames } from "@/jobs/llm-exec";
import { CLAUDE_JOB_SETTINGS } from "@/notes/claude-args";

describe("buildShellCommandLine", () => {
  it("공백 든 토큰만 감싸 공백으로 잇는다 · 이미 감싼 토큰은 그대로 · 공백 없는 값 인용(-c k=\"v\")도 그대로", () => {
    expect(buildShellCommandLine("C:/Program Files/Codex/codex.exe", ["exec", "-c", 'model_reasoning_effort="high"', "-"]))
      .toBe('"C:/Program Files/Codex/codex.exe" exec -c model_reasoning_effort="high" -');
    expect(buildShellCommandLine('"C:/Program Files/x.exe"', ["a b", '"c d"'])).toBe('"C:/Program Files/x.exe" "a b" "c d"');
    expect(buildShellCommandLine("claude", [])).toBe("claude");
  });
  // 2026-12-04: claude 잡 호출은 도구가 없을 때 `--tools ""`를 넘긴다 — 빈 토큰을 그냥 이으면 cmd.exe 명령줄에서 사라져
  // --tools가 다음 토큰을 값으로 먹는다.
  it("빈 토큰은 \"\"로 남긴다", () => {
    expect(buildShellCommandLine("claude", ["--tools", "", "--model", "opus"])).toBe('claude --tools "" --model opus');
  });
});

// 2026-12-04: 잡의 LLM 호출은 저장소 밖 빈 작업 폴더에서 돈다(저장소 폴더면 AGENTS.md·CLAUDE.md·저장소 설정이 매번 실린다).
describe("llmWorkspace — 작업 폴더와 claude 설정 파일", () => {
  it("os.tmpdir() 밑 · 저장소 밖 · 작업 폴더는 비어 있다 · 설정 파일은 CLAUDE_JOB_SETTINGS 그대로 · 여러 번 불러도 같다", () => {
    const w = llmWorkspace();
    expect(w.work.startsWith(os.tmpdir())).toBe(true);
    expect(path.relative(process.cwd(), w.work).startsWith("..")).toBe(true);
    expect(fs.readdirSync(w.work)).toEqual([]);
    expect(path.dirname(w.claudeSettings)).not.toBe(w.work); // 설정 파일도 작업 폴더 밖(작업 폴더는 빈 채로)
    expect(JSON.parse(fs.readFileSync(w.claudeSettings, "utf8"))).toEqual(CLAUDE_JOB_SETTINGS);
    expect(llmWorkspace()).toEqual(w);
  });
});

// 실행이 명령의 cwd에서 띄우는가 — 공급자 CLI 대신 /bin/sh로 pwd만 찍는다(POSIX 전용 · 공급자 호출 없음).
describe.skipIf(process.platform === "win32")("execCommand — 명령의 작업 폴더에서 띄운다", () => {
  it("cmd.cwd가 자식 프로세스의 작업 폴더다", () => {
    const work = llmWorkspace().work;
    const out = execCommand({ provider: "claude", file: "/bin/sh", args: ["-c", "pwd -P"], prompt: "", output: { via: "stdout" }, label: "t", cwd: work });
    expect(out.trim()).toBe(fs.realpathSync(work));
  });
});

// `codex features list` 출력 → 설치본이 아는 기능 이름(켜짐·꺼짐 무관 — 끌 수 있는 이름인가만 본다).
describe("parseCodexFeatureNames", () => {
  it("줄마다 첫 칸이 이름 · 빈 줄·공백만 무시", () => {
    const out = "apps                                     stable             true\nshell_tool   stable  true\n\n  \ncode_mode   under development  false\n";
    expect([...parseCodexFeatureNames(out)]).toEqual(["apps", "shell_tool", "code_mode"]);
  });
  it("이름 꼴이 아닌 줄(경고 문구 등)은 버린다", () => {
    expect([...parseCodexFeatureNames("WARNING: something odd\nplugins stable true")]).toEqual(["plugins"]);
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

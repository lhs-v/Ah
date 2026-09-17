import { describe, it, expect } from "vitest";
import { buildClaudeArgs, CLI_DEFAULT } from "@/notes/claude-args";
import {
  buildProviderCommand, providerLabel, resolveCodexExecutable, readProviderFlags, otherProvider, CODEX_PROMPT_PREFIX,
} from "@/notes/llm-provider";

const base = { model: null, codexModel: null, effort: null, cwd: "C:\\Claude\\Ah", outputFile: "C:\\tmp\\out.md", isWin: true, codexExecutable: "C:\\x\\codex.exe", env: { USERPROFILE: "C:\\Users\\u" } as unknown as NodeJS.ProcessEnv };

describe("llm-provider/buildProviderCommand — claude", () => {
  it("claude는 buildClaudeArgs와 바이트 동일·프롬프트 무변·stdout·라벨 cli-default", () => {
    const c = buildProviderCommand("claude", "P", { ...base, model: "sonnet", effort: "high", allowedTools: ["WebSearch"] });
    expect(c.args).toEqual(buildClaudeArgs("sonnet", "high", { allowedTools: ["WebSearch"] }));
    expect(c.file).toBe("claude.cmd"); expect(c.prompt).toBe("P"); expect(c.output).toEqual({ via: "stdout" });
    expect(c.label).toBe("claude:sonnet");
    expect(buildProviderCommand("claude", "P", { ...base, isWin: false }).file).toBe("claude");
    expect(buildProviderCommand("claude", "P", base).label).toBe(`claude:${CLI_DEFAULT}`);
  });
});
describe("llm-provider/buildProviderCommand — codex", () => {
  it("전역 플래그는 exec 앞, 도구 비활성·sandbox read-only·-m 기본 gpt-6-astra·-o 파일·프롬프트 접두", () => {
    const c = buildProviderCommand("codex", "P", base);
    expect(c.file).toBe("C:\\x\\codex.exe");
    expect(c.args).toEqual(["--ask-for-approval", "never", "exec", "-", "--ephemeral", "--ignore-user-config", "--skip-git-repo-check",
      "--sandbox", "read-only", "--disable", "browser_use", "--disable", "apps", "--disable", "computer_use", "--disable", "image_generation",
      "-C", "C:\\Claude\\Ah", "-m", "gpt-6-astra", "-o", "C:\\tmp\\out.md"]);
    expect(c.prompt).toBe(`${CODEX_PROMPT_PREFIX}\n\nP`);
    expect(c.output).toEqual({ via: "stdout-or-file", path: "C:\\tmp\\out.md" });
    expect(c.label).toBe("codex:gpt-6-astra");
    expect(c.env?.CODEX_HOME).toBe("C:\\Users\\u\\.codex");
  });
  it("--search는 allowedTools에 WebSearch가 있을 때만·exec 앞", () => {
    const c = buildProviderCommand("codex", "P", { ...base, allowedTools: ["WebSearch"] });
    expect(c.args.slice(0, 4)).toEqual(["--ask-for-approval", "never", "--search", "exec"]);
    expect(buildProviderCommand("codex", "P", { ...base, allowedTools: [] }).args).not.toContain("--search");
  });
  it("effort는 -c model_reasoning_effort=\"e\" 한 토큰·codexModel 지정 반영·CODEX_HOME 기존값 존중", () => {
    const c = buildProviderCommand("codex", "P", { ...base, effort: "high", codexModel: "gpt-5.5", env: { CODEX_HOME: "D:\\ch" } as unknown as NodeJS.ProcessEnv });
    expect(c.args).toContain('model_reasoning_effort="high"'); expect(c.args[c.args.indexOf("-m") + 1]).toBe("gpt-5.5");
    expect(c.args.every((a) => !/\s/.test(a) || a.startsWith("C:\\"))).toBe(true); // 공백 토큰 금지(경로 제외)
    expect(c.env?.CODEX_HOME).toBe("D:\\ch");
  });
  it("codex 실행 파일이 없으면 throw('codex CLI 없음')", () => {
    expect(() => buildProviderCommand("codex", "P", { ...base, codexExecutable: null })).toThrow("codex CLI 없음");
  });
});
describe("llm-provider/resolveCodexExecutable", () => {
  it("PATH 우선 → LOCALAPPDATA glob mtime 최신 → null", () => {
    expect(resolveCodexExecutable({ which: () => "C:\\p\\codex.cmd", localAppData: "C:\\L", glob: () => [] })).toBe("C:\\p\\codex.cmd");
    expect(resolveCodexExecutable({ which: () => null, localAppData: "C:\\L", glob: (d) => [{ path: `${d}\\a\\codex.exe`, mtimeMs: 1 }, { path: `${d}\\b\\codex.exe`, mtimeMs: 5 }] }))
      .toBe("C:\\L\\OpenAI\\Codex\\bin\\b\\codex.exe");
    expect(resolveCodexExecutable({ which: () => null, localAppData: undefined, glob: () => [] })).toBeNull();
  });
});
describe("llm-provider/readProviderFlags·otherProvider·providerLabel", () => {
  it("--provider codex·--no-fallback 파싱, 잘못된 값은 throw", () => {
    expect(readProviderFlags(["--provider", "codex", "--no-fallback"])).toEqual({ provider: "codex", noFallback: true });
    expect(readProviderFlags([])).toEqual({ provider: null, noFallback: false });
    expect(() => readProviderFlags(["--provider", "gpt"])).toThrow();
  });
  it("otherProvider·providerLabel", () => {
    expect(otherProvider("claude")).toBe("codex"); expect(otherProvider("codex")).toBe("claude");
    expect(providerLabel("codex", { model: null, codexModel: null })).toBe("codex:gpt-6-astra");
  });
});

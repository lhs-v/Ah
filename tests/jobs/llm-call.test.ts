/**
 * 공급자 호출 한 벌(실행 구조 리뉴얼 §3·§4 · Task 5) — 조립·폴백·기록값을 exec 주입으로 핀한다.
 * 실 CLI는 구독을 소모해 부를 수 없다: exec 목이 명령(label·args)을 받아 문자열을 돌려주거나 던진다.
 * 핵심 계약 셋: ① 주 칸 = 유효 정책, 폴백 칸 = 보조 공급자의 전역 칸 ② 답의 provider·model·effort =
 * **실제로 답한** 명령의 값(§1 provenance 결함) ③ 한도는 공급자를 실어 올라오고, 폴백이 답해도 관찰된다.
 * 결과 형상(LlmReply·PolicyCall)은 Task 4 (T4a) runners/types.ts 한 벌이다 — 여기서는 그 형상을 구현하는지만 본다.
 *
 * 폴백 칸의 원천은 유효 정책의 fallbackProvider·fallbackModel·fallbackEffort다(T2 수정 라운드 — resolveJobPolicy가
 * "보조 공급자의 전역 칸"을 이미 풀어 싣는다). 그래서 pol()은 그 칸을 resolveJobPolicy 규칙대로 전역(LLM)에서 파생한다.
 */
import { describe, it, expect } from "vitest";
import {
  llmCallSpec, slotFor, buildSlotCommand, createLlmCaller,
  type LlmCallPolicy, type LlmCallSpec, type LlmRunEnv, type ProviderSlot,
} from "@/jobs/llm-call";
import type { CallUsage, ExecResult } from "@/jobs/call-usage";
import type { LlmReply, PolicyCall } from "@/jobs/runners/types";
import { LimitError } from "@/notes/llm-limit";
import type { ProviderCommand } from "@/notes/llm-provider";
import type { LlmPolicy } from "@/jobs/policy";

const RUN: LlmRunEnv = {
  cwd: "C:\\Claude\\Ah", isWin: true, codexExecutable: "C:\\x\\codex.exe",
  env: { USERPROFILE: "C:\\Users\\u" } as unknown as NodeJS.ProcessEnv, outputFile: () => "C:\\tmp\\out.md",
};
type GlobalSlots = Pick<LlmPolicy, "claudeModel" | "claudeEffort" | "codexModel" | "codexEffort">;
const LLM: GlobalSlots = { claudeModel: "opus", claudeEffort: "max", codexModel: "gpt-6.2-sol", codexEffort: "medium" };
const NULL_LLM: GlobalSlots = { claudeModel: null, claudeEffort: null, codexModel: null, codexEffort: null };

/** 호출 조립이 읽는 정책(LlmCallPolicy) — 폴백 칸은 잡 정책 규칙(resolveJobPolicy: 폴백 켬이면 반대편 공급자의 전역 칸, 끔이면 셋 다 null)으로 파생.
 *  over에 폴백 칸을 직접 주면 그 값이 이긴다(검증 우회·라우팅된 정책 재현용). */
function pol(over: Partial<LlmCallPolicy> = {}, llm: GlobalSlots = LLM): LlmCallPolicy {
  const base: Pick<LlmCallPolicy, "provider" | "fallback" | "model" | "effort"> = { provider: "claude", fallback: true, model: "sonnet", effort: "high", ...over };
  const fb = base.fallback ? (base.provider === "claude" ? "codex" : "claude") : null;
  return {
    ...base,
    fallbackProvider: fb,
    fallbackModel: fb === "claude" ? llm.claudeModel : fb === "codex" ? llm.codexModel : null,
    fallbackEffort: fb === "claude" ? llm.claudeEffort : fb === "codex" ? llm.codexEffort : null,
    ...over,
  };
}

describe("llm-call/llmCallSpec — 주 칸은 유효 정책, 폴백 칸은 보조 공급자의 전역 칸", () => {
  const cases: [string, Partial<LlmCallPolicy>, LlmCallSpec][] = [
    ["claude 주 + 폴백 codex(전역 codex 칸)", {},
      { primary: { provider: "claude", model: "sonnet", effort: "high" }, secondary: { provider: "codex", model: "gpt-6.2-sol", effort: "medium" } }],
    ["codex 주 + 폴백 claude(전역 claude 칸 — 잡 덮어쓰기는 주 칸에만)", { provider: "codex", model: "gpt-6.1-terra", effort: "low" },
      { primary: { provider: "codex", model: "gpt-6.1-terra", effort: "low" }, secondary: { provider: "claude", model: "opus", effort: "max" } }],
    ["폴백 꺼짐 → 보조 없음", { fallback: false },
      { primary: { provider: "claude", model: "sonnet", effort: "high" }, secondary: null }],
    ["codex 모델 null → 실제로 넘기는 기본 모델", { provider: "codex", model: null, effort: null, fallback: false },
      { primary: { provider: "codex", model: "gpt-6.2-astra", effort: null }, secondary: null }],
    ["claude null·null → 플래그 미전달", { model: null, effort: null, fallback: false },
      { primary: { provider: "claude", model: null, effort: null }, secondary: null }],
    ["어휘 밖 값은 떨군다(claude 모델이 codex로 새지 않는다 · 사라진 effort minimal)", { provider: "codex", model: "sonnet", effort: "minimal", fallback: false },
      { primary: { provider: "codex", model: "gpt-6.2-astra", effort: null }, secondary: null }],
  ];
  it.each(cases)("%s", (_name, over, spec) => {
    expect(llmCallSpec(pol(over))).toEqual(spec);
  });
  it("전역 칸이 비어 있으면 폴백 칸도 비어 있다(claude = CLI 기본, codex = 기본 모델)", () => {
    expect(llmCallSpec(pol({ provider: "codex", model: null }, NULL_LLM)).secondary).toEqual({ provider: "claude", model: null, effort: null });
    expect(llmCallSpec(pol({}, NULL_LLM)).secondary).toEqual({ provider: "codex", model: "gpt-6.2-astra", effort: null });
  });
  it("폴백 칸도 어휘 밖 값은 떨군다(2차 방어 — 검증 우회 전역 행)", () => {
    expect(llmCallSpec(pol({ fallbackModel: "opus", fallbackEffort: "minimal" })).secondary)
      .toEqual({ provider: "codex", model: "gpt-6.2-astra", effort: null });
  });
  it("fallback 끔이면 폴백 칸이 남아 있어도 보조 없음(라우팅된 정책은 폴백 칸을 그대로 펼친 채 fallback만 끈다)", () => {
    expect(llmCallSpec(pol({ provider: "codex", fallback: false, fallbackProvider: "codex", fallbackModel: "gpt-6.2-sol" })).secondary).toBeNull();
  });
  it("slotFor — claude 모델에 codex 이름이 오면 null", () => {
    expect(slotFor("claude", "gpt-6.2-sol", "xhigh")).toEqual({ provider: "claude", model: null, effort: "xhigh" });
  });
  it("slotFor — codex effort는 11-15 표(codex 0.166 모델 캐시): max는 통과, 사라진 minimal·6-luna가 안 받는 ultra는 떨군다", () => {
    expect(slotFor("codex", "gpt-6.2-sol", "max")).toEqual({ provider: "codex", model: "gpt-6.2-sol", effort: "max" });
    expect(slotFor("codex", "gpt-6.2-sol", "minimal").effort).toBeNull();
    expect(slotFor("codex", "gpt-6.2-astra", "ultra").effort).toBeNull();
    // claude 쪽에도 minimal은 없다 — 공급자별 표가 섞이지 않는다.
    expect(slotFor("claude", "sonnet", "minimal").effort).toBeNull();
  });
  // 설계 §13.2 — agy는 모델과 effort를 한 낱말(gemini-4-neon-medium)로 넘기므로 둘 다 늘 찬다. 기록도 실제로 넘긴 값이다.
  it("slotFor — agy는 칸이 비거나 어휘 밖이면 neon · medium(CLI 기본으로 본 값)으로 채운다", () => {
    expect(slotFor("agy", "gemini-4-hydrogen", "low")).toEqual({ provider: "agy", model: "gemini-4-hydrogen", effort: "low" });
    expect(slotFor("agy", null, null)).toEqual({ provider: "agy", model: "gemini-4-neon", effort: "medium" });
    expect(slotFor("agy", "gpt-6.1-terra", "max")).toEqual({ provider: "agy", model: "gemini-4-neon", effort: "medium" });
  });
});

describe("llm-call/buildSlotCommand — 공급자 × 모델 × effort 인자", () => {
  // 잡 호출 고정 플래그(2026-12-04 — claude-args JOB_LEAN_FLAGS): MCP 없음 · 스킬 없음 · 세션 기록 없음.
  const LEAN = ["--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence"];
  it.each<[ProviderSlot, string[] | undefined, string[]]>([
    [{ provider: "claude", model: "sonnet", effort: "high" }, undefined, ["-p", "--output-format", "json", ...LEAN, "--model", "sonnet", "--effort", "high", "--tools", ""]],
    [{ provider: "claude", model: null, effort: null }, undefined, ["-p", "--output-format", "json", ...LEAN, "--tools", ""]],
    [{ provider: "claude", model: "opus", effort: null }, ["WebSearch"], ["-p", "--output-format", "json", ...LEAN, "--model", "opus", "--tools", "WebSearch", "--allowedTools", "WebSearch"]],
  ])("claude %j tools=%j", (slot, tools, args) => {
    expect(buildSlotCommand(slot, "P", tools, RUN).args).toEqual(args);
  });
  // 2026-12-04: 실행 환경이 아는 것(설치된 codex의 기능 목록 · claude 훅 끔 설정 파일)이 명령에 그대로 실린다.
  it("실행 환경의 codex 기능 목록·claude 설정 파일이 명령에 실린다", () => {
    const run2: LlmRunEnv = { ...RUN, codexFeatures: new Set(["apps", "plugins"]), claudeSettingsFile: "/tmp/ah-llm/claude-settings.json" };
    const codex = buildSlotCommand({ provider: "codex", model: "gpt-6.2-sol", effort: null }, "P", undefined, run2).args;
    expect(codex.filter((_, i, a) => a[i - 1] === "--disable")).toEqual(["apps", "plugins"]);
    const claude = buildSlotCommand({ provider: "claude", model: "sonnet", effort: null }, "P", undefined, run2).args;
    expect(claude.slice(claude.indexOf("--settings"), claude.indexOf("--settings") + 2)).toEqual(["--settings", "/tmp/ah-llm/claude-settings.json"]);
  });
  /** codex 인자 전체 — 전역 플래그(--search)는 exec 앞, -m <모델>, effort 있을 때만 -c model_reasoning_effort="<e>". */
  const codexArgs = (model: string, effort: string | null, search: boolean): string[] => [
    "--ask-for-approval", "never", ...(search ? ["--search"] : []), "exec", "--json", "-",
    "--ephemeral", "--ignore-user-config", "--skip-git-repo-check",
    "--sandbox", "read-only",
    "--disable", "browser_use", "--disable", "apps", "--disable", "computer_use", "--disable", "image_generation",
    "--disable", "shell_tool", "--disable", "view_image", "--disable", "goals", "--disable", "plugins", "--disable", "sleep_tool",
    "-C", RUN.cwd,
    "-m", model,
    ...(effort ? ["-c", `model_reasoning_effort="${effort}"`] : []),
    "-o", RUN.outputFile(),
  ];
  it.each<[ProviderSlot, string[] | undefined, string[]]>([
    [{ provider: "codex", model: "gpt-6.2-sol", effort: "high" }, undefined, codexArgs("gpt-6.2-sol", "high", false)],
    [{ provider: "codex", model: "gpt-6.2-astra", effort: null }, undefined, codexArgs("gpt-6.2-astra", null, false)],
    [{ provider: "codex", model: "gpt-6.2-astra", effort: "max" }, ["WebSearch"], codexArgs("gpt-6.2-astra", "max", true)],
  ])("codex %j tools=%j", (slot, tools, args) => {
    expect(buildSlotCommand(slot, "P", tools, RUN).args).toEqual(args);
  });
  it("칸이 섞이지 않는다 — claude 칸은 -m이 없고, codex 칸은 --model이 없다", () => {
    expect(buildSlotCommand({ provider: "claude", model: "sonnet", effort: null }, "P", undefined, RUN).args).not.toContain("-m");
    expect(buildSlotCommand({ provider: "codex", model: "gpt-6.2-sol", effort: null }, "P", undefined, RUN).args).not.toContain("--model");
  });
});

/** 실행 목의 답 — 글만 주면 사용량을 못 낸 호출(usage null)이다. */
const done = (text: string, usage: CallUsage | null = null, answeredId: string | null = null): ExecResult => ({ text, usage, answeredId });
type ExecStub = (cmd: ProviderCommand) => string | ExecResult;
const asResult = (r: string | ExecResult): ExecResult => (typeof r === "string" ? done(r) : r);

function harness(execImpl: ExecStub, run: LlmRunEnv = RUN) {
  const logs: string[] = [];
  const limits: LimitError[] = [];
  const calls: string[] = [];
  const caller = createLlmCaller({
    exec: (cmd) => { calls.push(cmd.label); return asResult(execImpl(cmd)); },
    run, log: (m) => logs.push(m), onLimit: (e) => limits.push(e),
  });
  return { caller, logs, limits, calls };
}
const SPEC = llmCallSpec(pol()); // claude:sonnet/high → 폴백 codex:gpt-6.2-sol/medium

describe("llm-call/createLlmCaller.call — 답의 provider·model·effort는 실제로 답한 명령의 값", () => {
  it("주 성공 → 주 칸 그대로, 보조는 부르지 않는다", () => {
    const h = harness(() => "A");
    expect(h.caller.call(SPEC, "P")).toEqual({ text: "A", provider: "claude", model: "sonnet", effort: "high", fellBack: false, usage: null, answeredId: null });
    expect(h.calls).toEqual(["claude:sonnet"]);
    expect(h.logs).toEqual([]);
  });
  it("주 throw → 보조 응답 → 보조 칸으로 기록(§1 provenance 결함의 핀) + 폴백 로그에 stderr 사유", () => {
    const h = harness((cmd) => {
      if (cmd.provider === "claude") throw Object.assign(new Error("Command failed"), { stderr: "auth expired\nline2" });
      return "B";
    });
    expect(h.caller.call(SPEC, "P")).toEqual({ text: "B", provider: "codex", model: "gpt-6.2-sol", effort: "medium", fellBack: true, usage: null, answeredId: null });
    expect(h.calls).toEqual(["claude:sonnet", "codex:gpt-6.2-sol"]);
    expect(h.logs[0]).toContain("폴백: claude:sonnet 실패(auth expired | line2) → codex:gpt-6.2-sol 응답");
  });
  it("주 빈 응답도 폴백 사유 — 로그 사유는 '빈 응답'", () => {
    const h = harness((cmd) => (cmd.provider === "claude" ? "  " : "B"));
    expect(h.caller.call(SPEC, "P").provider).toBe("codex");
    expect(h.logs[0]).toContain("실패(빈 응답)");
  });
  // 호출 종류 설계 §8 — codex는 `--json`으로 불러 실패를 stdout 사건 줄로 말한다: 폴백 로그의 사유는 error · turn.failed 사건의 글이고 stderr 배너 · JSON 꼬리가 아니다.
  describe("주 codex의 실패 사유 — --json 사건 줄", () => {
    const ev = (type: string, rest: Record<string, unknown> = {}) => JSON.stringify({ type, ...rest });
    const CODEX_SPEC = llmCallSpec(pol({ provider: "codex", model: "gpt-6.2-sol", effort: "low" })); // 폴백은 전역 claude 칸(opus)
    const codexFails = (over: { stdout?: string; stderr?: string }) => harness((cmd) => {
      if (cmd.provider === "codex") throw Object.assign(new Error("Command failed: codex exec"), { status: 1, stdout: "", stderr: "", ...over });
      return "B";
    });

    it("오류 사건의 글이 사유다 — stderr에 배너가 있어도 · error와 turn.failed가 되풀이한 글은 한 번만", () => {
      const message = "stream disconnected before completion";
      const h = codexFails({
        stdout: [ev("thread.started", { thread_id: "t" }), ev("error", { message }), ev("turn.failed", { error: { message } })].join("\n"),
        stderr: "Reading prompt from stdin...\nWARNING: banner",
      });
      expect(h.caller.call(CODEX_SPEC, "P")).toMatchObject({ provider: "claude", fellBack: true });
      expect(h.logs[0]).toBe(`폴백: codex:gpt-6.2-sol 실패(${message}) → claude:opus 응답`);
    });

    it("오류 사건이 없으면 종전대로 stderr가 사유다(사건 줄에 답만 있어도)", () => {
      const h = codexFails({ stdout: ev("item.completed", { item: { type: "agent_message", text: "답 일부" } }), stderr: "auth expired\nline2" });
      h.caller.call(CODEX_SPEC, "P");
      expect(h.logs[0]).toContain("폴백: codex:gpt-6.2-sol 실패(auth expired | line2) → claude:opus 응답");
    });

    it("stderr도 오류 사건도 없으면 실행 실패 사유(formatRunError — stdout 꼬리)로 간다", () => {
      const h = codexFails({ stdout: "WARNING: 배너만" });
      h.caller.call(CODEX_SPEC, "P");
      expect(h.logs[0]).toContain("stdout: WARNING: 배너만");
    });

    it("사유는 뒤 300자 · 한 줄이다", () => {
      const h = codexFails({ stdout: ev("error", { message: `${"앞 ".repeat(300)}\n진짜 사유` }) });
      h.caller.call(CODEX_SPEC, "P");
      const reason = /실패\((.*)\) → /.exec(h.logs[0])?.[1] ?? "";
      expect(reason.length).toBeLessThanOrEqual(300);
      expect(reason.endsWith("| 진짜 사유")).toBe(true);
      expect(reason).not.toContain("\n");
    });
  });
  it("주 한도 → 보조 응답: 호출은 성공하지만 onLimit이 주 공급자 한도를 알린다(정지 기록용 — R25)", () => {
    const h = harness((cmd) => {
      if (cmd.provider === "claude") throw new LimitError("claude", null, "usage limit");
      return "B";
    });
    const r = h.caller.call(SPEC, "P");
    expect([r.provider, r.fellBack]).toEqual(["codex", true]);
    expect(h.limits.map((e) => [e.provider, e.resetAt])).toEqual([["claude", null]]);
    expect(h.logs[0]).toContain("한도(claude · 재설정 미상)");
  });
  it("둘 다 한도 → 보조의 LimitError(provider=codex)가 올라오고 onLimit은 두 공급자 모두", () => {
    const h = harness((cmd) => { throw new LimitError(cmd.provider, null, "rate limit"); });
    let thrown: unknown;
    try { h.caller.call(SPEC, "P"); } catch (e) { thrown = e; }
    expect(thrown).toBeInstanceOf(LimitError);
    expect((thrown as LimitError).provider).toBe("codex");
    expect(h.limits.map((e) => e.provider)).toEqual(["claude", "codex"]);
  });
  it("폴백 꺼짐 + 한도 → 주의 LimitError(provider=claude) 그대로, 호출 1회 · onLimit도 resetAt을 싣는다", () => {
    const h = harness(() => { throw new LimitError("claude", new Date("2026-09-23T10:00:00Z"), "usage limit"); });
    let thrown: unknown;
    try { h.caller.call(llmCallSpec(pol({ fallback: false })), "P"); } catch (e) { thrown = e; }
    expect((thrown as LimitError).provider).toBe("claude");
    expect((thrown as LimitError).resetAt?.toISOString()).toBe("2026-09-23T10:00:00.000Z");
    expect(h.limits.map((e) => e.resetAt?.toISOString())).toEqual(["2026-09-23T10:00:00.000Z"]);
    expect(h.calls).toHaveLength(1);
  });
  it("보조 조립 불가(codex 미설치)는 주 공급자만으로 진행 — 경고는 caller당 1회", () => {
    const h = harness(() => "A", { ...RUN, codexExecutable: null });
    h.caller.call(SPEC, "P");
    const r = h.caller.call(SPEC, "Q");
    expect(r).toEqual({ text: "A", provider: "claude", model: "sonnet", effort: "high", fellBack: false, usage: null, answeredId: null });
    expect(h.logs.filter((l) => l.includes("폴백 공급자 조립 불가(codex)"))).toHaveLength(1);
  });
});

// 설계 §8 — 실행 계약이 "답 본문"에서 "답 본문 + 사용량"이 됐다. 호출기는 사용량을 만들지도 합치지도 않고, **실제로 답한 명령**의 것을 그대로 답에 싣는다
// (센 값을 종류별 칸에 더하는 것은 러너의 추적기 — runners/common.ts trackLlm).
// 호출 종류 설계 §13.3 · §13.5 — agy를 조립하지 못하면(실행 파일이 없는 설치본 · 프롬프트가 인자 상한을 넘음) 그 호출은 폴백 공급자만 부른다. 주가 답하지 못한 것과 같아 fellBack이다.
describe("llm-call/createLlmCaller.call — 주 공급자를 조립하지 못하면 폴백만", () => {
  const AGY_SPEC = llmCallSpec(pol({ provider: "agy", model: "gemini-4-neon", effort: "medium", fallback: true, fallbackProvider: "codex", fallbackModel: "gpt-6.1-terra", fallbackEffort: "low" }));
  it("agy 실행 파일이 없으면 codex만 부른다 — 기록은 codex 칸 · fellBack · 조립 불가 알림은 사유마다 1회", () => {
    const h = harness(() => "B", { ...RUN, isWin: false }); // agyExecutable이 없다
    expect(h.caller.call(AGY_SPEC, "P")).toEqual({ text: "B", provider: "codex", model: "gpt-6.1-terra", effort: "low", fellBack: true, usage: null, answeredId: null });
    expect(h.calls).toEqual(["codex:gpt-6.1-terra"]);
    h.caller.call(AGY_SPEC, "P2");
    expect(h.logs.filter((l) => l.includes("주 공급자 조립 불가(agy)"))).toHaveLength(1);
    expect(h.logs[0]).toContain("agy CLI 없음");
  });
  it("agy가 있으면 agy가 주다", () => {
    const h = harness(() => "A", { ...RUN, isWin: false, agyExecutable: "/Users/u/.local/bin/agy" });
    expect(h.caller.call(AGY_SPEC, "P")).toMatchObject({ text: "A", provider: "agy", model: "gemini-4-neon", effort: "medium", fellBack: false });
    expect(h.calls).toEqual(["agy:gemini-4-neon"]);
  });
  it("폴백이 없으면 조립 실패를 그대로 던진다(지금 규칙 — 부를 공급자가 없다)", () => {
    const noFallback = llmCallSpec(pol({ provider: "agy", model: "gemini-4-neon", effort: "medium", fallback: false }));
    expect(() => harness(() => "B", { ...RUN, isWin: false }).caller.call(noFallback, "P")).toThrow(/agy CLI 없음/);
  });
});

describe("llm-call/createLlmCaller.call — 답에 실리는 사용량 · 답한 모델 id", () => {
  const CLAUDE_USE: CallUsage = { input: 30, cached: 20, cacheWrite: 5, output: 7, reasoning: 0, webSearch: 1 };
  const CODEX_USE: CallUsage = { input: 900, cached: 800, cacheWrite: 0, output: 50, reasoning: 20, webSearch: 0 };

  it("주가 답하면 주의 사용량 · 답한 모델 id가 그대로 실린다(model은 요청한 칸이고 answeredId는 CLI가 알려 준 id다)", () => {
    const h = harness(() => done("A", CLAUDE_USE, "claude-sonnet-5-5"));
    expect(h.caller.call(SPEC, "P")).toEqual({ text: "A", provider: "claude", model: "sonnet", effort: "high", fellBack: false, usage: CLAUDE_USE, answeredId: "claude-sonnet-5-5" });
  });
  it("폴백이 답하면 보조의 사용량이다 — 주의 것이 섞이지 않는다(codex는 답한 id를 안 준다)", () => {
    const h = harness((cmd) => (cmd.provider === "claude" ? done("  ", CLAUDE_USE, "claude-sonnet-5-5") : done("B", CODEX_USE)));
    expect(h.caller.call(SPEC, "P")).toEqual({ text: "B", provider: "codex", model: "gpt-6.2-sol", effort: "medium", fellBack: true, usage: CODEX_USE, answeredId: null });
  });
  it("사용량을 못 낸 호출은 usage null이다 — 0을 지어내지 않는다", () => {
    const h = harness(() => done("A", null, null));
    expect(h.caller.call(SPEC, "P")).toMatchObject({ usage: null, answeredId: null });
  });
  it("forPolicy 호출(PolicyCall)도 같은 값을 싣는다 — 큰 모델로 다시 부른 호출도", async () => {
    const h = harness(() => done("C", CODEX_USE));
    const r = await h.caller.forPolicy(pol({ provider: "codex", model: "gpt-6.2-sol", fallback: false, escalation: { model: null, effort: null } }))("P", { strong: true });
    expect(r).toMatchObject({ text: "C", usage: CODEX_USE, answeredId: null });
  });
});

describe("llm-call/createLlmCaller — 관찰 통로의 고장은 호출 판정을 바꾸지 않는다", () => {
  it("onLimit이 던져도 폴백은 진행되고 사유·고장은 로그에 남는다", () => {
    const logs: string[] = [];
    const caller = createLlmCaller({
      exec: (cmd) => { if (cmd.provider === "claude") throw new LimitError("claude", null, "usage limit"); return done("B"); },
      run: RUN, log: (m) => logs.push(m), onLimit: () => { throw new Error("db down"); },
    });
    expect(caller.call(SPEC, "P")).toMatchObject({ text: "B", provider: "codex", fellBack: true });
    expect(logs.some((l) => l.includes("onLimit 실패(claude): db down"))).toBe(true);
    expect(logs.some((l) => l.includes("폴백: claude:sonnet 실패(한도(claude · 재설정 미상))"))).toBe(true);
  });
  it("onLimit이 던져도 폴백 끔이면 원래 LimitError가 올라온다(blocked 판정 유지)", () => {
    const caller = createLlmCaller({
      exec: () => { throw new LimitError("claude", null, "usage limit"); },
      run: RUN, log: () => {}, onLimit: () => { throw new Error("db down"); },
    });
    expect(() => caller.call(llmCallSpec(pol({ fallback: false })), "P")).toThrow(LimitError);
  });
});

/** 한도가 아닌 공급자 고장의 회로 차단 재료(10-05 — loop.ts advanceProviderStreaks). */
describe("llm-call/createLlmCaller — onResult: 명령 1회의 성공·한도 아닌 실패를 공급자별로 알린다", () => {
  function observed(execImpl: ExecStub, onResult?: (p: string, ok: boolean) => void) {
    const seen: [string, boolean][] = [];
    const logs: string[] = [];
    const caller = createLlmCaller({
      exec: (cmd) => asResult(execImpl(cmd)), run: RUN, log: (m) => logs.push(m), onLimit: () => {},
      onResult: onResult ?? ((p, ok) => { seen.push([p, ok]); }),
    });
    return { caller, seen, logs };
  }
  it("주 성공 → [claude, true] 한 번", () => {
    const h = observed(() => "A");
    h.caller.call(SPEC, "P");
    expect(h.seen).toEqual([["claude", true]]);
  });
  it("주 고장(인증 만료 등) → 보조 응답: 주의 실패와 보조의 성공이 따로 온다", () => {
    const h = observed((cmd) => { if (cmd.provider === "claude") throw new Error("401 auth expired"); return "B"; });
    h.caller.call(SPEC, "P");
    expect(h.seen).toEqual([["claude", false], ["codex", true]]);
  });
  it("한도는 onResult에 오지 않는다(onLimit의 몫) · 빈 응답은 어느 쪽도 아니다", () => {
    const limit = observed((cmd) => { if (cmd.provider === "claude") throw new LimitError("claude", null, "usage limit"); return "B"; });
    limit.caller.call(SPEC, "P");
    expect(limit.seen).toEqual([["codex", true]]);
    const empty = observed((cmd) => (cmd.provider === "claude" ? " " : "B"));
    empty.caller.call(SPEC, "P");
    expect(empty.seen).toEqual([["codex", true]]);
  });
  it("onResult가 던져도 호출 판정은 그대로 — 로그만", () => {
    const h = observed(() => "A", () => { throw new Error("observer down"); });
    expect(h.caller.call(SPEC, "P").text).toBe("A");
    expect(h.logs.some((l) => l.includes("onResult 실패(claude): observer down"))).toBe(true);
  });
});

describe("llm-call/forPolicy — 정책 하나를 닫은 PolicyCall(종류를 모른다 — Task 4 (T4a) runners/types 형상)", () => {
  it("어휘 밖 값을 떨구면 (공급자·칸·값)마다 로그 1회 — 값이 조용히 사라지지 않는다", async () => {
    const h = harness(() => "A");
    const bad = pol({ provider: "codex", model: "sonnet", effort: "minimal", fallback: false });
    await h.caller.forPolicy(bad)("P", {});
    await h.caller.forPolicy(bad)("Q", {});
    const drops = h.logs.filter((l) => l.startsWith("어휘 밖"));
    expect(drops).toEqual([
      '어휘 밖 model 떨굼(codex: "sonnet") — CLI 기본으로 호출(1회만 알림)',
      '어휘 밖 effort 떨굼(codex: "minimal") — CLI 기본으로 호출(1회만 알림)',
    ]);
    // 정상 값(codex 모델 null → 기본 모델)은 떨굼이 아니다.
    await h.caller.forPolicy(pol({ provider: "codex", model: null, effort: null, fallback: false }))("R", {});
    expect(h.logs.filter((l) => l.startsWith("어휘 밖"))).toHaveLength(2);
  });
  it("allowedTools(readonly)를 통과시키고 LlmReply를 돌려준다", async () => {
    const seen: string[][] = [];
    const h = harness((cmd) => { seen.push(cmd.args); return "C"; });
    // 타입 핀: forPolicy의 반환은 runners/types의 PolicyCall 자리에 그대로 들어간다(readonly allowedTools).
    const callLlm: PolicyCall = h.caller.forPolicy(pol({ provider: "codex", model: null, effort: "low", fallback: false }));
    const tools: readonly string[] = ["WebSearch"];
    const r: LlmReply = await callLlm("P", { allowedTools: tools });
    expect(r).toEqual({ text: "C", provider: "codex", model: "gpt-6.2-astra", effort: "low", fellBack: false, usage: null, answeredId: null });
    expect(seen[0]).toContain("--search");
  });
  it("정책의 폴백 칸으로 보조를 조립한다 — 주 실패 시 답은 보조(전역 claude) 칸 값", async () => {
    const h = harness((cmd) => { if (cmd.provider === "codex") throw new Error("boom"); return "D"; });
    const r = await h.caller.forPolicy(pol({ provider: "codex", model: "gpt-6.2-sol", effort: "low" }))("P", {});
    expect(r).toEqual({ text: "D", provider: "claude", model: "opus", effort: "max", fellBack: true, usage: null, answeredId: null });
  });
});

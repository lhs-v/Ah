/**
 * llm-exec의 순수 조립(DEP0190 제거 — 2026-09-24 이월 묶음 d). win32는 셸 경유라 Node가 file·args를 인용 없이 공백으로
 * 이었다(그리고 args를 넘기면 DEP0190 경고를 찍는다). 그래서 win32는 **우리가 한 문자열로 잇고 args는 비운다** — Node가
 * 하던 이음과 같은 명령줄이라 동작은 같고, 인용 규칙(공백 든 토큰만 감쌈·이미 감싼 토큰 유지)은 여기서 핀한다.
 * 실제 spawn은 하지 않는다(공급자 CLI 호출 금지).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, it, expect } from "vitest";
import { MISSING_RECHECK_MS, buildShellCommandLine, execCommand, execPlan, llmWorkspace, parseCodexFeatureNames, rememberExecutable } from "@/jobs/llm-exec";
import { CLAUDE_JOB_SETTINGS } from "@/notes/claude-args";
import { LimitError } from "@/notes/llm-limit";
import type { ProviderCommand } from "@/notes/llm-provider";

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
    expect(out.text.trim()).toBe(fs.realpathSync(work));
  });
});

// 설계 §8 — 실행 계약이 "답 본문"에서 "답 본문 + 사용량"이 됐다. 공급자 CLI 대신 /bin/sh가 실측한 사건 줄 · 봉투를 그대로 찍는다(POSIX 전용 · 공급자 호출 없음).
const ev = (type: string, rest: Record<string, unknown> = {}) => JSON.stringify({ type, ...rest });
const TURN = ev("turn.completed", { usage: { input_tokens: 120, cached_input_tokens: 100, output_tokens: 30, reasoning_output_tokens: 10 } });
const SEARCH = ev("item.completed", { item: { id: "s", type: "web_search", query: "q" } });
const events = [ev("thread.started", { thread_id: "t" }), ev("turn.started"), SEARCH, TURN].join("\n");
const eventsWithAgentMessage = (text: string) =>
  [ev("thread.started", { thread_id: "t" }), ev("item.completed", { item: { id: "m", type: "agent_message", text } }), TURN].join("\n");
const CODEX_USE = { input: 120, cached: 100, cacheWrite: 0, output: 30, reasoning: 10, webSearch: 1 };

/** 가짜 공급자 — 표준출력(`$1`)을 찍고, 쓸 글이 있으면 -o 경로(`$3`)에 `$2`를 쓰고, 표준오류(`$4`)를 찍고, `$5`로 끝난다. 글은 인자로 넘겨 셸 인용을 피한다. */
const FAKE_CLI = '[ "$6" = 1 ] && printf %s "$2" > "$3"; printf %s "$1"; printf %s "$4" >&2; exit "$5"';
const fakeArgs = (stdout: string, outText: string | null, outPath: string, stderr: string, exit: number) =>
  ["-c", FAKE_CLI, "sh", stdout, outText ?? "", outPath, stderr, String(exit), outText == null ? "0" : "1"];

const madeDirs: string[] = [];
afterAll(() => { for (const d of madeDirs) fs.rmSync(d, { recursive: true, force: true }); });

/** codex 흉내 — stdout은 `--json` 사건 줄 · 답은 -o 파일(`outFile` 없음·null = 파일을 안 쓴다 · "" = 빈 파일). */
function codexCmd(o: { stdout: string; outFile?: string | null; stderr?: string; exit?: number }): ProviderCommand {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ah-exec-test-"));
  madeDirs.push(dir);
  const outPath = path.join(dir, "out.md");
  return {
    provider: "codex", file: "/bin/sh", args: fakeArgs(o.stdout, o.outFile === undefined ? null : o.outFile, outPath, o.stderr ?? "", o.exit ?? 0),
    prompt: "", output: { via: "file-with-events", path: outPath }, label: "codex:t", cwd: llmWorkspace().work,
  };
}
/** claude 흉내 — stdout이 봉투다. */
function claudeCmd(o: { stdout: string; stderr?: string; exit?: number }): ProviderCommand {
  return {
    provider: "claude", file: "/bin/sh", args: fakeArgs(o.stdout, null, "", o.stderr ?? "", o.exit ?? 0),
    prompt: "", output: { via: "stdout" }, label: "claude:t", cwd: llmWorkspace().work,
  };
}
const outPathOf = (cmd: ProviderCommand) => (cmd.output as { path: string }).path;
function catchErr(fn: () => unknown): unknown {
  try { fn(); } catch (e) { return e; }
  return undefined;
}

describe.skipIf(process.platform === "win32")("execCommand(codex) — 답은 -o 파일 · 사용량은 사건 줄", () => {
  it("codex 답은 표준출력에 사건 줄이 있어도 -o 파일에서 읽는다", () => {
    expect(execCommand(codexCmd({ stdout: events, outFile: "답" })).text).toBe("답");
    expect(execCommand(codexCmd({ stdout: eventsWithAgentMessage("대신 답"), outFile: "" })).text).toBe("대신 답");
  });

  it("파일이 비었거나 안 써졌을 때만 사건 줄의 마지막 agent_message — 그것도 없으면 빈 답(폴백 규칙이 빈 응답으로 읽는다)", () => {
    expect(execCommand(codexCmd({ stdout: eventsWithAgentMessage("사건 줄의 답"), outFile: null })).text).toBe("사건 줄의 답");
    expect(execCommand(codexCmd({ stdout: eventsWithAgentMessage("사건 줄의 답"), outFile: "  \n" })).text).toBe("사건 줄의 답");
    expect(execCommand(codexCmd({ stdout: eventsWithAgentMessage("사건 줄의 답"), outFile: "파일의 답" })).text).toBe("파일의 답"); // 파일이 이긴다
    expect(execCommand(codexCmd({ stdout: events, outFile: "" })).text).toBe("");
    expect(execCommand(codexCmd({ stdout: "", outFile: null })).text).toBe("");
  });

  it("답과 함께 사용량을 돌려준다 — 토큰 · 웹 검색 수는 사건 줄에서(codex는 답한 모델 id를 안 준다)", () => {
    expect(execCommand(codexCmd({ stdout: events, outFile: "답" }))).toEqual({ text: "답", usage: CODEX_USE, answeredId: null });
  });

  it("사건 줄에 사용량이 없으면 usage null — 답은 그대로 받는다(옛 CLI · 깨진 줄: 0을 지어내지 않는다)", () => {
    expect(execCommand(codexCmd({ stdout: "WARNING: 배너\n{깨짐", outFile: "답" }))).toEqual({ text: "답", usage: null, answeredId: null });
    expect(execCommand(codexCmd({ stdout: "", outFile: "답" }))).toEqual({ text: "답", usage: null, answeredId: null });
  });

  it("답 파일은 성공해도 실패해도 지운다", () => {
    const ok = codexCmd({ stdout: events, outFile: "답" });
    execCommand(ok);
    expect(fs.existsSync(outPathOf(ok))).toBe(false);
    const failed = codexCmd({ stdout: events, outFile: "반쯤 쓴 답", stderr: "boom", exit: 1 });
    expect(catchErr(() => execCommand(failed))).toBeInstanceOf(Error);
    expect(fs.existsSync(outPathOf(failed))).toBe(false);
  });

  // 사건 줄에는 모델의 답이 그대로 실린다 — 답에 한도 낱말이 들어 있다고 한도로 읽으면 멀쩡한 논문 하나가 백로그 전체를 세운다(llm-limit §8.5와 같은 규율).
  it("답 글에 'rate limit'이 있어도 시간 초과 오류를 한도로 잘못 보지 않는다", () => {
    const err = catchErr(() => execCommand(codexCmd({ stdout: eventsWithAgentMessage("rate limit 문서를 요약"), stderr: "timed out", exit: 1 })));
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(LimitError);
  });

  it("한도는 stderr 또는 error · turn.failed 사건의 글로만 판정한다", () => {
    const viaEvent = catchErr(() => execCommand(codexCmd({
      stdout: [ev("error", { message: "You've hit your usage limit. Try again later." }), ev("turn.failed", { error: { message: "usage limit" } })].join("\n"), exit: 1,
    })));
    expect(viaEvent).toBeInstanceOf(LimitError);
    expect((viaEvent as LimitError).provider).toBe("codex");
    expect((viaEvent as LimitError).message).toContain("usage limit");

    const viaFailed = catchErr(() => execCommand(codexCmd({ stdout: ev("turn.failed", { error: { message: "Too many requests" } }), exit: 1 })));
    expect(viaFailed).toBeInstanceOf(LimitError);

    const viaStderr = catchErr(() => execCommand(codexCmd({ stdout: events, stderr: "WARNING …\nError: too many requests", exit: 1 })));
    expect(viaStderr).toBeInstanceOf(LimitError);

    // 같은 사건 줄에 한도 글이 답으로만 있으면(오류 사건 없음) 한도가 아니다
    const answerOnly = catchErr(() => execCommand(codexCmd({ stdout: eventsWithAgentMessage("You've hit your usage limit"), stderr: "Error: boom", exit: 1 })));
    expect(answerOnly).not.toBeInstanceOf(LimitError);
  });

  it("실패한 호출은 사용량을 돌려주지 않는다 — 던진다(센 값은 답이 온 호출만)", () => {
    expect(catchErr(() => execCommand(codexCmd({ stdout: events, outFile: "답", stderr: "boom", exit: 2 })))).toBeInstanceOf(Error);
  });
});

describe.skipIf(process.platform === "win32")("execCommand(claude) — 본문 · 사용량 · 답한 모델은 봉투 하나에서", () => {
  // 2026-12-06 실측 봉투(tests/fixtures/claude/websearch-envelope-2026-12-06.json — 운영 인자 그대로 한 번 부른 claude): 맨 위 usage는 주 모델(sonnet)만 싣고 웹 검색 수가 0이다.
  // 웹 검색은 하위 호출 모델(haiku)이 해서 modelUsage에만 잡힌다 — 그래서 사용량은 modelUsage 전체의 합이다(call-usage.ts).
  const PROBE = JSON.parse(fs.readFileSync(path.join(process.cwd(), "tests/fixtures/claude/websearch-envelope-2026-12-06.json"), "utf8")) as Record<string, unknown>;
  const { modelUsage } = PROBE;
  const PROBE_USAGE = { input: 4 + 7040 + 5423 + 11646, cached: 7040, cacheWrite: 5423, output: 131 + 470, reasoning: 177, webSearch: 1 };

  it("실측 봉투를 풀어 본문 · 사용량(modelUsage 전체) · 답한 모델 id를 돌려준다 — 웹 검색 1은 맨 위 usage가 아니라 haiku 칸에서 온다", () => {
    const out = execCommand(claudeCmd({ stdout: JSON.stringify(PROBE) }));
    expect(out).toEqual({ text: PROBE.result, usage: PROBE_USAGE, answeredId: "claude-sonnet-5-5" });
  });

  it("봉투에 modelUsage가 없거나 봉투가 아니면 usage null — 본문은 그대로(옛 CLI · 수동 산출물 · 맨 위 usage만 있어도 지어내지 않는다)", () => {
    expect(execCommand(claudeCmd({ stdout: JSON.stringify({ result: "x" }) }))).toEqual({ text: "x", usage: null, answeredId: null });
    expect(execCommand(claudeCmd({ stdout: JSON.stringify({ result: "x", usage: PROBE.usage }) }))).toEqual({ text: "x", usage: null, answeredId: null });
    expect(execCommand(claudeCmd({ stdout: "그냥 글" }))).toEqual({ text: "그냥 글", usage: null, answeredId: null });
  });

  it("오류 봉투는 던진다 — 한도면 LimitError · 사용량은 아무 데도 안 간다", () => {
    const limit = catchErr(() => execCommand(claudeCmd({ stdout: JSON.stringify({ is_error: true, api_error_status: 429, result: "usage limit reached|1788310000", usage: PROBE.usage, modelUsage }) })));
    expect(limit).toBeInstanceOf(LimitError);
    expect(catchErr(() => execCommand(claudeCmd({ stdout: JSON.stringify({ is_error: true, api_error_status: 500, result: "internal", usage: PROBE.usage, modelUsage }) })))).not.toBeInstanceOf(LimitError);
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

// 호출 종류 설계 §13.4 · §13.5 — agy: 답은 stdout의 JSON 봉투. 답이 없으면 `agy usage --json`으로 한도를 가르고, 끝나면 그 대화만 지운다.
// 가짜 CLI(/bin/sh)가 봉투를 찍고, 한도 확인 · 대화 지우기도 가짜 명령으로 끼운다(공급자 호출 없음).
describe.skipIf(process.platform === "win32")("execCommand(agy) — 봉투 · 한도 · 대화 지우기", () => {
  const envelope = (o: Record<string, unknown> = {}) => JSON.stringify({
    conversation_id: "conv-1", status: "SUCCESS", response: "답", num_turns: 1,
    usage: { input_tokens: 1000, output_tokens: 20, thinking_tokens: 15, cache_read_tokens: 0, total_tokens: 1020 }, ...o,
  });
  const quota = (weekly: number, fiveHour: number) => JSON.stringify({ command: { data: { groups: [{ name: "Gemini Models", buckets: [
    { id: "gemini-weekly", window: "weekly", remaining_fraction: weekly, reset_time: "2026-12-15T14:34:14Z" },
    { id: "gemini-5h", window: "5h", remaining_fraction: fiveHour, reset_time: "2026-12-09T09:48:58Z" },
  ] }] } } });
  /** agy 흉내 — stdout이 봉투다. quota = `agy usage --json`의 출력(null = 그 명령이 실패) · 지운 대화 id는 cleanLog 파일에 줄마다 쌓인다(cleanFails = 지우기 명령이 실패). */
  function agyCmd(o: { stdout: string; stderr?: string; exit?: number; quota?: string | null; cleanFails?: boolean }): { cmd: ProviderCommand; cleaned: () => string[] } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ah-exec-agy-"));
    madeDirs.push(dir);
    const log = path.join(dir, "cleaned.txt");
    const cmd: ProviderCommand = {
      provider: "agy", file: "/bin/sh", args: fakeArgs(o.stdout, null, "", o.stderr ?? "", o.exit ?? 0),
      prompt: "", label: "agy:t", cwd: llmWorkspace().work,
      output: {
        via: "agy-json",
        quota: o.quota === null ? { file: "/bin/sh", args: ["-c", "exit 3"] } : { file: "/bin/sh", args: ["-c", 'printf %s "$0"', o.quota ?? quota(0.9, 1)] },
        clean: o.cleanFails ? { file: "/bin/sh", args: ["-c", "exit 1", "x"] } : { file: "/bin/sh", args: ["-c", 'printf "%s\\n" "$1" >> "$0"', log] },
      },
    };
    return { cmd, cleaned: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter((l) => l !== "") : []) };
  }

  it("답 · 사용량(검색 수는 모름 null) · 답한 모델 id 없음 — 그 대화를 지운다", () => {
    const a = agyCmd({ stdout: envelope() });
    expect(execCommand(a.cmd)).toEqual({ text: "답", usage: { input: 1000, cached: 0, cacheWrite: 0, output: 20, reasoning: 15, webSearch: null }, answeredId: null });
    expect(a.cleaned()).toEqual(["conv-1"]);
  });

  it("빈 답이고 Gemini 주간이 0이면 한도(주간이 다시 차는 시각) — 대화는 지운다", () => {
    const a = agyCmd({ stdout: envelope({ response: "" }), quota: quota(0, 0.5) });
    const err = catchErr(() => execCommand(a.cmd));
    expect(err).toBeInstanceOf(LimitError);
    expect(err).toMatchObject({ provider: "agy", resetAt: new Date("2026-12-15T14:34:14Z") });
    expect(a.cleaned()).toEqual(["conv-1"]);
  });

  it("비정상 종료여도 5시간 창이 0이면 한도(5시간 창의 시각)", () => {
    const err = catchErr(() => execCommand(agyCmd({ stdout: "", stderr: "quota", exit: 1, quota: quota(0.3, 0) }).cmd));
    expect(err).toMatchObject({ provider: "agy", resetAt: new Date("2026-12-09T09:48:58Z") });
  });

  it("한도가 아니면: SUCCESS인 빈 답은 빈 답 그대로(폴백 규칙이 빈 응답으로 읽는다) · 다른 상태는 일반 실패 · 비정상 종료는 원 예외", () => {
    expect(execCommand(agyCmd({ stdout: envelope({ response: "  " }) }).cmd).text).toBe("");
    const bad = catchErr(() => execCommand(agyCmd({ stdout: envelope({ status: "ERROR", response: "x" }) }).cmd));
    expect(bad).toBeInstanceOf(Error);
    expect(bad).not.toBeInstanceOf(LimitError);
    expect((bad as Error).message).toContain("ERROR");
    const died = catchErr(() => execCommand(agyCmd({ stdout: "", stderr: "login expired", exit: 2 }).cmd));
    expect(died).not.toBeInstanceOf(LimitError);
    expect(String((died as { stderr?: unknown }).stderr)).toContain("login expired");
  });

  it("한도 확인이 실패하면 한도로 지어내지 않는다 — 원래 실패 그대로", () => {
    const err = catchErr(() => execCommand(agyCmd({ stdout: envelope({ response: "" , status: "ERROR" }), quota: null }).cmd));
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(LimitError);
  });

  // 빈 답인데 한도인지도 모르면 실패로 던진다 — 빈 답은 회로 차단이 세지 않아, 한도 확인이 늘 실패하는 고장에서 agy가 영영 정지되지 않고 호출마다 agy · 한도 확인 · codex를 다 치른다.
  it("SUCCESS인 빈 답이어도 한도 확인을 못 읽으면 일반 실패(한도 아님) — 회로 차단이 센다", () => {
    const err = catchErr(() => execCommand(agyCmd({ stdout: envelope({ response: "" }), quota: null }).cmd));
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(LimitError);
    expect((err as Error).message).toContain("한도 확인");
  });

  it("봉투 앞에 다른 줄(갱신 안내 등)이 있어도 마지막 JSON 줄을 봉투로 읽는다", () => {
    expect(execCommand(agyCmd({ stdout: `A new version is available\n${envelope()}` }).cmd).text).toBe("답");
  });

  it("대화 지우기 실패는 호출 판정을 바꾸지 않는다 · 대화 id가 없으면 지우지 않는다", () => {
    expect(execCommand(agyCmd({ stdout: envelope(), cleanFails: true }).cmd).text).toBe("답");
    const noId = agyCmd({ stdout: envelope({ conversation_id: "" }) });
    expect(execCommand(noId.cmd).text).toBe("답");
    expect(noId.cleaned()).toEqual([]);
  });
});

// 2026-12-09 독립 검토 — 설치 확인(installedProviders)이 추천표 건너뛰기를 정하게 된 뒤로, 프로세스가 처음 본 "없음"을 끝까지 기억하면
// 설치 · 갱신 중 잠깐 못 찾은 CLI 하나 때문에 그 프로세스(웹 또는 데몬)만 추천을 건너뛰어 둘이 갈린다.
describe("rememberExecutable — 실행 파일 탐색 기억", () => {
  it("찾은 경로는 기억하고, '없음'은 MISSING_RECHECK_MS 동안만 기억한다", () => {
    let found: string | null = null;
    let calls = 0;
    const exe = rememberExecutable(() => { calls++; return found; });
    expect(exe.get(0)).toBeNull();
    found = "/opt/homebrew/bin/codex";
    expect(exe.get(MISSING_RECHECK_MS - 1)).toBeNull();
    expect(calls).toBe(1);
    expect(exe.get(MISSING_RECHECK_MS)).toBe("/opt/homebrew/bin/codex");
    found = null;
    expect(exe.get(MISSING_RECHECK_MS * 10)).toBe("/opt/homebrew/bin/codex"); // 찾은 경로는 시간이 지나도 다시 찾지 않는다
    expect(calls).toBe(2);
  });
  it("기억한 경로가 사라졌으면(stale) 다시 찾고 · forget 뒤에는 다음 get이 다시 찾는다", () => {
    let found: string | null = "/a/codex";
    let gone = false;
    const exe = rememberExecutable(() => found, (p) => gone && p === "/a/codex");
    expect(exe.get(0)).toBe("/a/codex");
    gone = true;
    found = "/b/codex";
    expect(exe.get(1)).toBe("/b/codex");
    found = "/c/codex";
    exe.forget();
    expect(exe.get(2)).toBe("/c/codex");
  });
});

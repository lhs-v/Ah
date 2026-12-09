import { describe, it, expect } from "vitest";
import { buildClaudeArgs, CLI_DEFAULT } from "@/notes/claude-args";
import {
  buildProviderCommand, providerLabel, resolveCodexExecutable, resolveAgyExecutable, codexExecutableStale, codexPathLost, CODEX_PROMPT_PREFIX, AGY_MAX_PROMPT_BYTES,
  CLAUDE_MODELS, CLAUDE_EFFORTS, CODEX_MODELS, CODEX_EFFORTS, PROVIDER_VOCAB,
} from "@/notes/llm-provider";
import { CODEX_DEFAULT_MODEL, CODEX_MODELS as SCHEMA_CODEX_MODELS, LLM_PROVIDERS } from "@/db/schema";
import {
  LLM_PROVIDERS as VOCAB_PROVIDERS, GLOBAL_PROVIDERS, AGY_MODELS, AGY_EFFORTS, AGY_DEFAULT_MODEL, AGY_DEFAULT_EFFORT,
  MODELS_LARGEST_FIRST, isGlobalProvider, isLargerModel, isLlmProvider, otherProvider,
} from "@/jobs/llm-vocab";

const base = { model: null, codexModel: null, effort: null, cwd: "C:\\Claude\\Ah", outputFile: "C:\\tmp\\out.md", isWin: true, codexExecutable: "C:\\x\\codex.exe", env: { USERPROFILE: "C:\\Users\\u" } as unknown as NodeJS.ProcessEnv };
const posix = { ...base, cwd: "/Users/u/Claude/Ah", outputFile: "/tmp/out.md", isWin: false, codexExecutable: "/opt/homebrew/bin/codex", env: { HOME: "/Users/u" } as unknown as NodeJS.ProcessEnv };

describe("llm-provider/buildProviderCommand — claude", () => {
  it("claude는 buildClaudeArgs와 바이트 동일·프롬프트 무변·stdout·라벨 cli-default", () => {
    const c = buildProviderCommand("claude", "P", { ...base, model: "sonnet", effort: "high", allowedTools: ["WebSearch"] });
    expect(c.args).toEqual(buildClaudeArgs("sonnet", "high", { allowedTools: ["WebSearch"] }));
    expect(c.file).toBe("claude.cmd"); expect(c.prompt).toBe("P"); expect(c.output).toEqual({ via: "stdout" });
    expect(c.label).toBe("claude:sonnet");
    // provider 칸(§8.1) — 러너의 execCommand가 "이 응답을 어떻게 읽을지"(봉투 풀기 여부)를
    // 라벨 문자열 파싱이 아니라 이 값으로 정한다(라벨 형식 변경에 안 깨진다).
    expect(c.provider).toBe("claude");
    expect(buildProviderCommand("codex", "P", base).provider).toBe("codex");
    expect(buildProviderCommand("claude", "P", { ...base, isWin: false }).file).toBe("claude");
    expect(buildProviderCommand("claude", "P", base).label).toBe(`claude:${CLI_DEFAULT}`);
  });
  // 2026-12-04: 훅 끄기 설정 파일은 실행 환경이 준다(llm-exec가 만든 파일 경로) — 조립은 그 경로를 buildClaudeArgs에 넘기기만 한다.
  it("claudeSettingsFile이 있으면 buildClaudeArgs의 settingsFile로 넘긴다", () => {
    const c = buildProviderCommand("claude", "P", { ...base, model: "opus", claudeSettingsFile: "/tmp/ah-llm/claude-settings.json" });
    expect(c.args).toEqual(buildClaudeArgs("opus", null, { settingsFile: "/tmp/ah-llm/claude-settings.json" }));
  });
});
// 2026-12-04: 잡 호출은 저장소 밖 빈 작업 폴더에서 돈다 — 저장소 폴더에서 부르면 codex는 AGENTS.md를, claude는 CLAUDE.md·저장소
// 설정을 매번 싣는다(한 줄 질문 입력 실측: codex 20,366 → 17,087 · claude 36,975 → 25,054 토큰). 명령이 작업 폴더를 싣고
// 실행(llm-exec execFileSync cwd)이 그 자리에서 띄운다 — codex는 -C로도 같은 폴더를 받는다.
describe("llm-provider/buildProviderCommand — 작업 폴더", () => {
  it("claude·codex 명령 모두 cwd를 싣는다(실행 자리) · codex는 -C도 같은 폴더", () => {
    expect(buildProviderCommand("claude", "P", posix).cwd).toBe("/Users/u/Claude/Ah");
    const c = buildProviderCommand("codex", "P", posix);
    expect(c.cwd).toBe("/Users/u/Claude/Ah");
    expect(c.args[c.args.indexOf("-C") + 1]).toBe("/Users/u/Claude/Ah");
  });
});
describe("llm-provider/buildProviderCommand — codex", () => {
  it("전역 플래그는 exec 앞, --json은 exec 바로 뒤, 도구 비활성·sandbox read-only·-m 기본 gpt-6.2-astra·-o 파일·프롬프트 접두", () => {
    const c = buildProviderCommand("codex", "P", base);
    expect(c.file).toBe("C:\\x\\codex.exe");
    expect(c.args).toEqual(["--ask-for-approval", "never", "exec", "--json", "-", "--ephemeral", "--ignore-user-config", "--skip-git-repo-check",
      "--sandbox", "read-only", "--disable", "browser_use", "--disable", "apps", "--disable", "computer_use", "--disable", "image_generation",
      "--disable", "shell_tool", "--disable", "view_image", "--disable", "goals", "--disable", "plugins", "--disable", "sleep_tool",
      "-C", "C:\\Claude\\Ah", "-m", "gpt-6.2-astra", "-o", "C:\\tmp\\out.md"]);
    expect(c.prompt).toBe(`${CODEX_PROMPT_PREFIX}\n\nP`);
    // 답은 늘 -o 파일, stdout은 --json 사건 줄(토큰 · 웹 검색 수) — 설계 §8
    expect(c.output).toEqual({ via: "file-with-events", path: "C:\\tmp\\out.md" });
    expect(c.label).toBe("codex:gpt-6.2-astra");
    expect(c.env?.CODEX_HOME).toBe("C:\\Users\\u\\.codex");
  });
  // 2026-12-04 실측(빈 폴더 한 줄 질문 17,087 → 14,560 토큰): 잡이 쓰지 않는 기능이 도구·지시문을 싣는다 — 셸 −640 · 이미지 보기 −146 ·
  // goals −616 · 플러그인 −1,038 · sleep −87. 설치된 codex가 모르는 이름을 넘기면 "Unknown feature flag"로 호출이 통째로 실패한다(실측) —
  // 그래서 설치본이 아는 기능만 넘긴다. 목록을 못 읽었으면(null) 전부 넘긴다(종전 네 기능과 같은 규칙).
  it("끌 기능은 설치된 codex가 아는 것만 · 목록을 모르면 전부", () => {
    const known = buildProviderCommand("codex", "P", { ...posix, codexFeatures: new Set(["apps", "shell_tool", "plugins", "unified_exec"]) });
    expect(known.args.filter((_, i, a) => a[i - 1] === "--disable")).toEqual(["apps", "shell_tool", "plugins"]);
    const unknown = buildProviderCommand("codex", "P", { ...posix, codexFeatures: null });
    expect(unknown.args.filter((_, i, a) => a[i - 1] === "--disable"))
      .toEqual(["browser_use", "apps", "computer_use", "image_generation", "shell_tool", "view_image", "goals", "plugins", "sleep_tool"]);
  });
  it("--search는 allowedTools에 WebSearch가 있을 때만·exec 앞", () => {
    const c = buildProviderCommand("codex", "P", { ...base, allowedTools: ["WebSearch"] });
    expect(c.args.slice(0, 5)).toEqual(["--ask-for-approval", "never", "--search", "exec", "--json"]);
    expect(buildProviderCommand("codex", "P", { ...base, allowedTools: [] }).args).not.toContain("--search");
  });
  // 설계 §8: 운영 호출도 사건 줄로 토큰 · 웹 검색 수를 센다 — 도구 · effort · 모델이 달라도 늘 붙고, exec의 하위 플래그라 exec 바로 뒤다(앞에 두면 codex가 거부한다).
  it("--json은 조건 없이 늘 exec 바로 뒤 · 한 번만(claude 명령에는 없다)", () => {
    for (const o of [base, { ...base, allowedTools: ["WebSearch"], effort: "high", codexModel: "gpt-6.2-sol" }, posix]) {
      const args = buildProviderCommand("codex", "P", o).args;
      expect(args[args.indexOf("exec") + 1], JSON.stringify(o)).toBe("--json");
      expect(args.filter((a) => a === "--json")).toHaveLength(1);
    }
    expect(buildProviderCommand("claude", "P", base).args).not.toContain("--json");
  });
  it("effort는 -c model_reasoning_effort=\"e\" 한 토큰·codexModel 지정 반영·CODEX_HOME 기존값 존중", () => {
    const c = buildProviderCommand("codex", "P", { ...base, effort: "high", codexModel: "gpt-6.2-sol", env: { CODEX_HOME: "D:\\ch" } as unknown as NodeJS.ProcessEnv });
    expect(c.args).toContain('model_reasoning_effort="high"'); expect(c.args[c.args.indexOf("-m") + 1]).toBe("gpt-6.2-sol");
    expect(c.args.every((a) => !/\s/.test(a) || a.startsWith("C:\\"))).toBe(true); // 공백 토큰 금지(경로 제외)
    expect(c.env?.CODEX_HOME).toBe("D:\\ch");
  });
  // 홈 경로가 하나도 없는 환경(예약 작업 계정·컨테이너)에서 문자열 조립이 "undefined\.codex"를
  // 만들면 codex가 빈 CODEX_HOME으로 떠 로그인을 못 찾는다 — 그 경우엔 env를 아예 안 싣고
  // 호출자 환경을 그대로 쓰게 둔다(러너가 cmd.env 없으면 process.env 그대로 넘긴다).
  it("USERPROFILE·HOME·CODEX_HOME이 모두 없으면 env는 undefined('undefined\\.codex' 금지)", () => {
    const c = buildProviderCommand("codex", "P", { ...base, env: {} as unknown as NodeJS.ProcessEnv });
    expect(c.env).toBeUndefined();
  });
  it("codex 실행 파일이 없으면 throw('codex CLI 없음')", () => {
    expect(() => buildProviderCommand("codex", "P", { ...base, codexExecutable: null })).toThrow("codex CLI 없음");
    // POSIX에는 %LOCALAPPDATA% 번들이 없다 — 안내가 Windows 경로를 말하지 않는다.
    expect(() => buildProviderCommand("codex", "P", { ...posix, codexExecutable: null })).toThrow("PATH에 codex가 없다");
  });
  // 2026-11-11 Mac 이관: 역슬래시로 고정해 이으면 POSIX에서 "/Users/u\.codex"라는 한 이름이 된다(홈 밑이 아니다).
  it("POSIX(isWin false): CODEX_HOME은 HOME 밑 '/.codex' · 실행 파일·경로 인자는 받은 그대로 · 기존 CODEX_HOME 존중", () => {
    const c = buildProviderCommand("codex", "P", posix);
    expect(c.env?.CODEX_HOME).toBe("/Users/u/.codex");
    expect(c.file).toBe("/opt/homebrew/bin/codex");
    expect(c.args.slice(c.args.indexOf("-C"))).toEqual(["-C", "/Users/u/Claude/Ah", "-m", "gpt-6.2-astra", "-o", "/tmp/out.md"]);
    expect(buildProviderCommand("codex", "P", { ...posix, env: { HOME: "/Users/u", CODEX_HOME: "/opt/ch" } as unknown as NodeJS.ProcessEnv }).env?.CODEX_HOME).toBe("/opt/ch");
    // 두 변수가 다 있으면 그 OS의 것이 이긴다(POSIX에 USERPROFILE이 새어 들어와도 HOME).
    expect(buildProviderCommand("codex", "P", { ...posix, env: { HOME: "/Users/u", USERPROFILE: "C:\\Users\\w" } as unknown as NodeJS.ProcessEnv }).env?.CODEX_HOME).toBe("/Users/u/.codex");
    expect(buildProviderCommand("codex", "P", { ...base, env: { HOME: "/h", USERPROFILE: "C:\\Users\\u" } as unknown as NodeJS.ProcessEnv }).env?.CODEX_HOME).toBe("C:\\Users\\u\\.codex");
  });
});
// 호출 종류 설계 §13.5 — agy는 표준 입력을 읽지 않아(2026-12-09 확인) 프롬프트를 인자로 넘긴다. 한도 확인 · 대화 지우기 명령도 함께 싣는다(실행이 같은 실행 파일로 부른다).
describe("llm-provider/buildProviderCommand — agy", () => {
  const agy = { ...posix, agyExecutable: "/Users/u/.local/bin/agy" };
  it("인자: --print <앞머리 + 프롬프트> · --model <모델>-<effort> · json · sandbox · 슬래시 명령 끔 · 15분 · 표준 입력은 비운다", () => {
    const c = buildProviderCommand("agy", "질문", { ...agy, agyModel: "gemini-4-hydrogen", effort: "low" });
    expect(c.file).toBe("/Users/u/.local/bin/agy");
    expect(c.args).toEqual([
      "--print", `${CODEX_PROMPT_PREFIX}\n\n질문`, "--model", "gemini-4-hydrogen-low",
      "--output-format", "json", "--sandbox", "--disable-slash-commands", "--print-timeout", "840s",
    ]);
    expect(c.prompt).toBe("");
    expect(c.provider).toBe("agy");
    expect(c.label).toBe("agy:gemini-4-hydrogen");
    expect(c.cwd).toBe(posix.cwd);
    expect(c.output).toEqual({
      via: "agy-json",
      quota: { file: "/Users/u/.local/bin/agy", args: ["usage", "--json"] },
      clean: { file: "/Users/u/.local/bin/agy", args: ["conversations", "clean", "-y"] },
    });
  });
  it("모델 · effort가 비면 gemini-4-neon-medium(agy 칸이 비면 가장 큰 모델 — §13.2) · 웹 검색 허용은 인자에 없다(agy는 도구를 플래그로 못 끈다 — 앞머리가 말한다)", () => {
    const c = buildProviderCommand("agy", "q", { ...agy, allowedTools: ["WebSearch"] });
    expect(c.args).toContain("gemini-4-neon-medium");
    expect(c.args).not.toContain("--search");
    expect(c.label).toBe("agy:gemini-4-neon");
  });
  // agy 자체 시간 제한이 Node의 실행 상한(15분)보다 먼저 끝나야 봉투(대화 id)를 받아 그 대화를 지울 수 있다.
  it("--print-timeout은 실행 상한보다 1분 짧다(840s)", () => {
    expect(buildProviderCommand("agy", "q", agy).args).toContain("840s");
  });
  // Windows는 셸 경유로 실행해 인자를 한 줄로 잇는다(llm-exec execPlan) — 인자로 넘긴 프롬프트(논문 글)의 셸 문자가 명령이 될 수 있다.
  it("Windows에서는 조립하지 않는다(throw) — 폴백 공급자만 부른다", () => {
    expect(() => buildProviderCommand("agy", "q", { ...base, agyExecutable: "C:\\agy.exe" })).toThrow(/Windows/);
  });
  it("실행 파일이 없으면 throw('agy CLI 없음') — 호출 조립이 폴백 공급자만 부른다", () => {
    expect(() => buildProviderCommand("agy", "q", { ...posix, agyExecutable: null })).toThrow(/agy CLI 없음/);
    expect(() => buildProviderCommand("agy", "q", posix)).toThrow(/agy CLI 없음/);
  });
  it("프롬프트가 512KB를 넘으면 throw — 인자 상한(macOS ARG_MAX 1MB)에 닿기 전에 폴백이 받는다(바이트로 센다)", () => {
    expect(AGY_MAX_PROMPT_BYTES).toBe(512 * 1024);
    const ok = "가".repeat(Math.floor((AGY_MAX_PROMPT_BYTES - 200) / 3)); // 한글 한 자 = UTF-8 3바이트
    expect(() => buildProviderCommand("agy", ok, agy)).not.toThrow();
    expect(() => buildProviderCommand("agy", "가".repeat(Math.ceil(AGY_MAX_PROMPT_BYTES / 3) + 1), agy)).toThrow(/프롬프트가 길어/);
  });
});

describe("llm-provider/resolveAgyExecutable", () => {
  it("PATH 우선 → 홈 밑 .local/bin/agy(설치 스크립트 기본 자리 — 데몬 PATH에 없을 수 있다) → null", () => {
    expect(resolveAgyExecutable({ which: () => "/opt/bin/agy", home: "/Users/u", exists: () => true })).toBe("/opt/bin/agy");
    expect(resolveAgyExecutable({ which: () => null, home: "/Users/u", exists: (p) => p === "/Users/u/.local/bin/agy" })).toBe("/Users/u/.local/bin/agy");
    expect(resolveAgyExecutable({ which: () => null, home: "/Users/u", exists: () => false })).toBeNull();
    expect(resolveAgyExecutable({ which: () => null, home: undefined, exists: () => true })).toBeNull();
  });
});

describe("llm-provider/resolveCodexExecutable", () => {
  it("PATH 우선 → LOCALAPPDATA glob mtime 최신 → null", () => {
    expect(resolveCodexExecutable({ which: () => "C:\\p\\codex.cmd", localAppData: "C:\\L", glob: () => [] })).toBe("C:\\p\\codex.cmd");
    expect(resolveCodexExecutable({ which: () => null, localAppData: "C:\\L", glob: (d) => [{ path: `${d}\\a\\codex.exe`, mtimeMs: 1 }, { path: `${d}\\b\\codex.exe`, mtimeMs: 5 }] }))
      .toBe("C:\\L\\OpenAI\\Codex\\bin\\b\\codex.exe");
    expect(resolveCodexExecutable({ which: () => null, localAppData: undefined, glob: () => [] })).toBeNull();
    // POSIX: LOCALAPPDATA가 없다 — PATH에서 찾은 것 하나가 전부고, 번들 탐색(glob)은 부르지 않는다.
    expect(resolveCodexExecutable({ which: (n) => (n === "codex" ? "/opt/homebrew/bin/codex" : null), localAppData: undefined, glob: () => { throw new Error("glob 호출 금지"); } }))
      .toBe("/opt/homebrew/bin/codex");
  });

  it("기억한 경로가 사라지면 stale(2026-11-01 앱 갱신 사고) · null·미탐색은 stale 아님 · '경로 없음' 메시지 판정(영·한·ENOENT)", () => {
    expect(codexExecutableStale("C:\\L\\OpenAI\\Codex\\bin\\a\\codex.exe", () => false)).toBe(true);
    expect(codexExecutableStale("C:\\L\\OpenAI\\Codex\\bin\\a\\codex.exe", () => true)).toBe(false);
    expect(codexExecutableStale(null, () => false)).toBe(false);
    expect(codexExecutableStale(undefined, () => false)).toBe(false);
    expect(codexPathLost("Command failed: codex.exe · exit 1 — The system cannot find the path specified.")).toBe(true);
    expect(codexPathLost("지정된 경로를 찾을 수 없습니다.")).toBe(true);
    expect(codexPathLost("spawn codex ENOENT")).toBe(true);
    expect(codexPathLost("Semantic Scholar 429")).toBe(false);
  });
});
describe("llm-provider/otherProvider·providerLabel", () => {
  it("otherProvider·providerLabel", () => {
    expect(otherProvider("claude")).toBe("codex"); expect(otherProvider("codex")).toBe("claude");
    // agy의 기본 폴백 상대는 codex(설계 §13.2 — 앞 시험에서 견준 짝). 전역이 claude여도 같다.
    expect(otherProvider("agy")).toBe("codex");
    expect(providerLabel("codex", { model: null, codexModel: null })).toBe("codex:gpt-6.2-astra");
    expect(providerLabel("agy", { model: null, codexModel: null, agyModel: "gemini-4-hydrogen" })).toBe("agy:gemini-4-hydrogen");
    expect(providerLabel("agy", { model: "opus", codexModel: "gpt-6.1-terra" })).toBe("agy:gemini-4-neon"); // 다른 공급자 칸은 새지 않는다
  });
});

// 실행 구조 리뉴얼 T2 — 정책 검증(src/jobs/policy.ts)·화면이 읽는 허용 어휘 표 한 벌.
describe("llm-provider/허용 어휘 표", () => {
  it("claude 모델·effort(claude -p --model/--effort가 받는 값)", () => {
    expect([...CLAUDE_MODELS]).toEqual(["sonnet", "opus"]);
    expect([...CLAUDE_EFFORTS]).toEqual(["low", "medium", "high", "xhigh", "max"]);
  });
  it("codex 모델은 스키마 화이트리스트 그 자체(재선언 아님)", () => {
    expect(CODEX_MODELS).toBe(SCHEMA_CODEX_MODELS);
  });
  it("codex effort는 허용 모델 넷이 모두 받는 값(11-26 codex 0.166 모델 캐시) — minimal은 사라졌고 ultra는 6-luna가 안 받는다", () => {
    expect([...CODEX_EFFORTS]).toEqual(["low", "medium", "high", "xhigh", "max"]);
    expect(CODEX_EFFORTS as readonly string[]).not.toContain("minimal");
    expect(CODEX_EFFORTS as readonly string[]).not.toContain("ultra");
  });
  it("codex 모델은 현 세대 넷 — 옛 세대·목록에서 사라진 이름은 다시 들어오지 않는다(11-15 사용자 \"5.6은 옛날 버전\" · 11-26 \"6.2로 올려주고\")", () => {
    expect([...CODEX_MODELS]).toEqual(["gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"]);
    // 11-26 캐시가 "Previous generation"으로 적은 6-astra·6.1-sol, "Legacy"인 6-sol·5.6 세대, 목록에서 사라진 5.5
    for (const old of ["gpt-5.5", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-6-sol", "gpt-6-astra", "gpt-6.1-sol"]) expect(CODEX_MODELS as readonly string[]).not.toContain(old);
  });
  it("codex 기본은 현 세대 최상위 gpt-6.2-astra이고 허용 목록 안에 있다(11-26)", () => {
    expect(CODEX_DEFAULT_MODEL).toBe("gpt-6.2-astra");
    expect(CODEX_MODELS as readonly string[]).toContain(CODEX_DEFAULT_MODEL);
  });
  it("공급자 어휘·가드 한 벌(최종 리뷰 m7) — schema LLM_PROVIDERS는 llm-vocab 재수출(참조 동일) · isLlmProvider", () => {
    expect(LLM_PROVIDERS).toBe(VOCAB_PROVIDERS);
    expect([...LLM_PROVIDERS]).toEqual(["claude", "codex", "agy"]);
    for (const p of LLM_PROVIDERS) expect(isLlmProvider(p)).toBe(true);
    for (const v of ["ollama", "Claude", "", " claude", null, undefined, 1, {}]) expect(isLlmProvider(v)).toBe(false);
  });
  // 큰 모델로 다시가 작은 모델에게 묻지 않게 하는 비교의 근거(2026-12-06 최종 검토 — src/jobs/policy.ts escalationFor). 어휘에 모델을 더하고 크기 자리를 안 정하면 여기서 걸린다.
  it("모델 크기 순서(큰 것부터) — 어휘와 같은 모델 집합 · claude는 opus > sonnet(화면 순서 CLAUDE_MODELS는 그대로) · codex는 CODEX_MODELS 순서", () => {
    expect(Object.keys(MODELS_LARGEST_FIRST).sort()).toEqual([...LLM_PROVIDERS].sort());
    for (const p of LLM_PROVIDERS) {
      expect([...MODELS_LARGEST_FIRST[p]].sort(), p).toEqual([...PROVIDER_VOCAB[p].models].sort());
      expect(new Set(MODELS_LARGEST_FIRST[p]).size, p).toBe(MODELS_LARGEST_FIRST[p].length);
    }
    expect([...MODELS_LARGEST_FIRST.claude]).toEqual(["opus", "sonnet"]);
    expect([...CLAUDE_MODELS]).toEqual(["sonnet", "opus"]);
    expect(MODELS_LARGEST_FIRST.codex).toBe(CODEX_MODELS);
    expect(MODELS_LARGEST_FIRST.codex[0]).toBe(CODEX_DEFAULT_MODEL); // codex 기본은 가장 큰 모델이다 — 전역 칸이 비면 그 이름으로 견준다
    expect([...MODELS_LARGEST_FIRST.agy]).toEqual(["gemini-4-neon", "gemini-4-hydrogen"]);
    expect(MODELS_LARGEST_FIRST.agy[0]).toBe(AGY_DEFAULT_MODEL); // agy도 칸이 비면 가장 큰 모델(설계 §13.2)
  });
  it("isLargerModel — 엄밀히 큰 것만 참 · 같은 모델 · 어휘 밖 이름 · 다른 공급자 이름은 거짓", () => {
    expect(isLargerModel("codex", "gpt-6.2-astra", "gpt-6.2-sol")).toBe(true);
    expect(isLargerModel("codex", "gpt-6.1-terra", "gpt-6-luna")).toBe(true);
    expect(isLargerModel("codex", "gpt-6.2-sol", "gpt-6.2-astra")).toBe(false);
    expect(isLargerModel("codex", "gpt-6.2-sol", "gpt-6.2-sol")).toBe(false);
    expect(isLargerModel("claude", "opus", "sonnet")).toBe(true);
    expect(isLargerModel("claude", "sonnet", "opus")).toBe(false);
    expect(isLargerModel("claude", "opus", "opus")).toBe(false);
    expect(isLargerModel("codex", "gpt-9", "gpt-6-luna")).toBe(false);
    expect(isLargerModel("codex", "gpt-6.2-astra", "gpt-9")).toBe(false);
    expect(isLargerModel("claude", "gpt-6.2-astra", "sonnet")).toBe(false);
  });
  it("PROVIDER_VOCAB는 공급자마다 위 상수를 가리킨다(키 = LLM_PROVIDERS)", () => {
    expect(Object.keys(PROVIDER_VOCAB).sort()).toEqual([...LLM_PROVIDERS].sort());
    expect(PROVIDER_VOCAB.claude.models).toBe(CLAUDE_MODELS);
    expect(PROVIDER_VOCAB.claude.efforts).toBe(CLAUDE_EFFORTS);
    expect(PROVIDER_VOCAB.codex.models).toBe(CODEX_MODELS);
    expect(PROVIDER_VOCAB.codex.efforts).toBe(CODEX_EFFORTS);
    expect(PROVIDER_VOCAB.agy.models).toBe(AGY_MODELS);
    expect(PROVIDER_VOCAB.agy.efforts).toBe(AGY_EFFORTS);
  });
  // 설계 §13.2 — `agy models`(2026-12-09 1.5.27)의 gemini-4-<모델>-<effort> 꼴. carbon은 절 보강에서만 재 보았고 맞지 않아 넣지 않는다.
  it("agy 모델 · effort · 기본값(neon · medium)", () => {
    expect([...AGY_MODELS]).toEqual(["gemini-4-neon", "gemini-4-hydrogen"]);
    expect([...AGY_EFFORTS]).toEqual(["low", "medium", "high", "xhigh"]);
    expect(AGY_DEFAULT_MODEL).toBe("gemini-4-neon");
    expect(AGY_DEFAULT_EFFORT).toBe("medium");
    expect(AGY_EFFORTS as readonly string[]).toContain(AGY_DEFAULT_EFFORT);
    expect(isLargerModel("agy", "gemini-4-neon", "gemini-4-hydrogen")).toBe(true);
    expect(isLargerModel("agy", "gemini-4-hydrogen", "gemini-4-neon")).toBe(false);
  });
  // "모든 작업을 주작업자를 agy로 두자는 것이 아니라"(사용자 2026-12-09) — 전역 주 공급자 칸은 claude · codex뿐이다.
  it("전역 주 공급자로 고를 수 있는 것은 claude · codex뿐 — agy는 종류 · 잡 칸에서만", () => {
    expect([...GLOBAL_PROVIDERS]).toEqual(["claude", "codex"]);
    expect(isGlobalProvider("codex")).toBe(true);
    expect(isGlobalProvider("claude")).toBe(true);
    expect(isGlobalProvider("agy")).toBe(false);
    expect(isGlobalProvider("ollama")).toBe(false);
  });
});

# LLM 공급자 이중화(claude ↔ codex) 구현 플랜

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) 구문.

**Goal:** 노트 러너의 모든 LLM 호출(Pass A·B·D·V)을 정책으로 claude|codex 중 선택하고, 주 공급자 호출이 죽으면 보조 공급자로 1회 폴백하며, 실제 쓴 공급자·모델·폴백 횟수를 이력에 남긴다.

**Architecture:** 이음새는 러너의 `claudeP` 한 함수. 순수 모듈 `src/notes/llm-provider.ts`(명령 조립·실행 파일 탐색)와 `src/notes/llm-fallback.ts`(폴백 규칙)를 새로 두고, 러너는 `callProvider` 한 겹으로 감싼다. `callLlm(prompt, allowedTools): string` 소비자 계약(run-pass-d·run-verify·검증기)은 무변. 정책 컬럼 +3(0046)·API 화이트리스트·/status 폼·요약 키 +3.

**Tech Stack:** Next.js 16 · TypeScript strict ESM · Drizzle · PGlite(createTestDb) · Vitest · claude CLI(`claude -p`) · codex CLI 0.154(Codex 데스크톱 번들 `codex.exe`, `CODEX_HOME`).

**Spec:** `docs/superpowers/specs/2026-09-17-llm-provider-codex-design.md`(§1 실측·§3~§7이 정본).

## Global Constraints

- `LLM_PROVIDERS = ["claude", "codex"] as const`(schema) · `CODEX_DEFAULT_MODEL = "gpt-6-astra"` · `CODEX_MODELS = ["gpt-6-astra", "gpt-5.6-sol", "gpt-5.5"] as const` · effort 어휘는 기존 `EFFORT_LEVELS`(low|medium|high|xhigh|max) 두 공급자 공용.
- codex 명령 순서(실측): `--ask-for-approval never [--search] exec - --ephemeral --ignore-user-config --skip-git-repo-check --sandbox read-only --disable browser_use --disable apps --disable computer_use --disable image_generation -C <cwd> -m <model> [-c model_reasoning_effort="<e>"] -o <file>`. 전역 플래그는 `exec` **앞**. 인자에 공백 포함 토큰 금지(win32 shell 경유).
- codex 프롬프트 접두 1줄(정확히): `텍스트로 바로 답하세요. 파일을 읽거나 명령을 실행하지 마세요(웹 검색은 허용될 때만).` + 빈 줄 + 원 프롬프트. claude 프롬프트·인자는 **바이트 불변**(`buildClaudeArgs` 그대로, `tests/notes/claude-args.test.ts` 무변).
- 실행 파일 탐색: PATH의 `codex`/`codex.cmd` → `%LOCALAPPDATA%\OpenAI\Codex\bin\*\codex.exe` mtime 최신 → null. spawn env에 `CODEX_HOME`(미설정이면 `%USERPROFILE%\.codex`).
- 폴백 규칙: 주 공급자 exec가 **throw** 또는 **빈 응답**(trim 후 "")이면 보조 1회; 둘 다 실패면 **주 공급자의 원 예외**를 던진다. 파싱 실패는 폴백 사유 아님.
- 좌초 창: `noteRunStaleMsFor(budget, { fallback })` — fallback이면 호출당 최악 소요 ×2, 하한 2h·상한 24h 유지.
- 요약 키 +3: `llmClaude`·`llmCodex`·`llmFallbacks`(NoteRunSummary satisfies 트립와이어 갱신). `summary.model` = 주 공급자 라벨(`claude:cli-default`·`claude:sonnet`·`codex:gpt-6-astra`).
- 구현자 제약(모든 태스크): `claude -p`·codex 실행 금지(실측은 코디네이터 T5) · 실DB 쓰기 금지·마이그레이션 적용 금지(생성은 T1) · dev 서버 재시작 금지 · 실 네트워크 금지 · 작업 트리의 타 세션 미커밋 변경(src/review/·src/app/inbox/*·src/app/api/palette/route.ts·src/app/graph/graph3-client.tsx·src/app/home/revisit-quote.tsx·src/app/nav-back.ts·src/app/papers/[id]/page.tsx·reader-shell.tsx·src/app/terms.ts·package.json·docs/ARCHITECTURE.md CRLF·src/graph/mode-copy.ts·src/insights/·tests/graph/mode-copy.test.ts·tests/inbox/·tests/insights/·tests/review/·tests/home/nav-back.test.ts) 무접촉 · `git add`는 경로 지정 · `.claude/`·`storage/`·`output/`·`.superpowers/` 커밋 금지 · 커밋 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`(`git commit -F`, BOM 금지) · 브랜치 `llm-provider`.

---

## 파일 구조

```
src/db/schema.ts                     # note_run_policy +3 컬럼 · LLM_PROVIDERS·CODEX_MODELS·CODEX_DEFAULT_MODEL 상수
drizzle/0046_llm_provider.sql        # 생성만(적용은 코디네이터)
src/notes/run-policy.ts              # NoteRunPolicy +3 · DEFAULT_POLICY · policySavePayload
src/notes/policy-store.ts            # PolicyPatch +3
src/app/api/notes/policy/logic.ts    # 화이트리스트 +3
src/app/status/note-policy.tsx       # 공급자·폴백·codex 모델 컨트롤 + 요약 줄
src/notes/llm-provider.ts            # 신설(순수): 명령 조립·실행 파일 탐색·프롬프트 접두·라벨·CLI 플래그 파서
src/notes/llm-fallback.ts            # 신설(순수): runWithFallback
src/notes/note-run-guard.ts          # noteRunStaleMsFor(budget, {fallback})
src/ops/job-runs.ts                  # NoteRunSummary +3 · summarizeRun pick 3
scripts/note-run.ts                  # claudeP → callProvider(폴백·카운터·로그·요약)
tests/notes/{llm-provider,llm-fallback}.test.ts (신설) · run-policy·note-run-guard·run-budget 갱신 · tests/api/notes-policy-validate · tests/ops/job-runs
```

---

### Task 1: 정책·스키마·API·화면 (O·커널)

**Files:**
- Modify: `src/db/schema.ts:723-745`(noteRunPolicy 블록 — 상수 3종 + 컬럼 3) · `src/notes/run-policy.ts:6-27,52-63`(타입·DEFAULT·payload) · `src/notes/policy-store.ts:31`(PolicyPatch) · `src/app/api/notes/policy/logic.ts`(화이트리스트) · `src/app/status/note-policy.tsx`(폼·요약 줄)
- Create: `drizzle/0046_llm_provider.sql`(drizzle-kit generate 산출 — **적용 금지**)
- Test: `tests/notes/run-policy.test.ts`(DEFAULT·payload 구조) · `tests/api/notes-policy-validate.test.ts`(+4 케이스)

**Interfaces:**
- Produces: schema `LLM_PROVIDERS`, `LlmProvider`, `CODEX_MODELS`, `CodexModel`, `CODEX_DEFAULT_MODEL`; `noteRunPolicy.provider|fallback|codexModel`; `NoteRunPolicy.provider: LlmProvider`, `.fallback: boolean`, `.codexModel: string | null`; `PolicyPatch` +3.

- [ ] **Step 1: 실패 테스트 — 정책 구조** `tests/notes/run-policy.test.ts`의 `DEFAULT_POLICY` `toEqual` 리터럴(:60 근방)에 `provider: "claude", fallback: true, codexModel: null` 추가; `policySavePayload` `toEqual`(:82 근방)에 같은 3키 추가. 실행 `npx vitest run tests/notes/run-policy.test.ts` → 기대: 2건 빨강(키 부재).

- [ ] **Step 2: 실패 테스트 — API 화이트리스트** `tests/api/notes-policy-validate.test.ts` 말미에 추가:

```ts
  it("provider는 claude|codex만 — 밖이면 400 사유", () => {
    expect(validatePolicyPatch({ provider: "codex" })).toEqual({ ok: true, patch: { provider: "codex" } });
    expect(validatePolicyPatch({ provider: "gpt" }).ok).toBe(false);
  });
  it("fallback은 boolean만", () => {
    expect(validatePolicyPatch({ fallback: false })).toEqual({ ok: true, patch: { fallback: false } });
    expect(validatePolicyPatch({ fallback: "no" }).ok).toBe(false);
  });
  it("codexModel은 null|CODEX_MODELS — 밖이면 400 사유", () => {
    expect(validatePolicyPatch({ codexModel: null })).toEqual({ ok: true, patch: { codexModel: null } });
    expect(validatePolicyPatch({ codexModel: "gpt-5.5" })).toEqual({ ok: true, patch: { codexModel: "gpt-5.5" } });
    expect(validatePolicyPatch({ codexModel: "gpt-4o" }).ok).toBe(false);
  });
  it("세 필드를 안 보내면 patch에 키가 생기지 않는다(부분 갱신)", () => {
    const r = validatePolicyPatch({ enabled: true });
    expect(r.ok && !("provider" in r.patch) && !("fallback" in r.patch) && !("codexModel" in r.patch)).toBe(true);
  });
```
실행 → 기대: 4건 빨강(알 수 없는 키는 무시돼 patch 비어 `ok:false "갱신할 필드가 없습니다"` 또는 형상 불일치).

- [ ] **Step 3: schema** `src/db/schema.ts` noteRunPolicy 블록 **앞**에 상수:

```ts
/** LLM 공급자 어휘(2026-09-17 이중화 설계 §3) — 값·타입 한 줄. 러너 명령 조립(notes/llm-provider.ts)·정책 API·화면이 이 원천을 쓴다. */
export const LLM_PROVIDERS = ["claude", "codex"] as const;
export type LlmProvider = (typeof LLM_PROVIDERS)[number];
/** codex 모델 화이트리스트(설계 §3) — 기본은 최상위 gpt-6-astra(사용자 결정: Opus 5급, 비용 무관). */
export const CODEX_MODELS = ["gpt-6-astra", "gpt-5.6-sol", "gpt-5.5"] as const;
export type CodexModel = (typeof CODEX_MODELS)[number];
export const CODEX_DEFAULT_MODEL: CodexModel = "gpt-6-astra";
```
컬럼(runNowRequested 앞에):
```ts
  // ── LLM 공급자 이중화(설계 §3) ──
  // provider: 주 공급자. fallback: 주 호출이 죽으면(throw·빈 응답) 보조로 1회. codexModel: null = CODEX_DEFAULT_MODEL.
  // model은 claude 전용(null = CLI 기본 Opus), effort는 두 공급자 공용(claude --effort ↔ codex model_reasoning_effort).
  provider: text("provider", { enum: LLM_PROVIDERS }).notNull().default("claude"),
  fallback: boolean("fallback").notNull().default(true),
  codexModel: text("codex_model"),
```

- [ ] **Step 4: run-policy.ts** `NoteRunPolicy`에 `provider: LlmProvider; fallback: boolean; codexModel: string | null;`(import type from `@/db/schema`), `DEFAULT_POLICY`에 `provider: "claude", fallback: true, codexModel: null`, `policySavePayload` 반환에 3키. `policy-store.ts` `PolicyPatch` Pick에 `"provider" | "fallback" | "codexModel"` 추가.

- [ ] **Step 5: API 화이트리스트** `src/app/api/notes/policy/logic.ts` `validatePolicyPatch`의 `effort` 블록 뒤에:

```ts
  if ("provider" in b) {
    const p = b.provider;
    if (typeof p !== "string" || !(LLM_PROVIDERS as readonly string[]).includes(p)) {
      return { ok: false, error: `provider는 ${LLM_PROVIDERS.join("|")}만 허용됩니다` };
    }
    patch.provider = p as LlmProvider;
  }
  if ("fallback" in b) {
    if (typeof b.fallback !== "boolean") return { ok: false, error: "fallback은 boolean이어야 합니다" };
    patch.fallback = b.fallback;
  }
  if ("codexModel" in b) {
    const m = b.codexModel;
    if (m !== null && (typeof m !== "string" || !(CODEX_MODELS as readonly string[]).includes(m))) {
      return { ok: false, error: `codexModel은 null|${CODEX_MODELS.join("|")}만 허용됩니다` };
    }
    patch.codexModel = m;
  }
```
(import `LLM_PROVIDERS, CODEX_MODELS, type LlmProvider` from `@/db/schema` — 서버 모듈이라 값 import 가능.)

- [ ] **Step 6: 화면** `src/app/status/note-policy.tsx`: `MODEL_OPTIONS` 옆에
```ts
const PROVIDER_OPTIONS = [{ value: "claude", label: "claude (claude -p)" }, { value: "codex", label: "codex (codex exec)" }];
const CODEX_MODEL_OPTIONS = [{ value: "", label: "기본(gpt-6-astra)" }, { value: "gpt-6-astra", label: "gpt-6-astra" }, { value: "gpt-5.6-sol", label: "gpt-5.6-sol" }, { value: "gpt-5.5", label: "gpt-5.5" }];
```
(클라 컴포넌트 — schema 값 import 금지 관례. 어휘 이중화 방지는 `tests/home/note-policy-options.test.ts` 신설로: `CODEX_MODEL_OPTIONS.map(o=>o.value).filter(Boolean)`가 `CODEX_MODELS`와 같은 집합·`PROVIDER_OPTIONS` value가 `LLM_PROVIDERS`와 같은 집합 — 옵션 상수 2개를 export.) "모델" label 앞에 "공급자" select(`policy.provider`)·"폴백" checkbox(`policy.fallback`)·"codex 모델" select(`policy.codexModel ?? ""` → `""`이면 null) 추가. 요약 줄(:116) 앞에 `` ` · 공급자 ${policy.provider}${policy.fallback ? `(폴백 ${policy.provider === "claude" ? "codex" : "claude"})` : ""}` `` + provider가 codex면 `` ` · ${policy.codexModel ?? "gpt-6-astra"}` ``.

- [ ] **Step 7: 마이그레이션 생성만** `npx drizzle-kit generate --name llm_provider` → `drizzle/0046_llm_provider.sql`에 `ALTER TABLE "note_run_policy" ADD COLUMN "provider" text DEFAULT 'claude' NOT NULL; … "fallback" boolean DEFAULT true NOT NULL; … "codex_model" text;` 3문장뿐인지 확인(다른 문장 = 드리프트 → BLOCKED 보고). 적용 금지.

- [ ] **Step 8: 초록·전량·tsc·커밋**
```bash
npx vitest run tests/notes/run-policy.test.ts tests/api/notes-policy-validate.test.ts tests/home/note-policy-options.test.ts
npx tsc --noEmit && npx vitest run 2>&1 | tail -5     # 기대: 1886 + 6 초록
git add src/db/schema.ts drizzle/0046_llm_provider.sql drizzle/meta src/notes/run-policy.ts src/notes/policy-store.ts src/app/api/notes/policy/logic.ts src/app/status/note-policy.tsx tests/notes/run-policy.test.ts tests/api/notes-policy-validate.test.ts tests/home/note-policy-options.test.ts
git commit -F <msg>   # "feat: T1 — 노트 러너 정책에 LLM 공급자·폴백·codex 모델(0046 생성만·API 화이트리스트·/status 폼) (공급자 이중화 §3)"
```

---

### Task 2: 공급자 모듈(순수) — `src/notes/llm-provider.ts`

**Files:**
- Create: `src/notes/llm-provider.ts` · `tests/notes/llm-provider.test.ts`
- Modify: 없음(`claude-args.ts`는 import만)

**Interfaces:**
- Consumes: `buildClaudeArgs, CLI_DEFAULT`(claude-args) · `LLM_PROVIDERS, LlmProvider, CODEX_DEFAULT_MODEL`(schema) · `readFlag`(run-budget).
- Produces:
```ts
export const CODEX_PROMPT_PREFIX = "텍스트로 바로 답하세요. 파일을 읽거나 명령을 실행하지 마세요(웹 검색은 허용될 때만).";
export type ProviderCommand = { file: string; args: string[]; prompt: string; output: { via: "stdout" } | { via: "stdout-or-file"; path: string }; label: string; env?: Record<string, string> };
export type ProviderOpts = { model: string | null; codexModel: string | null; effort: string | null; allowedTools?: readonly string[]; cwd: string; outputFile: string; isWin: boolean; codexExecutable: string | null; env: NodeJS.ProcessEnv };
export function buildProviderCommand(provider: LlmProvider, prompt: string, opts: ProviderOpts): ProviderCommand;
export function providerLabel(provider: LlmProvider, opts: { model: string | null; codexModel: string | null }): string; // "claude:cli-default"|"claude:sonnet"|"codex:gpt-6-astra"
export function resolveCodexExecutable(deps: { which: (name: string) => string | null; localAppData: string | undefined; glob: (dir: string) => { path: string; mtimeMs: number }[] }): string | null;
export function readProviderFlags(argv: readonly string[]): { provider: LlmProvider | null; noFallback: boolean }; // --provider X · --no-fallback
export function otherProvider(p: LlmProvider): LlmProvider;
```

- [ ] **Step 1: 실패 테스트** `tests/notes/llm-provider.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { buildClaudeArgs, CLI_DEFAULT } from "@/notes/claude-args";
import {
  buildProviderCommand, providerLabel, resolveCodexExecutable, readProviderFlags, otherProvider, CODEX_PROMPT_PREFIX,
} from "@/notes/llm-provider";

const base = { model: null, codexModel: null, effort: null, cwd: "C:\\Claude\\Ah", outputFile: "C:\\tmp\\out.md", isWin: true, codexExecutable: "C:\\x\\codex.exe", env: { USERPROFILE: "C:\\Users\\u" } as NodeJS.ProcessEnv };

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
    const c = buildProviderCommand("codex", "P", { ...base, effort: "high", codexModel: "gpt-5.5", env: { CODEX_HOME: "D:\\ch" } as NodeJS.ProcessEnv });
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
```
실행 `npx vitest run tests/notes/llm-provider.test.ts` → 기대: 모듈 없음으로 전체 빨강.

- [ ] **Step 2: 구현** `src/notes/llm-provider.ts`:

```ts
/**
 * LLM 공급자 명령 조립(공급자 이중화 설계 §4) — DB·프로세스 접근 없는 순수 함수. 러너(scripts/note-run.ts)가
 * 이 조립을 받아 execFileSync 한다. claude 쪽은 buildClaudeArgs 그대로(바이트 동일 — 기존 claude-args 테스트가 핀),
 * codex 쪽은 실측한 플래그 순서(전역 플래그 → exec) 그대로다. allowedTools의 "WebSearch"는 공급자 중립 어휘로 두고
 * 여기서 codex `--search`로 번역한다(검증기·PASS_D_ALLOWED_TOOLS 무변).
 */
import { CODEX_DEFAULT_MODEL, LLM_PROVIDERS, type LlmProvider } from "@/db/schema";
import { buildClaudeArgs, CLI_DEFAULT } from "./claude-args";
import { readFlag } from "./run-budget";

export const CODEX_PROMPT_PREFIX = "텍스트로 바로 답하세요. 파일을 읽거나 명령을 실행하지 마세요(웹 검색은 허용될 때만).";
export type ProviderCommand = {
  file: string; args: string[]; prompt: string;
  output: { via: "stdout" } | { via: "stdout-or-file"; path: string };
  label: string; env?: Record<string, string>;
};
export type ProviderOpts = {
  model: string | null; codexModel: string | null; effort: string | null; allowedTools?: readonly string[];
  cwd: string; outputFile: string; isWin: boolean; codexExecutable: string | null; env: NodeJS.ProcessEnv;
};
export function otherProvider(p: LlmProvider): LlmProvider { return p === "claude" ? "codex" : "claude"; }
export function providerLabel(provider: LlmProvider, o: { model: string | null; codexModel: string | null }): string {
  return provider === "claude" ? `claude:${o.model ?? CLI_DEFAULT}` : `codex:${o.codexModel ?? CODEX_DEFAULT_MODEL}`;
}
export function buildProviderCommand(provider: LlmProvider, prompt: string, o: ProviderOpts): ProviderCommand {
  const label = providerLabel(provider, o);
  if (provider === "claude") {
    return { file: o.isWin ? "claude.cmd" : "claude", args: buildClaudeArgs(o.model, o.effort, { allowedTools: o.allowedTools }), prompt, output: { via: "stdout" }, label };
  }
  if (!o.codexExecutable) throw new Error("codex CLI 없음 — PATH 또는 %LOCALAPPDATA%\\OpenAI\\Codex\\bin\\*\\codex.exe");
  const search = o.allowedTools?.includes("WebSearch") ? ["--search"] : [];
  const effort = o.effort ? ["-c", `model_reasoning_effort="${o.effort}"`] : [];
  const args = ["--ask-for-approval", "never", ...search, "exec", "-", "--ephemeral", "--ignore-user-config", "--skip-git-repo-check",
    "--sandbox", "read-only", "--disable", "browser_use", "--disable", "apps", "--disable", "computer_use", "--disable", "image_generation",
    "-C", o.cwd, "-m", o.codexModel ?? CODEX_DEFAULT_MODEL, ...effort, "-o", o.outputFile];
  const home = o.env.CODEX_HOME ?? (o.env.USERPROFILE || o.env.HOME ? `${o.env.USERPROFILE ?? o.env.HOME}\\.codex` : undefined);
  return { file: o.codexExecutable, args, prompt: `${CODEX_PROMPT_PREFIX}\n\n${prompt}`, output: { via: "stdout-or-file", path: o.outputFile }, label, env: home ? { CODEX_HOME: home } : undefined };
}
/** 실행 파일 탐색(RealtimeEventWorld llm.py `_executable` 관례): PATH → Codex 데스크톱 번들(mtime 최신) → null. */
export function resolveCodexExecutable(d: { which: (n: string) => string | null; localAppData: string | undefined; glob: (dir: string) => { path: string; mtimeMs: number }[] }): string | null {
  const onPath = d.which("codex") ?? d.which("codex.cmd");
  if (onPath) return onPath;
  if (!d.localAppData) return null;
  const found = d.glob(`${d.localAppData}\\OpenAI\\Codex\\bin`).sort((a, b) => b.mtimeMs - a.mtimeMs);
  return found[0]?.path ?? null;
}
export function readProviderFlags(argv: readonly string[]): { provider: LlmProvider | null; noFallback: boolean } {
  const raw = readFlag(argv, "provider");
  if (raw != null && !(LLM_PROVIDERS as readonly string[]).includes(raw)) throw new Error(`--provider 값이 잘못됐다: "${raw}" (${LLM_PROVIDERS.join("|")})`);
  return { provider: (raw as LlmProvider | null), noFallback: argv.includes("--no-fallback") };
}
```
(`readFlag`가 run-budget.ts에서 export되어 있는지 확인 — `:24`에 `export function readFlag` 실측. `-o` 경로·cwd는 공백이 있을 수 있어 "공백 토큰 금지" 검사에서 경로는 제외.)

- [ ] **Step 3: 초록·무력화·커밋** `npx vitest run tests/notes/llm-provider.test.ts tests/notes/claude-args.test.ts` → 전부 초록(claude-args 무변). 무력화: `--search`를 무조건 넣기 → "--search는 … 있을 때만" 1건만 빨강 → 복원. `git add src/notes/llm-provider.ts tests/notes/llm-provider.test.ts && git commit -F <msg>` — "feat: T2 — LLM 공급자 명령 조립 모듈(claude 바이트 동일·codex exec 실측 순서·실행 파일 탐색·CLI 플래그) (§4)".

---

### Task 3: 폴백 규칙(순수) + 좌초 창 ×2

**Files:**
- Create: `src/notes/llm-fallback.ts` · `tests/notes/llm-fallback.test.ts`
- Modify: `src/notes/note-run-guard.ts:29-47`(도크·시그니처) · `tests/notes/note-run-guard.test.ts:46-52`(+2 케이스)

**Interfaces:**
- Produces: `runWithFallback<C>(primary: C, secondary: C | null, exec: (cmd: C) => string): { text: string; fellBack: boolean; used: C }` · `noteRunStaleMsFor(budget, opts?: { fallback?: boolean })`.

- [ ] **Step 1: 실패 테스트** `tests/notes/llm-fallback.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { runWithFallback } from "@/notes/llm-fallback";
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
```
`tests/notes/note-run-guard.test.ts` describe 안에 추가:
```ts
  it("fallback이면 호출당 최악 소요 ×2 — 10편 = 10h, 캡 24h·하한 2h 유지", () => {
    expect(noteRunStaleMsFor({ paperLimit: 10, enrichLimit: 0, verifyLimit: 0 }, { fallback: true })).toBe(10 * HOUR);
    expect(noteRunStaleMsFor({ paperLimit: 50, enrichLimit: 50, verifyLimit: 50 }, { fallback: true })).toBe(NOTE_RUN_STALE_CAP_MS);
    expect(noteRunStaleMsFor({ paperLimit: 1, enrichLimit: 0, verifyLimit: 0 }, { fallback: true })).toBe(NOTE_RUN_STALE_MS);
  });
```
실행 → 빨강(모듈 없음 / 둘째 인자 무시로 5h).

- [ ] **Step 2: 구현** `src/notes/llm-fallback.ts`:
```ts
/** 폴백 규칙(공급자 이중화 설계 §5) — exec를 주입받는 순수 함수. throw·빈 응답만 폴백 사유, 파싱 실패는 아니다(가용성≠출력 품질). */
export function runWithFallback<C>(primary: C, secondary: C | null, exec: (cmd: C) => string): { text: string; fellBack: boolean; used: C } {
  let primaryError: unknown = null;
  try {
    const text = exec(primary);
    if (secondary == null || text.trim() !== "") return { text, fellBack: false, used: primary };
    primaryError = new Error("빈 응답");
  } catch (e) { primaryError = e; if (secondary == null) throw e; }
  try {
    return { text: exec(secondary), fellBack: true, used: secondary };
  } catch { throw primaryError; }
}
```
`note-run-guard.ts`: `noteRunStaleMsFor(budget, opts: { fallback?: boolean } = {})` → `calls * CLAUDE_CALL_TIMEOUT_MS * (opts.fallback ? 2 : 1)`; 도크 산식에 "(폴백이면 ×2 — 주·보조 각 timeout)" 추가.

- [ ] **Step 3: 초록·전량·커밋** `npx vitest run tests/notes/llm-fallback.test.ts tests/notes/note-run-guard.test.ts` 초록 → `npx tsc --noEmit` → `git add src/notes/llm-fallback.ts tests/notes/llm-fallback.test.ts src/notes/note-run-guard.ts tests/notes/note-run-guard.test.ts && git commit -F <msg>` — "feat: T3 — 공급자 폴백 규칙(throw·빈 응답만)·좌초 창 ×2 (§5)".

---

### Task 4: 러너 배선 + 요약 키 (K·O)

**Files:**
- Modify: `scripts/note-run.ts`(claudeP → callProvider·카운터·로그·요약·stale ×2·CLI 플래그) · `src/ops/job-runs.ts:66-76,149-154`(NoteRunSummary +3·pick 3) · `tests/ops/job-runs.test.ts:116-131`(트립와이어)
- Test: `tests/ops/job-runs.test.ts`

**Interfaces:**
- Consumes: T1 정책 필드 · T2 `buildProviderCommand/providerLabel/resolveCodexExecutable/readProviderFlags/otherProvider` · T3 `runWithFallback/noteRunStaleMsFor`.
- Produces: `NoteRunSummary.llmClaude|llmCodex|llmFallbacks: number`.

- [ ] **Step 1: 실패 테스트 — 요약 키** `tests/ops/job-runs.test.ts` V 칸 트립와이어 옆에:
```ts
  it("공급자 이중화(§6): llmClaude·llmCodex·llmFallbacks가 요약에 뜬다(0은 생략)", () => {
    expect(summarizeRun({ pass: "both", llmClaude: 3, llmCodex: 1, llmFallbacks: 1 })).toContain("claude 3·codex 1·폴백 1");
    expect(summarizeRun({ pass: "both", llmClaude: 3, llmCodex: 0, llmFallbacks: 0 })).not.toContain("폴백");
  });
```
→ 빨강.

- [ ] **Step 2: job-runs.ts** `NoteRunSummary`에 `/** LLM 공급자별 호출 수·폴백 횟수(이중화 설계 §6) */ llmClaude: number; llmCodex: number; llmFallbacks: number;` · `summarizeRun`의 `pick("doneV")` 앞에 한 묶음:
```ts
  const llm = [["llmClaude", "claude"], ["llmCodex", "codex"], ["llmFallbacks", "폴백"]] as const;
  const llmParts = llm.filter(([k]) => typeof summary[k] === "number" && (summary[k] as number) > 0).map(([k, l]) => `${l} ${summary[k]}`);
  if (llmParts.length) parts.push(llmParts.join("·"));
```
(summary 접근 형은 기존 `pick` 구현의 캐스트 관례를 따른다 — 파일을 읽고 같은 방식으로.)

- [ ] **Step 3: 러너** `scripts/note-run.ts`:
  1. import: `buildProviderCommand, providerLabel, resolveCodexExecutable, readProviderFlags, otherProvider` from `@/notes/llm-provider`; `runWithFallback` from `@/notes/llm-fallback`; `os`·`fs`·`path` 표준 모듈; `buildClaudeArgs` import는 제거(공급자 모듈이 대신).
  2. `RunOpts`를 `{ provider: LlmProvider; fallback: boolean; model: string | null; codexModel: string | null; effort: string | null }`로.
  3. `claudeP` 함수를 아래 `callProvider`로 **교체**(이름 변경 — 호출부 4곳: Pass A·B·V·D):
```ts
const llmCounters = { llmClaude: 0, llmCodex: 0, llmFallbacks: 0 };
const codexExecutable = resolveCodexExecutable({
  which: (n) => { try { return execFileSync(process.platform === "win32" ? "where" : "which", [n], { encoding: "utf8" }).split(/\r?\n/)[0] || null; } catch { return null; } },
  localAppData: process.env.LOCALAPPDATA,
  glob: (dir) => { try { return fs.readdirSync(dir).map((d) => path.join(dir, d, "codex.exe")).filter((p) => fs.existsSync(p)).map((p) => ({ path: p, mtimeMs: fs.statSync(p).mtimeMs })); } catch { return []; } },
});
function execCommand(cmd: ProviderCommand): string {
  const isWin = process.platform === "win32";
  const out = execFileSync(cmd.file, cmd.args, {
    input: cmd.prompt, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: CLAUDE_CALL_TIMEOUT_MS, shell: isWin,
    env: cmd.env ? { ...process.env, ...cmd.env } : process.env,
  });
  if (cmd.output.via === "stdout-or-file") {
    const fromFile = fs.existsSync(cmd.output.path) ? fs.readFileSync(cmd.output.path, "utf8") : "";
    try { fs.rmSync(cmd.output.path, { force: true }); } catch {}
    return out.trim() !== "" ? out : fromFile;
  }
  return out;
}
/** 모든 패스의 LLM 호출 — 정책 공급자 + 폴백(설계 §5). callLlm(prompt, allowedTools) 계약은 그대로. */
function callProvider(prompt: string, opts: RunOpts, allowedTools?: readonly string[]): string {
  const mk = (p: LlmProvider) => buildProviderCommand(p, prompt, {
    model: opts.model, codexModel: opts.codexModel, effort: opts.effort, allowedTools, cwd: process.cwd(),
    outputFile: path.join(os.tmpdir(), `ah-llm-${process.pid}-${Date.now()}.md`), isWin: process.platform === "win32",
    codexExecutable, env: process.env,
  });
  const primary = mk(opts.provider);
  let secondary: ProviderCommand | null = null;
  if (opts.fallback) { try { secondary = mk(otherProvider(opts.provider)); } catch (e) { log(`폴백 공급자 조립 불가(${otherProvider(opts.provider)}): ${formatRunError(e)} — 주 공급자만`); } }
  const r = runWithFallback(primary, secondary, execCommand);
  if (r.used.label.startsWith("claude:")) llmCounters.llmClaude++; else llmCounters.llmCodex++;
  if (r.fellBack) { llmCounters.llmFallbacks++; log(`폴백: ${primary.label} 실패 → ${r.used.label} 성공`); }
  return r.text;
}
```
  4. 정책·인자 해석(Step 4 "예산·model·effort" 근방): `const pf = readProviderFlags(process.argv); const provider = pf.provider ?? policy.provider; const fallback = pf.noFallback ? false : policy.fallback; const codexModel = policy.codexModel;` → `opts = { provider, fallback, model, codexModel, effort }`. 회차 첫 로그에 `` log(`공급자 ${provider}${fallback ? `(폴백 ${otherProvider(provider)})` : ""} · ${providerLabel(provider, { model, codexModel })} · effort ${effort ?? CLI_DEFAULT}`) ``.
  5. 좌초 창: `noteRunStaleMsFor({ paperLimit, enrichLimit, verifyLimit }, { fallback })`.
  6. 요약(:304 근방): `model: providerLabel(provider, { model, codexModel })`(기존 `model ?? CLI_DEFAULT` 대체 — 라벨 접두로 공급자 표기), `...llmCounters` 추가. Pass A 내부의 노트 provenance `model: opts.model ?? CLI_DEFAULT`(:107)는 `providerLabel(opts.provider, opts)`로.
  7. 헤더 도크(:4·:32)에 `--provider claude|codex`·`--no-fallback` 문서화.

- [ ] **Step 4: tsc·전량·러너 정적 확인·커밋** `npx tsc --noEmit`(scripts/도 tsconfig 포함이면 여기서 잡힘; 아니면 `npx tsc --noEmit -p tsconfig.json && npx tsx --check scripts/note-run.ts` 대체) → `npx vitest run` 전량 초록 → `npm run notes:run -- --pass v --verify-limit 0` **실행 금지**(claude/codex 호출 금지 — 정적 확인만). `git add scripts/note-run.ts src/ops/job-runs.ts tests/ops/job-runs.test.ts && git commit -F <msg>` — "feat: T4 — 러너 LLM 호출을 공급자 모듈+폴백으로(callProvider·카운터·요약 키 +3·좌초 창 ×2·--provider/--no-fallback) (§5·§6)".

---

### Task 5: 운영·실측·정본 (코디네이터 전담)

- [ ] **Step 1**: dev 정지 상태 확인 → `npm run db:migrate`(0046) → `SELECT provider, fallback, codex_model FROM note_run_policy` → `claude|t|null`.
- [ ] **Step 2 codex 1종 실측**: 러너 비활성 유지 · `run_now_requested=true` · `npm run notes:run -- --pass v --verify-limit 1 --provider codex`(대상: 모호 저자 1명을 재검증 API로 큐에 넣거나, 벤치마크 카드가 있으면 그것) → 로그에 `공급자 codex(폴백 claude)`·`완료(Pass V)` 확인 · DB 실물(원장·절·links) 검수 · `--search` 실제 검색 여부(evidence에 웹 근거) · 소요 시간·파싱 성공 기록. 파싱 실패면 스펙 §8 첫 행(codex용 "JSON만" 문장)을 적용해 재실측.
- [ ] **Step 3 폴백 실측**: `--provider codex`로 실행하되 `PATH`와 `LOCALAPPDATA`를 임시로 비워(`LOCALAPPDATA=C:\nope npm run notes:run -- --pass v --verify-limit 1 --provider codex`) codex 조립 실패 → 폴백 claude 성공 로그 `폴백: codex:… 실패 → claude:… 성공`·요약 `폴백 1` 확인.
- [ ] **Step 4 정본**: ARCHITECTURE §1 K 소유에 `notes/llm-provider.ts·llm-fallback.ts`, O 소유권 표 note_run_policy 행에 "+provider·fallback·codexModel", §3 횡단 관례에 "LLM 호출은 공급자 모듈 경유(claude 바이트 불변·codex는 번역)", §5 배너 · 메모리 갱신 · master 병합(사용자 확인).

## Self-Review 메모

- **스펙 커버리지**: §3 → T1 / §4 → T2 / §5 → T3(규칙)·T4(배선) / §6 → T4 / §7 테스트 → T1~T4 각 Step 1 + T5 실측 / §8 위험 → T2 프롬프트 접두·T3 원 예외·T4 폴백 조립 실패 로그·T5 재실측 / §9 범위 밖 침범 없음.
- **자리표시자**: 없음. 코드 블록은 실제 시그니처 기준(readFlag export 실측, EFFORT_LEVELS 재사용, summarizeRun pick 관례는 파일을 읽고 맞춤).
- **타입 일관성**: `ProviderCommand.output.via` 어휘 `"stdout" | "stdout-or-file"`을 T2 정의·T4 execCommand가 같이 쓴다 · `RunOpts`의 5필드가 `buildProviderCommand` opts로 그대로 흐른다 · `runWithFallback<C>`의 C = ProviderCommand.
- ⚠ 러너(scripts/)는 테스트가 못 닿는 층 — 판단 로직은 전부 T2·T3 순수 모듈에 두고 러너는 배선만(기존 규율). T5 실측이 배선의 유일한 검증.

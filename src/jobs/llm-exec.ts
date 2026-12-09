/**
 * 공급자 명령 1회 실행(OS 결합) — 데몬(scripts/note-run.ts)과 웹(src/qa/llm.ts — 논문 질문·구절 해설)이 **같은 CLI 실행
 * 한 벌**을 쓴다(2026-09-24 LLM 스택 통합: 옛 src/llm/* — API 키 claude·Ollama 텍스트 생성 — 은 은퇴. 텍스트를 만드는
 * 경로는 정책 표(llm_policy)의 claude/codex CLI뿐이고 Ollama는 mxbai 임베딩만 남는다).
 *
 * 계약의 정본은 llm-call.ts `LlmCallDeps.exec` 도크다 — 실행·stdio·Windows 인용·응답 읽기·봉투 언랩·사용량·한도 판정 입구. 돌려주는 것은 답 본문 + 사용량(ExecResult)이다.
 * 여기는 그 계약의 유일한 구현이고, 규칙(한도 판정·봉투·사용량 읽기)은 llm-limit · call-usage(순수)에 있다 — 이 파일에 규칙을 적으면 테스트가 못 본다.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { agyLimitFromUsage, isAgyUsage, limitFromExecError, readProviderOutput, LimitError } from "@/notes/llm-limit";
import { resolveAgyExecutable, resolveCodexExecutable, codexExecutableStale, codexPathLost, CLAUDE_CALL_TIMEOUT_MS, type ProviderCommand } from "@/notes/llm-provider";
import { CLAUDE_JOB_SETTINGS } from "@/notes/claude-args";
import { parseAgyEnvelope, parseClaudeUsage, parseCodexEvents, type ExecResult } from "@/jobs/call-usage";
import type { LlmRunEnv } from "@/jobs/llm-call";
import type { LlmProvider } from "@/jobs/llm-vocab";

/** "없음"을 기억하는 시간 — 지나면 다시 찾는다. 찾은 경로는 프로세스 동안 기억한다(사라졌으면 stale로 다시). 설치 확인(installedProviders)이 추천표 건너뛰기를
 *  정하므로, 설치 · 갱신 중 잠깐 못 찾은 "없음"을 프로세스 끝까지 끌고 가면 그 프로세스(웹 또는 데몬)만 추천을 건너뛰어 둘이 갈린다(2026-12-09 독립 검토). */
export const MISSING_RECHECK_MS = 5 * 60_000;

/** 실행 파일 탐색 결과 기억 한 벌(claude · codex · agy 공통). `stale`은 기억한 경로가 더는 쓸 수 없는지(codex — 데스크톱 앱 갱신이 경로를 갈아 치운다). */
export function rememberExecutable(find: () => string | null, stale: (p: string) => boolean = () => false) {
  let memo: { path: string | null; at: number } | undefined;
  return {
    get(now: number = Date.now()): string | null {
      if (memo?.path != null && stale(memo.path)) memo = undefined;
      if (memo != null && memo.path == null && now - memo.at >= MISSING_RECHECK_MS) memo = undefined;
      if (memo == null) memo = { path: find(), at: now };
      return memo.path;
    },
    forget(): void { memo = undefined; },
  };
}

/** PATH에서 한 이름을 찾는다(`which` · Windows `where`) — 못 찾으면 null. `where`는 여러 줄을 낸다: 실행 가능한 확장자 줄을 우선한다
 *  (npm 전역 설치는 확장자 없는 sh 스크립트와 `.cmd`를 나란히 놓고 sh 쪽이 먼저 나오는데, 그걸 집으면 cmd.exe가 실행하지 못한다 — 리눅스 `which`는 한 줄뿐이라 영향 없음). */
function whichOnPath(n: string): string | null {
  try {
    // stdio: 미설치 환경에서 `where`가 stderr로 내는 "INFO: …찾을 수 없습니다"가 로그에 섞이지 않게 버린다.
    const lines = execFileSync(process.platform === "win32" ? "where" : "which", [n],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
      .split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== "");
    return lines.find((l) => /\.(exe|cmd|bat)$/i.test(l)) ?? lines[0] ?? null;
  } catch { return null; }
}

/** codex 실행 파일(호출마다 `where`를 띄우면 회당 수십 회 프로세스 낭비 — rememberExecutable이 기억한다).
 *  탐색 규칙(PATH → Codex 데스크톱 번들 최신)은 llm-provider.ts에 있고 여기는 OS 접근만 주입한다.
 *  기억한 경로가 사라졌으면(데스크톱 앱 갱신이 bin\<해시>\를 갈아 치움 — 2026-11-01 사고) 다시 찾는다(existsSync 한 번은 싸다). */
const codexExecutable = rememberExecutable(() => resolveCodexExecutable({
  which: whichOnPath,
  localAppData: process.env.LOCALAPPDATA,
  glob: (dir) => {
    try {
      return fs.readdirSync(dir)
        .map((d) => path.join(dir, d, "codex.exe"))
        .filter((p) => fs.existsSync(p))
        .map((p) => ({ path: p, mtimeMs: fs.statSync(p).mtimeMs }));
    } catch { return []; }
  },
}), (p) => codexExecutableStale(p, fs.existsSync));

/** 기억한 codex 경로를 버린다 — 다음 codexExecutableOnce가 다시 찾는다(실행 실패가 "경로 없음" 꼴일 때 execCommand가 부른다). */
export function forgetCodexExecutable(): void {
  codexExecutable.forget();
}

export function codexExecutableOnce(): string | null {
  return codexExecutable.get();
}

/** win32 셸 경유 전용 인용 — 공백이 든 토큰만 감싼다(이미 `"`로 시작하면 그대로 둔다). 빈 토큰은 `""`로 남긴다.
 *  Node의 `shell: true`는 file·args를 그대로 공백으로 이어 `cmd.exe /d /s /c "…"`에 넘기므로
 *  공백이 든 경로가 두 토큰으로 쪼개진다. 공급자 조립이 값에 공백을 두지 않는 계약이라
 *  (`-c model_reasoning_effort="high"`) 실제로 감싸지는 것은 실행 파일 경로 정도다. */
export function quoteForShell(token: string): string {
  if (token === "") return '""'; // 빈 인자(claude `--tools ""`)는 그냥 이으면 명령줄에서 사라진다
  return /\s/.test(token) && !token.startsWith('"') ? `"${token}"` : token;
}

/** win32 셸 경유 명령줄 한 문자열 — file·args를 quoteForShell로 감싸 공백으로 잇는다. Node의 `shell: true`가 file·args를
 *  하던 이음(공백 join)과 같은 명령줄이라 cmd.exe가 받는 것은 전과 같다. 우리가 잇는 이유는 DEP0190: args를 넘긴 채
 *  shell: true면 Node 24가 "인용 없이 이을 뿐"이라는 경고를 찍는다(실행마다 데몬 로그에). */
export function buildShellCommandLine(file: string, args: readonly string[]): string {
  return [file, ...args].map(quoteForShell).join(" ");
}

/** execFileSync에 넘길 (file, args, shell) — win32만 명령줄 한 문자열 + 빈 args + shell(DEP0190은 args가 있을 때만 난다),
 *  그 밖은 file·args 그대로·셸 없음(인용하지 않는다 — execFile은 인자를 셸 없이 그대로 넘긴다). */
export function execPlan(file: string, args: readonly string[], isWin: boolean): { file: string; args: string[]; shell: boolean } {
  return isWin ? { file: buildShellCommandLine(file, args), args: [], shell: true } : { file, args: [...args], shell: false };
}

/** 조립된 명령 1회 실행 — stdin 프롬프트 → 답 본문 + 사용량(ExecResult). 실패는 throw(호출부가 논문/개념 단위로 격리) — 던진 호출은 사용량을 돌려주지 않는다(센 값은 답이 온 호출만).
 *  Windows: claude는 npm 심(claude.cmd)이라 확장자 없는 execFile은 ENOENT, .cmd 직접 spawn은
 *  Node의 EINVAL 가드에 걸린다 — win32는 shell 경유. 셸 경유에서 Node는 file·args를 **인용 없이
 *  공백으로 잇는다**(quoteForShell 참조 — codex 실행 파일이 `C:\Program Files\…`면 그대로 깨진다). 그 이음을 우리가
 *  먼저 해 한 문자열로 넘긴다(execPlan — args를 넘기면 DEP0190 경고).
 *  env: 공급자 모듈이 CODEX_HOME만 돌려준다 — **머지**다(치환하면 PATH·인증 환경이 통째로 날아간다).
 *  응답 읽기(조립이 via로 말해준다 — 호출 종류 설계 §8):
 *   · claude(`stdout`) = stdout의 봉투 하나에서 본문 · 사용량(modelUsage 전체의 합) · 답한 모델 id를 읽는다(parseClaudeUsage).
 *   · codex(`file-with-events`) = **답은 늘 `-o` 파일**이다 — stdout은 `--json` 사건 줄이라 답이 아니다. 파일이 비었을 때만(버전에 따라 한쪽만 찬다) 사건 줄의 마지막 agent_message를 답으로 쓴다.
 *     사용량 · 웹 검색 수는 사건 줄에서 센다(parseCodexEvents · codex는 답한 모델 id를 안 준다).
 *  사용량을 못 읽으면 usage null이다(0을 지어내지 않는다) — 답은 그대로 받는다.
 *  stdout 상한(maxBuffer 32MB)은 사건 줄을 받아도 넉넉하다(추정 — 사건 줄 크기는 재지 않았다): 사건 줄은 항목마다 한 줄이고 호출 하나의 상한이 15분(CLAUDE_CALL_TIMEOUT_MS)이다.
 *  2026-12-04 비교의 codex 969호출 가운데 가장 큰 호출이 웹 검색 11번 · 213초 · 답 31,000자(한글이면 약 93KB)였다 — 그 백 배를 넘어야 상한에 닿는다. */
export function execCommand(cmd: ProviderCommand): ExecResult {
  const plan = execPlan(cmd.file, cmd.args, process.platform === "win32");
  llmWorkspace(); // 띄우기 직전에 작업 자리를 확인한다 — 임시 폴더가 지워졌으면 다시 만든다(없는 cwd면 spawn이 ENOENT로 죽는다)
  const run = (): string => execFileSync(plan.file, plan.args, {
    cwd: cmd.cwd,
    // timeout은 llm-provider의 상수 한 원천 — 데몬의 "진행 중 호출을 마치고 종료" 대기 상한이
    // 이 값이다(§7.6). 여기만 바꾸면 종료 안내가 조용히 거짓말한다.
    input: cmd.prompt, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: CLAUDE_CALL_TIMEOUT_MS, shell: plan.shell,
    env: cmd.env ? { ...process.env, ...cmd.env } : process.env,
    // stderr도 pipe(T5 실측): codex exec는 진행 로그로 **프롬프트 전문**을 stderr에 되뿌린다(호출당 80줄+).
    // 기본값(부모 stderr 상속)이면 회차 로그가 프롬프트로 덮인다. pipe여도 실패 예외의 .stderr는 채워지므로
    // llm-call(Task 5) 폴백 로그의 사유(stderr 우선)는 그대로 살아 있다(claude -p는 성공 시 stderr가 비어 차이가 없다).
    stdio: ["pipe", "pipe", "pipe"],
  });
  if (cmd.output.via === "agy-json") return execAgy(cmd, cmd.output, run);
  // 한도 판정은 raw 텍스트가 나오는 **이 한 자리**에 건다(§8.1): 성공 경로는 봉투를 풀고(claude),
  // 예외 경로는 stderr(+ codex 오류 사건의 글 — 답 글은 보지 않는다)로 사유를 가른다.
  try {
    if (cmd.output.via === "file-with-events") {
      const outPath = cmd.output.path;
      // finally인 이유: codex가 던져도(timeout·비정상 종료) 임시 파일은 지운다 — 안 그러면 실패가
      // 잦은 회차마다 %TEMP%에 ah-llm-*.md가 쌓인다. 삭제 실패는 회차를 죽일 일이 아니다.
      try {
        const events = parseCodexEvents(run());
        const fromFile = fs.existsSync(outPath) ? fs.readFileSync(outPath, "utf8") : "";
        const answer = fromFile.trim() !== "" ? fromFile : events.agentMessage ?? "";
        return { text: readProviderOutput(cmd.provider, answer), usage: events.usage, answeredId: null };
      } finally {
        try { fs.rmSync(outPath, { force: true }); } catch { /* 정리 실패는 삼킨다 */ }
      }
    }
    const out = run();
    return { text: readProviderOutput(cmd.provider, out), ...parseClaudeUsage(out) };
  } catch (e) {
    if (e instanceof LimitError) throw e; // 성공 경로가 이미 판정한 것 — 두 번 판정하지 않는다
    const limit = limitFromExecError(cmd.provider, e);
    if (limit) throw limit;
    // codex 경로가 사라진 꼴(앱 갱신 — 2026-11-01)이면 기억을 버려 다음 호출이 다시 찾게 한다. 이번 호출은 그대로 실패.
    if (cmd.provider === "codex") {
      const err = e as { message?: unknown; stderr?: unknown };
      if (codexPathLost(`${String(err?.message ?? "")}\n${String(err?.stderr ?? "")}`)) forgetCodexExecutable();
    }
    throw e; // 한도가 아니면 원 예외 그대로(stack·stderr가 살아 있어야 진단이 된다)
  }
}

/** 보조 명령 하나(agy 한도 확인 · 대화 지우기) — 20초 상한(둘 다 1초 안팎 — 호출 하나가 실행 상한을 크게 넘지 않게) · stdio pipe · 실패는 null(호출 판정을 바꾸지 않는다 — 부르는 쪽이 정한다). */
function sideCommand(c: { file: string; args: readonly string[] }, cwd: string): string | null {
  try {
    return execFileSync(c.file, [...c.args], { cwd, encoding: "utf8", timeout: 20_000, maxBuffer: 4 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  } catch {
    return null;
  }
}

/**
 * agy 한 번(호출 종류 설계 §13.4 · §13.5) — 답은 stdout의 JSON 봉투(parseAgyEnvelope). 판정 순서:
 *  ① 예외 없이 답이 왔으면 답 + 사용량(검색 수는 모름 null).
 *  ② 답이 없으면(빈 답 · 다른 상태 · 비정상 종료) 한도 확인 명령(`agy usage --json` — 토큰을 쓰지 않는다)으로 Gemini 묶음을 본다 — 한도면 LimitError(agy, 다시 차는 시각).
 *     agy는 한도가 차면 오류 없이 빈 답을 낸다(2026-12-05 실측)라 답 글의 낱말로는 가르지 않는다. 확인이 실패하면 한도로 지어내지 않는다.
 *  ③ 한도가 아니면: 비정상 종료는 원 예외(stderr 보존) · SUCCESS가 아닌 상태는 일반 실패 · SUCCESS인 빈 답은 빈 답 그대로(폴백 규칙이 빈 응답으로 읽는다).
 *  끝나면 그 호출의 대화만 지운다(agy는 부를 때마다 대화를 저장한다 — 2026-12-09 676개 · 412MB). 지우기 실패는 판정을 바꾸지 않는다. 개인 대화는 건드리지 않는다.
 */
function execAgy(
  cmd: ProviderCommand, out: Extract<ProviderCommand["output"], { via: "agy-json" }>, run: () => string,
): ExecResult {
  let stdout = "";
  let failure: unknown = null;
  try { stdout = run(); } catch (e) { failure = e; stdout = String((e as { stdout?: unknown })?.stdout ?? ""); }
  const env = parseAgyEnvelope(stdout);
  try {
    if (failure == null && env.text.trim() !== "") return { text: env.text, usage: env.usage, answeredId: null };
    const quota = sideCommand(out.quota, cmd.cwd);
    const limit = quota == null ? null : agyLimitFromUsage(quota);
    if (limit) throw limit;
    if (failure != null) throw failure;
    if (env.status !== "SUCCESS") throw new Error(`agy 실패(status ${env.status ?? "봉투 없음"}) ${stdout.trim().slice(-200)}`);
    // 빈 답인데 한도인지도 모른다(한도 확인을 못 읽음) — 실패로 던진다. 빈 답은 회로 차단이 세지 않아, 그대로 두면 한도 확인이 늘 실패하는 고장에서
    // agy가 영영 정지되지 않고 호출마다 agy · 한도 확인 · codex를 다 치른다(2026-12-09 검토). 한도를 못 읽었다고 한도로 지어내지는 않는다.
    if (quota == null || !isAgyUsage(quota)) throw new Error("agy 빈 답 — 한도 확인을 읽지 못했다");
    return { text: "", usage: env.usage, answeredId: null };
  } finally {
    if (env.conversationId) sideCommand({ file: out.clean.file, args: [...out.clean.args, env.conversationId] }, cmd.cwd);
  }
}

/** agy 실행 파일(탐색 규칙은 llm-provider resolveAgyExecutable — PATH → ~/.local/bin/agy). 없으면 null — agy 칸은 폴백만 부른다. Windows는 찾지 않는다. */
const agyExecutable = rememberExecutable(() => resolveAgyExecutable({
  which: (n) => (process.platform === "win32" ? null : whichOnPath(n)),
  home: os.homedir(),
  exists: (p) => fs.existsSync(p),
}));
export function agyExecutableOnce(): string | null {
  return agyExecutable.get();
}

/** claude 실행 파일이 이 기기에 있나(설치 확인용 — 호출은 PATH의 `claude`를 그대로 띄운다: llm-provider). */
const claudeExecutable = rememberExecutable(() => whichOnPath(process.platform === "win32" ? "claude.cmd" : "claude"));

/** 이 기기에 실행 파일이 있는 공급자(공급자 셋 공통 — 추천표가 고른 공급자가 없으면 그 추천을 건너뛴다: policy.ts installedRecommendations). */
export function installedProviders(): ReadonlySet<LlmProvider> {
  const found: [LlmProvider, string | null][] = [["claude", claudeExecutable.get()], ["codex", codexExecutable.get()], ["agy", agyExecutable.get()]];
  return new Set(found.filter(([, exe]) => exe != null).map(([p]) => p));
}

/**
 * LLM CLI 작업 자리(2026-12-04 — 사용자 "불필요한 툴 설명이나 지시문이나 들어갈 필요 없는 토큰들 있는지도 확인해주고"). 저장소 밖
 * `os.tmpdir()/ah-llm`이다 — 저장소 폴더에서 띄우면 codex는 AGENTS.md를, claude는 CLAUDE.md·저장소 설정을 호출마다 싣는다(한 줄
 * 질문 입력 실측: codex 20,366 → 17,087 · claude 36,975 → 25,054 토큰). 잡 프롬프트는 스스로 완결이라 저장소 파일이 필요 없다.
 *   - work: 빈 작업 폴더(CLI를 여기서 띄운다 — codex `-C`도 같은 폴더). 아무것도 쓰지 않는다(codex `-o` 파일은 tmpdir 바로 밑).
 *   - claudeSettings: claude 잡 호출 설정 파일(CLAUDE_JOB_SETTINGS — 훅 끔). 작업 폴더 밖에 둔다.
 * 부를 때마다 없으면 만든다(macOS는 오래 안 쓴 임시 폴더를 지운다 — 데몬은 몇 주씩 돈다). 내용이 다르면 고쳐 쓴다.
 */
export function llmWorkspace(): { work: string; claudeSettings: string } {
  const dir = path.join(os.tmpdir(), "ah-llm");
  const w = { work: path.join(dir, "work"), claudeSettings: path.join(dir, "claude-settings.json") };
  // turbopackIgnore(아래 셋): 빌드의 파일 추적(NFT)이 실행 시점 임시 경로를 따라가 프로젝트 전체를 싣지 않게(2026-12-04 빌드 경고
  // "whole project was traced unintentionally" — 경로 계산이 아니라 fs 호출의 인자에 붙여야 사라진다: 임시 작업 트리 빌드로 확인)
  fs.mkdirSync(/*turbopackIgnore: true*/ w.work, { recursive: true });
  const want = JSON.stringify(CLAUDE_JOB_SETTINGS);
  let have: string | null = null;
  try { have = fs.readFileSync(/*turbopackIgnore: true*/ w.claudeSettings, "utf8"); } catch { /* 없으면 아래에서 쓴다 */ }
  if (have !== want) fs.writeFileSync(/*turbopackIgnore: true*/ w.claudeSettings, want);
  return w;
}

/** `codex features list` 출력 → 설치본이 아는 기능 이름(켜짐·꺼짐 무관). 줄마다 첫 칸이 이름이고, 이름 꼴이 아닌 줄은 버린다. */
export function parseCodexFeatureNames(stdout: string): Set<string> {
  const names = new Set<string>();
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^\s*([a-z][a-z0-9_]*)\s+\S/.exec(line);
    if (m) names.add(m[1]);
  }
  return names;
}

const codexFeaturesMemo = new Map<string, ReadonlySet<string> | null>();
/** 설치된 codex가 아는 기능 이름 — 실행 파일 경로마다 한 번만 묻는다(앱 갱신으로 경로가 바뀌면 다시). 못 읽으면 null(= 끌 기능 전부 넘김 —
 *  모르는 이름 하나가 호출을 통째로 실패시키므로 읽힐 때는 아는 이름만 넘긴다: llm-provider CODEX_DISABLED_FEATURES). */
export function codexFeaturesOnce(executable: string): ReadonlySet<string> | null {
  if (codexFeaturesMemo.has(executable)) return codexFeaturesMemo.get(executable) ?? null;
  let names: ReadonlySet<string> | null = null;
  try {
    const plan = execPlan(executable, ["features", "list"], process.platform === "win32");
    const out = execFileSync(plan.file, plan.args, { encoding: "utf8", timeout: 30_000, shell: plan.shell, stdio: ["ignore", "pipe", "ignore"] });
    const parsed = parseCodexFeatureNames(out);
    names = parsed.size > 0 ? parsed : null;
  } catch { names = null; }
  codexFeaturesMemo.set(executable, names);
  return names;
}

/** 이 프로세스의 실행 환경(llm-call LlmRunEnv). outputFile은 명령마다 새 경로 — 웹은 요청이 겹칠 수 있어 난수 접미. */
export function processRunEnv(): LlmRunEnv {
  const ws = llmWorkspace();
  const codexExecutable = codexExecutableOnce();
  return {
    cwd: ws.work, isWin: process.platform === "win32", codexExecutable, env: process.env,
    codexFeatures: codexExecutable ? codexFeaturesOnce(codexExecutable) : null, claudeSettingsFile: ws.claudeSettings,
    agyExecutable: agyExecutableOnce(),
    outputFile: () => path.join(os.tmpdir(), `ah-llm-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.md`),
  };
}

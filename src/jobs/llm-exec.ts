/**
 * 공급자 명령 1회 실행(OS 결합) — 데몬(scripts/note-run.ts)과 웹(src/qa/llm.ts — 논문 질문·구절 해설)이 **같은 CLI 실행
 * 한 벌**을 쓴다(2026-09-24 LLM 스택 통합: 옛 src/llm/* — API 키 claude·Ollama 텍스트 생성 — 은 은퇴. 텍스트를 만드는
 * 경로는 정책 표(llm_policy)의 claude/codex CLI뿐이고 Ollama는 mxbai 임베딩만 남는다).
 *
 * 계약의 정본은 llm-call.ts `LlmCallDeps.exec` 도크다 — 실행·stdio·Windows 인용·응답 읽기·봉투 언랩·한도 판정 입구.
 * 여기는 그 계약의 유일한 구현이고, 규칙(한도 판정·봉투)은 llm-limit(순수)에 있다 — 이 파일에 규칙을 적으면 테스트가 못 본다.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { limitFromExecError, readProviderOutput, LimitError } from "@/notes/llm-limit";
import { resolveCodexExecutable, codexExecutableStale, codexPathLost, CLAUDE_CALL_TIMEOUT_MS, type ProviderCommand } from "@/notes/llm-provider";
import type { LlmRunEnv } from "@/jobs/llm-call";

let codexExecutableMemo: string | null | undefined;

/** 기억한 codex 경로를 버린다 — 다음 codexExecutableOnce가 다시 찾는다(실행 실패가 "경로 없음" 꼴일 때 execCommand가 부른다). */
export function forgetCodexExecutable(): void {
  codexExecutableMemo = undefined;
}

/** codex 실행 파일은 프로세스당 한 번만 찾는다(호출마다 `where`를 띄우면 회당 수십 회 프로세스 낭비).
 *  탐색 규칙(PATH → Codex 데스크톱 번들 최신)은 llm-provider.ts에 있고 여기는 OS 접근만 주입한다.
 *  단 기억한 경로가 사라졌으면(데스크톱 앱 갱신이 bin\<해시>\를 갈아 치움 — 2026-11-01 사고) 다시 찾는다(existsSync 한 번은 싸다). */
export function codexExecutableOnce(): string | null {
  if (codexExecutableStale(codexExecutableMemo, fs.existsSync)) codexExecutableMemo = undefined;
  if (codexExecutableMemo !== undefined) return codexExecutableMemo;
  codexExecutableMemo = resolveCodexExecutable({
    which: (n) => {
      try {
        // stdio: 미설치 환경에서 `where`가 stderr로 내는 "INFO: …찾을 수 없습니다"가 로그에 섞이지 않게 버린다.
        const lines = execFileSync(process.platform === "win32" ? "where" : "which", [n],
          { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
          .split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== "");
        // `where`는 **여러 줄**을 낸다. npm 전역 설치는 확장자 없는 sh 스크립트(`codex`)와 `codex.cmd`를
        // 나란히 놓고 sh 쪽이 먼저 나오는데, 그걸 집으면 cmd.exe가 실행하지 못한다 — 실행 가능한
        // 확장자를 가진 줄을 우선한다(리눅스 `which`는 한 줄뿐이라 영향 없음).
        return lines.find((l) => /\.(exe|cmd|bat)$/i.test(l)) ?? lines[0] ?? null;
      } catch { return null; }
    },
    localAppData: process.env.LOCALAPPDATA,
    glob: (dir) => {
      try {
        return fs.readdirSync(dir)
          .map((d) => path.join(dir, d, "codex.exe"))
          .filter((p) => fs.existsSync(p))
          .map((p) => ({ path: p, mtimeMs: fs.statSync(p).mtimeMs }));
      } catch { return []; }
    },
  });
  return codexExecutableMemo;
}

/** win32 셸 경유 전용 인용 — 공백이 든 토큰만 감싼다(이미 `"`로 시작하면 그대로 둔다).
 *  Node의 `shell: true`는 file·args를 그대로 공백으로 이어 `cmd.exe /d /s /c "…"`에 넘기므로
 *  공백이 든 경로가 두 토큰으로 쪼개진다. 공급자 조립이 값에 공백을 두지 않는 계약이라
 *  (`-c model_reasoning_effort="high"`) 실제로 감싸지는 것은 실행 파일 경로 정도다. */
export function quoteForShell(token: string): string {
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

/** 조립된 명령 1회 실행 — stdin 프롬프트·텍스트 반환. 실패는 throw(호출부가 논문/개념 단위로 격리).
 *  Windows: claude는 npm 심(claude.cmd)이라 확장자 없는 execFile은 ENOENT, .cmd 직접 spawn은
 *  Node의 EINVAL 가드에 걸린다 — win32는 shell 경유. 셸 경유에서 Node는 file·args를 **인용 없이
 *  공백으로 잇는다**(quoteForShell 참조 — codex 실행 파일이 `C:\Program Files\…`면 그대로 깨진다). 그 이음을 우리가
 *  먼저 해 한 문자열로 넘긴다(execPlan — args를 넘기면 DEP0190 경고).
 *  env: 공급자 모듈이 CODEX_HOME만 돌려준다 — **머지**다(치환하면 PATH·인증 환경이 통째로 날아간다).
 *  codex는 버전에 따라 stdout이 비고 `-o` 파일만 차는 일이 있어 그때만 파일을 본다(조립이 via로 말해준다). */
export function execCommand(cmd: ProviderCommand): string {
  const plan = execPlan(cmd.file, cmd.args, process.platform === "win32");
  const run = (): string => execFileSync(plan.file, plan.args, {
    // timeout은 llm-provider의 상수 한 원천 — 데몬의 "진행 중 호출을 마치고 종료" 대기 상한이
    // 이 값이다(§7.6). 여기만 바꾸면 종료 안내가 조용히 거짓말한다.
    input: cmd.prompt, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: CLAUDE_CALL_TIMEOUT_MS, shell: plan.shell,
    env: cmd.env ? { ...process.env, ...cmd.env } : process.env,
    // stderr도 pipe(T5 실측): codex exec는 진행 로그로 **프롬프트 전문**을 stderr에 되뿌린다(호출당 80줄+).
    // 기본값(부모 stderr 상속)이면 회차 로그가 프롬프트로 덮인다. pipe여도 실패 예외의 .stderr는 채워지므로
    // llm-call(Task 5) 폴백 로그의 사유(stderr 우선)는 그대로 살아 있다(claude -p는 성공 시 stderr가 비어 차이가 없다).
    stdio: ["pipe", "pipe", "pipe"],
  });
  // 한도 판정은 raw 텍스트가 나오는 **이 한 자리**에 건다(§8.1): 성공 경로는 봉투를 풀고(claude),
  // 예외 경로는 stdout+stderr로 사유를 가른다.
  try {
    if (cmd.output.via === "stdout-or-file") {
      const outPath = cmd.output.path;
      // finally인 이유: codex가 던져도(timeout·비정상 종료) 임시 파일은 지운다 — 안 그러면 실패가
      // 잦은 회차마다 %TEMP%에 ah-llm-*.md가 쌓인다. 삭제 실패는 회차를 죽일 일이 아니다.
      try {
        const out = run();
        const fromFile = fs.existsSync(outPath) ? fs.readFileSync(outPath, "utf8") : "";
        return readProviderOutput(cmd.provider, out.trim() !== "" ? out : fromFile);
      } finally {
        try { fs.rmSync(outPath, { force: true }); } catch { /* 정리 실패는 삼킨다 */ }
      }
    }
    return readProviderOutput(cmd.provider, run());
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

/** 이 프로세스의 실행 환경(llm-call LlmRunEnv). outputFile은 명령마다 새 경로 — 웹은 요청이 겹칠 수 있어 난수 접미. */
export function processRunEnv(): LlmRunEnv {
  return {
    cwd: process.cwd(), isWin: process.platform === "win32", codexExecutable: codexExecutableOnce(), env: process.env,
    outputFile: () => path.join(os.tmpdir(), `ah-llm-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.md`),
  };
}

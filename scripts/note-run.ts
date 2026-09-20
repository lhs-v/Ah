/**
 * H-1 노트 러너 — dev 서버 없이 tsx로 직접 실행. 2026-09-19부터 **상주 데몬**이다(인박스 여정 §7).
 *
 * 실행 모드 둘:
 *   `npm run notes:run`            = 데몬(인자 없음). 살아 있으면서 논문이 준비되는 대로 즉시 처리한다.
 *   `npm run notes:run -- --once`  = 1회 실행(디버깅·수동). `--limit/--paper/--stage/--provider/…`는
 *                                    **--once에서만** 유효하다(데몬의 예산은 정책 한 행이 전부다).
 *
 * 데몬의 뼈대(스펙 §7.2~§7.6):
 *   1. 잠금  `pg_try_advisory_lock(NOTE_RUNNER_LOCK_KEY)`를 **전용 연결**에서 쥔다. 세션에 붙는
 *            잠금이라 프로세스가 죽으면 커널이 푼다 — 종전 가드의 좌초 창 산식이
 *            추측하던 것을 DB가 사실로 안다. 실패하면 "데몬이 살아 있음"이므로 run_now를 보내고 끝난다
 *            (수동 실행이 데몬을 깨우는 손잡이가 된다).
 *   2. 복구  job_runs의 미완 행을 aborted로 종결(D11).
 *   3. 정책  paused면 대기 상태로 진입(§8.3 — resume까지 새 논문을 시도하지 않는다).
 *   4. 백로그 즉시 한 번 훑는다(창 무시).
 *   5. 대기  `LISTEN note_runner`(paper_ready:<id>·run_now·curate·resume) + 30초 안전망(NOTIFY 유실 대비)
 *            + 1시간 틱(정책 창 안에서만 — 큐레이션 주기(7일)가 도래한 틱은 큐레이션이, 아니면 enrich·verify 배치가 가져간다).
 *   처리 루프는 **직렬**이다: 진행 중에 온 신호는 플래그로 모였다가 끝난 뒤 한 번 더 판정된다
 *   (판정 자체는 note-runner-loop.ts의 planNextWork — 순수·표 테스트).
 *   SIGINT/SIGTERM은 진행 중 호출을 마치고 멈춘다(두 번째 신호는 즉시 종료).
 *
 * note→suggest를 논문당 연속 실행(§0), 그 뒤 V(검증)·D.
 * 인자(--once 전용): `npm run notes:run -- --once --limit 5` · `-- --once --paper <id>`
 *   · `-- --model sonnet` · `-- --effort high` · `-- --stage note|suggest|enrich|verify|all` · `-- --enrich-limit 3`
 *   · `-- --verify-limit 3` · `-- --provider claude|codex` · `-- --no-fallback`
 *
 * --stage(기본 all): 단계마다 비용이 달라 따로 돌릴 수 있어야 한다.
 *   all = **네 큐 모두**(A 큐 = 논문당 note→suggest 연속, 남은 논문 예산으로 B 큐 = suggest만, 각자 별개 예산으로
 *          V 큐(신규 벤치마크 제안 검증)·D 큐). 순서는 note→suggest → verify → enrich(검증 라인 설계 §3).
 *   note = A 큐만(논문당 note만) · suggest = B 큐만 — **정리 노트를 부르지 않고** 저장된 노트(sections·signals)로 suggest만.
 *   enrich = D 큐만(개념·분야 절 보강 — 논문을 건드리지 않는다).
 *   verify = V 큐만(신규 벤치마크 제안 자동 검증 — 논문을 건드리지 않는다. 검증 라인 설계 §3).
 *   suggest가 필요한 이유: 연결 제안 프롬프트를 고쳤을 때 본문 전량을 다시 넣는 비싼 정리 노트까지 재생성하면
 *   검증 통과한 앵커를 버리게 된다. suggest의 입력은 이미 DB에 있으므로 그 노트로 suggest만 다시 돌린다.
 *   all이 네 큐를 다 도는 이유: 예약 작업과 /status '지금 실행'은 --stage를 넘기지 않으므로(=all)
 *   all이 A 큐만 보면 B·V·D 백로그를 사람이 손으로 쳐야만 비울 수 있다(예약이 반쪽이 된다).
 *   대상 배분·회차 예산·겹침 제외는 selectTargetsForMode 한 곳에서 판단한다(select-targets.ts —
 *   단, V 큐 선별·배선은 runVerify(src/verify/run-verify.ts)의 몫이다).
 *
 * 예산이 **셋**이다(논문 1편 = claude -p 2회, 개념·분야 1종 = 1회, 검증 대상 1종 = 1회 — 한 숫자로
 * 합치면 회당 호출 수 예측이 깨진다. 설계 §8·검증 라인 설계 §3). 해석 규칙은 run-budget.ts의
 * resolveRunBudget 한 곳에 있다:
 *   --limit N        논문 예산. **`--stage enrich`에서는 개념 예산, `--stage verify`에서는 검증 예산**이다(그
 *                    모드엔 논문 큐가 없다). 그래서 `npm run notes:run -- --stage verify --limit 1`은
 *                    **검증 정확히 1종**을 돈다(`--stage enrich --limit 1`의 개념 1종과 같은 문법).
 *   --enrich-limit N 개념 예산(명시). `--stage enrich`에서 --limit과 함께 오면 이쪽이 이긴다.
 *   --verify-limit N 검증 예산(명시). `--stage verify`에서 --limit과 함께 오면 이쪽이 이긴다.
 *   --paper <id>     논문 1편 지정 → 개념·검증 예산 0. `--stage enrich`·`--stage verify`와 함께 쓰면 throw(단위가 다르다).
 * 정책의 enrichLimitPerRun·verifyLimitPerRun 기본값은 **0(끔)**이라, 인자 없이 도는 예약 러너는
 * enrich·verify 큐를 돌리지 않는다 — 사용자가 /status에서 올려야 켜진다(산출을 한 번도 보기 전에 배치가
 * 먼저 달리지 않게).
 * 모델(§4b): 기본 = 정책 model(null이면 claude CLI 기본=Opus). 한도 압박 시 --model sonnet 폴백.
 * effort: 기본 = 정책 effort(null이면 --effort 미전달 = CLI 기본). low|medium|high|xhigh|max.
 * claude -p는 stdin으로 프롬프트를 받는다(긴 프롬프트 — 인자 길이 한계 회피).
 * 공급자(이중화 설계 §3·§5): 기본 = 정책 provider(claude | codex) + 정책 fallback.
 *   --provider claude|codex  그 회차의 주 공급자를 정책 대신 지정(수동 디버깅·한도 회피).
 *   --no-fallback            그 회차만 폴백을 끈다(주 공급자가 죽으면 그대로 실패 — 원인 진단용).
 *   폴백은 **가용성 사유만**(주가 throw하거나 빈 응답) 1회 — 규칙은 llm-fallback.ts, 명령 조립은
 *   llm-provider.ts에 산다. 러너는 그 둘을 배선할 뿐이고 판단을 다시 적지 않는다(테스트가 못 본다).
 *   codex 모델은 정책 codexModel(null이면 CODEX_DEFAULT_MODEL) — --model은 claude 전용이라 안 겹친다.
 *
 * F-2: "언제 깨우나"와 "무엇을 할지"(정책 — DB note_run_policy 1행)의 분리는 그대로다. 달라진 것은
 * 앞쪽 주인뿐이다 — OS 고정 틱이 아니라 이 프로세스의 LISTEN·안전망·배치 틱이 깨운다(§7).
 * `--once` 순서: 잠금 → 정책 로드(없으면 자동 초기화) → 일시정지 가드 → shouldRunNow 판정(false면
 *   job_runs 기록 없이 조용히 종료) → runNowRequested 1회 소비 → limit/model/effort(정책 기본·CLI 인자
 *   우선) → 대상 0편이면 job_runs 기록 없이 종료 → recordRun으로 실행.
 * --limit/--model/--effort CLI 인자는 정책보다 우선(수동 디버깅 존중). 스케줄 Argument에는 인자를 넣지
 * 않아야 정책(웹 제어)이 유효하다(register-task.ps1 §Task4).
 */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as schema from "@/db/schema";
import {
  NOTE_RUNNER_LOCK_KEY, NOTE_RUNNER_CHANNEL, NOTE_RUNNER_SAFETY_POLL_MS,
  NOTE_RUNNER_FAIL_COOLDOWN_MS, NOTE_RUNNER_FAIL_COOLDOWN_MAX_MS,
} from "@/db/schema";
import type { Db } from "@/db/client";
// 세션 tz 고정(I-2) — 이 프로세스가 쓰는 시각이 웹 풀과 같은 뜻이어야 한다(pg-options.ts 도크).
import { PG_CONNECTION } from "@/db/pg-options";
import { buildPaperContext } from "@/papers/context";
import { buildFactPackage, buildSystemPackage } from "@/notes/context-package";
import { buildNotePrompt, buildSuggestPrompt, buildSectionsDigest } from "@/notes/prompts";
import { ingestNote, ingestSuggestions, type IngestSuggestionsResult } from "@/notes/ingest-note";
import { selectTargetsForMode, countBacklog, type NoteTarget } from "@/notes/select-targets";
import { selectEnrichTargets } from "@/classify/enrich-targets";
import {
  runEnrich, emptyEnrichTally, addEnrichResult, addEnrichFailure, enrichDoneLine,
} from "@/notes/run-enrich";
import { runVerify, countVerifyTargets, emptyPassVTally, passVDoneLine } from "@/verify/run-verify";
import type { EnrichTarget } from "@/classify/enrich-targets";
import { loadSuggestInput, type SuggestInput } from "@/notes/suggest-input";
import { parseStageMode, type StageMode } from "@/notes/stage-mode";
import { resolveRunBudget, readFlag } from "@/notes/run-budget";
import { parseNoteOutput } from "@/notes/types";
import {
  formatRunError, recordRun, abortUnfinishedRuns, BlockedSignal, lastOkOf, runFailureStreak,
  type NoteRunSummary,
} from "@/ops/job-runs";
import { embed } from "@/embeddings/model";
import { runCurate, type CurateRunSummary } from "@/curate/run";
import { notifyNoteRunner } from "@/notes/notify";
import { runDaemonStartup } from "@/notes/daemon-startup";
import {
  planNextWork, mergeSignal, parseNotifyPayload, startSafetyPoll, lockHealth,
  type LoopSignal, type SafetyPoll,
} from "@/notes/note-runner-loop";
import { createFailureCooldown } from "@/notes/failure-cooldown";
import {
  drainNotesRound, blockOnLimit, emptyDrainTally,
  type DrainJob, type DrainPaper, type DrainRoundTally, type BlockableTally,
} from "@/notes/drain-notes";
import { runOptsFromPolicy, type RunOpts } from "@/notes/run-opts";
import { inPolicyWindow, shouldRunNow } from "@/notes/run-policy";
import { curateDue } from "@/ops/schedule";
import { loadOrInitPolicy, consumeRunNow } from "@/notes/policy-store";
import { asLimitError, limitFromExecError, readProviderOutput, LimitError } from "@/notes/llm-limit";
import { CLI_DEFAULT } from "@/notes/claude-args";
import {
  buildProviderCommand, providerLabel, resolveCodexExecutable, readProviderFlags, otherProvider,
  CLAUDE_CALL_TIMEOUT_MS, type ProviderCommand,
} from "@/notes/llm-provider";
import { runWithFallback } from "@/notes/llm-fallback";
import type { LlmProvider } from "@/db/schema";

function log(msg: string) { console.log(`[note-run ${new Date().toISOString()}] ${msg}`); }

// 예산 플래그(--limit·--enrich-limit·--paper)는 resolveRunBudget이 직접 읽는다 — 이름이 여기
// 문자열로만 있으면 오타가 조용히 무시된다(run-budget.ts 헤더). 여기 남는 것은 그 밖의 플래그뿐.
const arg = (name: string) => readFlag(process.argv, name);

/** 이 회차의 LLM 호출 집계(요약 §6) — 어느 공급자가 몇 번 답했나·폴백이 몇 번 났나. 러너 수명과
 *  같은 단일 실행이라 모듈 상태로 둔다(회차 하나 = 프로세스 하나). 요약에 `...llmCounters`로 실린다. */
const llmCounters = { llmClaude: 0, llmCodex: 0, llmFallbacks: 0 };

/** 보조 공급자 조립 불가 경고를 회차당 1회로 줄이는 빗장. 사유는 회차 내내 같다(CLI 미설치 등
 *  환경 사실이라 호출마다 변하지 않는데, 폴백 기본값이 켜짐이라 **모든** LLM 호출이 같은 줄을
 *  찍어 로그가 그 한 줄로 덮인다 — 정작 읽어야 할 Pass 진행·실패 사유가 묻힌다). 동작은 그대로
 *  (주 공급자만으로 진행) — 줄어드는 것은 로그뿐이다. 카운터와 같은 이유로 모듈 상태다. */
let secondaryBuildWarned = false;

/** codex 실행 파일은 회차당 한 번만 찾는다(호출마다 `where`를 띄우면 회당 수십 회 프로세스 낭비).
 *  탐색 규칙(PATH → Codex 데스크톱 번들 최신)은 llm-provider.ts에 있고 여기는 OS 접근만 주입한다. */
const codexExecutable = resolveCodexExecutable({
  which: (n) => {
    try {
      // stdio: 미설치 환경에서 `where`가 stderr로 내는 "INFO: …찾을 수 없습니다"가 매 회차 로그에
      // 섞이지 않게 버린다(없음은 catch·빈 줄로 이미 말한다).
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

/** 조립된 명령 1회 실행 — stdin 프롬프트·텍스트 반환. 실패는 throw(호출부가 논문/개념 단위로 격리).
 *  Windows: claude는 npm 심(claude.cmd)이라 확장자 없는 execFile은 ENOENT, .cmd 직접 spawn은
 *  Node의 EINVAL 가드에 걸린다 — win32는 shell 경유. 셸 경유에서 Node는 file·args를 **인용 없이
 *  공백으로 잇는다**(quoteForShell 참조 — codex 실행 파일이 `C:\Program Files\…`면 그대로 깨진다).
 *  env: 공급자 모듈이 CODEX_HOME만 돌려준다 — **머지**다(치환하면 PATH·인증 환경이 통째로 날아간다).
 *  codex는 버전에 따라 stdout이 비고 `-o` 파일만 차는 일이 있어 그때만 파일을 본다(조립이 via로 말해준다). */
function execCommand(cmd: ProviderCommand): string {
  const isWin = process.platform === "win32";
  const run = (): string => execFileSync(isWin ? quoteForShell(cmd.file) : cmd.file,
    isWin ? cmd.args.map(quoteForShell) : cmd.args, {
      // timeout은 llm-provider의 상수 한 원천 — 데몬의 "진행 중 호출을 마치고 종료" 대기 상한이
      // 이 값이다(§7.6). 여기만 바꾸면 종료 안내가 조용히 거짓말한다.
      input: cmd.prompt, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: CLAUDE_CALL_TIMEOUT_MS, shell: isWin,
      env: cmd.env ? { ...process.env, ...cmd.env } : process.env,
      // stderr도 pipe(T5 실측): codex exec는 진행 로그로 **프롬프트 전문**을 stderr에 되뿌린다(호출당 80줄+).
      // 기본값(부모 stderr 상속)이면 회차 로그가 프롬프트로 덮인다. pipe여도 실패 예외의 .stderr는 채워지므로
      // primaryFailureReason의 사유는 그대로 살아 있다(claude -p는 성공 시 stderr가 비어 차이가 없다).
      stdio: ["pipe", "pipe", "pipe"],
    });
  // 한도 판정은 raw 텍스트가 나오는 **이 한 자리**에 건다(§8.1): 성공 경로는 봉투를 풀고(claude),
  // 예외 경로는 stdout+stderr로 사유를 가른다. 판정 자체는 llm-limit(순수)에 있고 여기는 입구를
  // 고르기만 한다 — 이 파일에 규칙을 적으면 테스트가 영원히 못 본다.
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
    throw e; // 한도가 아니면 원 예외 그대로(stack·stderr가 살아 있어야 진단이 된다)
  }
}

/** win32 셸 경유 전용 인용 — 공백이 든 토큰만 감싼다(이미 `"`로 시작하면 그대로 둔다).
 *  Node의 `shell: true`는 file·args를 그대로 공백으로 이어 `cmd.exe /d /s /c "…"`에 넘기므로
 *  공백이 든 경로가 두 토큰으로 쪼개진다. 공급자 조립이 값에 공백을 두지 않는 계약이라
 *  (`-c model_reasoning_effort="high"`) 실제로 감싸지는 것은 실행 파일 경로 정도다. */
function quoteForShell(token: string): string {
  return /\s/.test(token) && !token.startsWith('"') ? `"${token}"` : token;
}

/** 폴백 로그에 실을 주 공급자 실패 사유 — **stderr 우선, 뒤 300자, 한 줄**.
 *  execFileSync 예외의 message는 `Command failed: <전체 명령줄>`인데 codex는 인자가 스무 개가 넘어
 *  명령줄만으로 300자를 채운다 — formatRunError(message + " — " + stderr를 300자로 자름)를 그대로
 *  쓰면 진짜 사유(한도·인증·네트워크)가 **잘려 사라진다**. 그래서 stderr가 있으면 그것만 싣는다
 *  (기존 `실패 …` 로그의 formatRunError는 그대로 — 그쪽은 claude 명령줄이라 짧다).
 *  **뒤** 300자인 이유(T5 실측): codex는 결정적 `Error: …` 줄 **앞에** WARNING·배너를 먼저 찍는다 —
 *  앞을 자르면 경고만 남고 사유가 떨어진다. 줄바꿈은 ` | `로 접어 '폴백:' 로그가 한 줄로 grep된다. */
function primaryFailureReason(e: unknown): string {
  const stderr = (e as { stderr?: unknown } | null)?.stderr;
  const detail = stderr == null ? "" : String(stderr).trim().replace(/\s*\r?\n\s*/g, " | ");
  return detail !== "" ? detail.slice(-300) : formatRunError(e);
}

/** 모든 패스의 LLM 호출 — 정책 공급자 + 폴백(설계 §5). `callLlm(prompt, allowedTools): string` 계약은
 *  그대로라 검증기·run-enrich·ingest 쪽은 이 교체를 모른다.
 *  allowedTools(Task 5): enrich benchmark 종의 WebSearch — 값은 run-enrich의 enrichAllowedTools가
 *  판단해 callLlm으로 넘어오고, 여기는 통과시킬 뿐이다(러너에 판단을 두면 테스트가 못 본다.
 *  공급자별 번역(codex `--search`)도 llm-provider.ts의 몫). */
function callProvider(prompt: string, opts: RunOpts, allowedTools?: readonly string[]): string {
  const mk = (p: LlmProvider) => buildProviderCommand(p, prompt, {
    model: opts.model, codexModel: opts.codexModel, effort: opts.effort, allowedTools, cwd: process.cwd(),
    outputFile: path.join(os.tmpdir(), `ah-llm-${process.pid}-${Date.now()}.md`), isWin: process.platform === "win32",
    codexExecutable, env: process.env,
  });
  const primary = mk(opts.provider);
  let secondary: ProviderCommand | null = null;
  if (opts.fallback) {
    // 보조 조립 실패(예: codex CLI 미설치)는 이 회차를 죽일 사유가 아니다 — 주 공급자만으로 간다.
    // 경고는 회차당 1회만(secondaryBuildWarned) — 원인이 환경 사실이라 호출마다 같은 줄이 반복된다.
    try { secondary = mk(otherProvider(opts.provider)); }
    catch (e) {
      if (!secondaryBuildWarned) {
        secondaryBuildWarned = true;
        log(`폴백 공급자 조립 불가(${otherProvider(opts.provider)}): ${formatRunError(e)} — 주 공급자만(이 회차 1회만 알림)`);
      }
    }
  }
  // 폴백 로그에 "주가 **왜** 죽었나"를 싣기 위한 포착. runWithFallback은 주 예외를 둘 다 실패할 때만
  // 던지므로(폴백 성공 경로에선 삼킨다 — §5), 사유는 여기서 지나가며 적는다. 판정은 그대로 규칙 쪽에
  // 두고 이 래퍼는 **관찰만** 한다(사유 판별을 여기 다시 적으면 규칙이 두 곳으로 갈린다).
  // 08-06 실패 18건의 교훈과 같은 줄: 폴백이 났다는 사실만 남고 원인이 안 남으면 한도인지 인증인지
  // 네트워크인지를 이력이 못 말한다.
  let primaryFailure: string | null = null;
  const exec = (cmd: ProviderCommand): string => {
    try {
      const out = execCommand(cmd);
      if (cmd === primary && out.trim() === "") primaryFailure = "빈 응답";
      return out;
    } catch (e) {
      if (cmd === primary) {
        const limit = asLimitError(e);
        // 사유 어휘에 "한도"를 더한다(기존은 "빈 응답" 또는 stderr 뒤 300자). 폴백이 난 이유가
        // 한도인지 고장인지는 이력에서 가장 먼저 읽어야 할 한 글자다(§8.2).
        primaryFailure = limit
          ? `한도(${limit.provider}${limit.resetAt ? ` · 재설정 ${limit.resetAt.toISOString()}` : " · 재설정 미상"})`
          : primaryFailureReason(e);
      }
      throw e;
    }
  };
  const r = runWithFallback(primary, secondary, exec);
  // 라벨 문자열을 파싱하지 않는다 — 어느 명령이 답했는지는 동일성으로 안다(라벨 형식 변경에 안 깨진다).
  const used: LlmProvider = r.used === primary ? opts.provider : otherProvider(opts.provider);
  if (used === "claude") llmCounters.llmClaude++; else llmCounters.llmCodex++;
  if (r.fellBack) {
    llmCounters.llmFallbacks++;
    // "성공"이 아니라 "응답"이다 — 보조가 빈 문자열을 돌려줘도 그대로 반환하는 계약(§5)이라
    // 성공이라 단정하면 로그가 거짓말한다(뒤이어 파서의 빈손 착지 로그가 따라붙는다).
    log(`폴백: ${primary.label} 실패(${primaryFailure ?? "사유 미상"}) → ${r.used.label} 응답`);
  }
  return r.text;
}

// 논문 한 편의 최소 형상은 drain-notes.ts가 소유한다(그 루프의 계약이라 그쪽에 산다).
type PaperRow = DrainPaper;
// RunOpts는 @/notes/run-opts로 옮겼다(T9 §7.7) — 데몬이 정책 → 스냅샷 변환을 논문마다 하는데,
// 그 변환을 테스트가 볼 수 있어야 해서 타입과 함께 순수 모듈로 내려갔다.

/** 정리 노트 — 본문 전량 투입 → 노트 저장(비싼 쪽). 반환값이 곧 연결 제안 입력이라 `all`은 그대로 이어 쓴다.
 *  요약은 buildSectionsDigest로 만든다 — `--stage suggest`가 저장된 노트에서 복원할 때와 같은 함수(입력 동일 보장). */
async function runNote(db: Db, p: PaperRow, opts: RunOpts): Promise<SuggestInput> {
  const fact = await buildFactPackage(db, p.id);
  const context = buildPaperContext({ pages: p.pages, fullText: p.fullText });
  log(`정리 노트: ${p.title}`);
  const rawA = callProvider(buildNotePrompt({ title: p.title ?? "(무제)", context, fact }), opts);
  const system = await buildSystemPackage(db, p.id);
  await ingestNote(db, p.id, rawA, {
    // 공급자 라벨("claude:sonnet"·"codex:gpt-6-astra") — 노트 provenance가 "어느 CLI의 어느 모델이
    // 이 노트를 썼나"를 말해야 한다(모델명만 남기면 공급자가 둘인 뒤로는 같은 이름이 서로 다른 것을 뜻한다).
    model: providerLabel(opts.provider, opts),
    effort: opts.effort ?? CLI_DEFAULT, // model과 같은 센티널 — null(=--effort 미전달)도 "그때의 선택"으로 남긴다
    // areaSlugs는 T6(§5)에서 빠졌다 — SystemPackage에 내 Area 층이 더는 없다. 과거 노트 행의
    // context_snapshot에 남아 있는 areaSlugs 키는 그대로 둔다(jsonb·감사값 — 소급 수정 안 함).
    contextSnapshot: { taskCount: system.taskSlugs.length, conceptCount: system.conceptSlugs.length },
  });
  const a = parseNoteOutput(rawA);
  return { signals: a.signals, sectionsDigest: buildSectionsDigest(a.sections) };
}

/** 연결 제안 — 노트 요약+신호로 분류 제안(싼 쪽). 체계 목록은 여기서 다시 읽는다: `--stage suggest`엔 정리 노트가 없고,
 *  `all`에서도 정리 노트 직후와 값이 같다(정리 노트는 tasks/methods/inbox를 건드리지 않는다) — 쿼리 1회 비용으로 단계 독립. */
async function runSuggest(db: Db, p: PaperRow, input: SuggestInput, opts: RunOpts): Promise<IngestSuggestionsResult> {
  const system = await buildSystemPackage(db, p.id);
  log(`연결 제안: ${p.title}`);
  const rawB = callProvider(
    buildSuggestPrompt({ title: p.title ?? "(무제)", signals: input.signals, sectionsDigest: input.sectionsDigest, system }),
    opts,
  );
  return ingestSuggestions(db, p.id, rawB); // 성공 시 suggestVersion 기록도 여기서(ingest-note.ts)
}

// enrich(절 보강) 한 종의 배선(상한 → 발췌 → 프롬프트 → 인입)은 `@/notes/run-enrich`에 있다 — 여기 두면
// callProvider가 execFileSync 직결이라 테스트가 그 배선을 못 본다(그 모듈 헤더에 논증). 러너의 몫은
// 공급자·모델·effort를 닫아 `callLlm` 한 줄로 넘기는 것뿐이다.

// 한도 처리(정책 일시정지 + 집계를 실은 BlockedSignal)는 drain-notes.ts가 소유한다 — 세 입구
// (데몬 drainNotes·데몬 drainBatch·--once)가 같은 계약을 쓰기 때문이다. 여기서는 log만 닫아 넘긴다.
const blockLimit = (db: Db, limit: LimitError, tally: BlockableTally) => blockOnLimit(db, limit, tally, log);

// ── 데몬 상태(프로세스 한 벌) ────────────────────────────────────────────────
/** 라운드 캡의 기본값 — 정책 limitPerRun이 0/비정상일 때만 쓰는 폴백(스키마 기본값과 같은 10).
 *  캡 자체는 **정책 limitPerRun**이다(최종 리뷰 I-3): 사람이 /status에서 정한 숫자가 데몬에서만
 *  무시되면 화면이 거짓말한다. 처리량은 이 캡이 줄이지 않는다 — pump 루프가 라운드 사이에 다시
 *  판정하고, 백로그가 남으면 30초 안전망이 곧바로 다음 라운드를 연다(§7.5). */
const DRAIN_DEFAULT_CAP = 10;
/** 배치(enrich·verify) 점검 주기 — 종전 OS 60분 틱을 프로세스 안으로 옮긴 값. */
const BATCH_TICK_MS = 60 * 60_000;

let signal: LoopSignal | null = null;   // 진행 중에 겹쳐 온 신호(등급이 센 쪽이 남는다)
let running = false;                    // 직렬 보장
let stopping = false;                   // SIGINT/SIGTERM
let idleResolve: (() => void) | null = null;

/** 실패한 논문의 억제 기억(리뷰 R1 ①). 실패해도 노트가 안 생겨 **다음 선별에 또 뽑히므로**, 이게
 *  없으면 결정적으로 실패하는 1편이 30초 안전망마다 LLM을 다시 부른다(구독을 태운다). 규칙·만료는
 *  순수 조각에 있고 여기는 프로세스 한 벌의 기억을 들고 있을 뿐이다. */
const failCooldown = createFailureCooldown(NOTE_RUNNER_FAIL_COOLDOWN_MS);
/** "억제 중" 안내를 마지막으로 찍은 시각(0 = 아직) — 로그 소음만 줄이는 값이라 판정에는 안 든다. */
let suppressNoticeAt = 0;

/** 회차 집계는 job_runs 한 행의 것이다 — 데몬은 프로세스가 오래 살아 모듈 카운터가 누적되므로
 *  drain마다 0으로 되돌린다(안 그러면 두 번째 회차의 llmClaude가 첫 회차분을 껴안는다). */
function resetLlmCounters() {
  llmCounters.llmClaude = 0; llmCounters.llmCodex = 0; llmCounters.llmFallbacks = 0;
}

/** note→suggest 백로그를 훑는다(창 무시·논문당 순차·동시 1편). 반환 = **끝낸** 논문 수(진척).
 *  실패는 진척이 아니다 — 호출부가 이 값으로 "계속 돌까"를 정하므로 failed를 더하면 실패 1편이
 *  루프를 영원히 돌린다(리뷰 R1 ①). */
async function drainNotes(db: Db): Promise<number> {
  // 대상 선별은 기존 규칙 그대로 재사용한다(pinned 우선·겹침 제외·노트 큐가 먼저 예산을 쓴다).
  // 라운드 캡 = **정책 limitPerRun**(I-3) — 라운드마다 다시 읽는다(사람이 방금 내린 숫자가 즉시 든다).
  const roundPolicy = await loadOrInitPolicy(db);
  const cap = roundPolicy.limitPerRun > 0 ? roundPolicy.limitPerRun : DRAIN_DEFAULT_CAP;
  const { aTargets: allA, bTargets: allB } = await selectTargetsForMode(db, "all", cap, 0);
  // 방금 실패한 논문은 잠시 건너뛴다 — 실패해도 노트가 없어 선별에는 계속 뜬다(억제가 유일한 간격).
  const now = new Date();
  const live = (t: NoteTarget) => !failCooldown.shouldSkip(t.id, now);
  const aTargets = allA.filter(live);
  const bTargets = allB.filter(live);
  const suppressed = (allA.length - aTargets.length) + (allB.length - bTargets.length);
  const jobs: DrainJob[] = [
    ...aTargets.map((t) => ({ t, stages: "note_suggest" as const })),
    ...bTargets.map((t) => ({ t, stages: "suggest" as const })),
  ];
  if (jobs.length === 0) {
    // 억제 중에는 30초마다 여기로 오므로 안내를 주기당 1회로 줄인다 — 매 틱 찍으면 시간당 120줄이
    // 나고, 정작 읽어야 할 진행·실패 줄이 그 한 문장으로 덮인다(폴백 경고를 회차 1회로 줄인 것과 같은 규율).
    if (suppressed > 0 && Date.now() - suppressNoticeAt >= NOTE_RUNNER_FAIL_COOLDOWN_MS) {
      suppressNoticeAt = Date.now();
      log(`대상 ${suppressed}편이 최근 실패로 억제 중 — 실패가 반복될수록 간격이 2배씩 늘어난다`
        + `(${NOTE_RUNNER_FAIL_COOLDOWN_MS / 60_000}분부터·상한 ${NOTE_RUNNER_FAIL_COOLDOWN_MAX_MS / 3_600_000}시간`
        + ` · /status [지금 실행]을 누르면 즉시)`);
    }
    return 0;
  }
  resetLlmCounters();
  const summary = await recordRun(db, "notes", async () => {
    log(`즉시 처리 — 대상 ${jobs.length}편(note ${aTargets.length}·suggest ${bTargets.length}, 시간 창 무시)`);
    // §7.7 설정 스냅샷은 논문마다 읽는다 — 요약의 model/effort 칸에도 **마지막으로 쓴 값**이
    // 실려야 해서 라운드가 진행하는 동안 이 변수가 따라간다(초깃값은 라운드 캡을 읽은 그 정책).
    let opts: RunOpts = runOptsFromPolicy(roundPolicy);
    // 함수인 이유는 --once의 summary()와 같다 — blocked 종결도 **그 시점까지의** 집계를 실어야 한다.
    const summary = (r: DrainRoundTally): NoteRunSummary => ({
      targets: jobs.length, done: r.doneA + r.doneB, failed: r.failed, pass: "note→suggest",
      targetsA: aTargets.length, targetsB: bTargets.length, doneA: r.doneA, doneB: r.doneB,
      deposited: r.deposited, autoApplied: r.autoApplied,
      skippedRejected: r.skippedRejected, skippedUnknown: r.skippedUnknown,
      model: providerLabel(opts.provider, opts), effort: opts.effort ?? CLI_DEFAULT,
      // 이 회차는 배치 큐를 돌지 않는다 — 0으로 채워 요약 계약(satisfies)을 지킨다.
      ...emptyEnrichTally(0), ...emptyPassVTally(0), ...llmCounters,
    });
    // 루프 본체는 drain-notes.ts가 소유한다(I-6) — `--once`와 **같은 함수**다.
    return summary(await drainNotesRound(db, jobs, {
      runNote: (p, o) => runNote(db, p, o),
      runSuggest: (p, input, o) => runSuggest(db, p, input, o),
      loadSuggestInput: (paperId) => loadSuggestInput(db, paperId),
      // 논문마다 정책을 다시 읽어 스냅샷을 잡고, 그 사이 꺼졌거나 일시정지됐으면 라운드를 끊는다(I-5).
      readPolicy: async () => {
        const p = await loadOrInitPolicy(db);
        opts = runOptsFromPolicy(p);
        return {
          opts,
          stop: !p.enabled ? "정책 비활성" : p.pausedReason ? `정책 일시정지(${p.pausedReason})` : null,
        };
      },
      cooldown: failCooldown,
      log,
      now: () => new Date(),
      shouldStop: () => stopping,
      summary,
    }));
  });
  // 진척 = 끝낸 편수. 실패를 세면 "실패 1편 → 다시 판정 → 같은 1편 → 실패"가 무한 즉시 재시도가 된다.
  return summary.done;
}

/** enrich·verify 배치 한 판(정책 예산대로). 창 판정은 호출부가 이미 했다. */
async function drainBatch(db: Db): Promise<void> {
  const policy = await loadOrInitPolicy(db);
  const opts = runOptsFromPolicy(policy);
  const enrichLimit = policy.enrichLimitPerRun;
  const verifyLimit = policy.verifyLimitPerRun;
  const dTargets = enrichLimit > 0 ? await selectEnrichTargets(db, enrichLimit) : [];
  const vCount = verifyLimit > 0 ? await countVerifyTargets(db, verifyLimit) : 0;
  // 0건이면 이력을 남기지 않는다(기존 규율 — 백로그 소진 후 빈 이력 방지).
  if (dTargets.length === 0 && vCount === 0) return;
  resetLlmCounters();
  await recordRun(db, "notes", async () => {
    log(`배치 — 개념 ${dTargets.length}종·검증 ${vCount}종(예산 ${enrichLimit}·${verifyLimit})`);
    // 두 집계는 루프보다 **앞**에 산다(T8 5a와 같은 논거) — blocked 회차도 같은 요약을 싣기 위해서다.
    let vTally = emptyPassVTally(0);
    let tally = emptyEnrichTally(dTargets.length);
    const summary = (): NoteRunSummary => ({
      targets: 0, done: 0, failed: 0, pass: "enrich+verify",
      targetsA: 0, targetsB: 0, doneA: 0, doneB: 0,
      deposited: 0, autoApplied: 0, skippedRejected: 0, skippedUnknown: 0,
      model: providerLabel(opts.provider, opts), effort: opts.effort ?? CLI_DEFAULT,
      ...tally, ...vTally, ...llmCounters,
    });
    // 예산은 **한 번에** 준다. 멈춤만 훅으로 넘겨 runVerify가 종 사이마다 확인한다(리뷰 R2) —
    // 예산을 1씩 쪼개 여러 번 부르면 선별이 순수 읽기(결정론)라 실패한 top-1이 매 호출 다시 뽑혀
    // "다음 회차 재선정" 계약이 한 배치 안에서 소진된다. 종료 대기 상한(§7.6)은 이 훅이 지킨다.
    if (verifyLimit > 0) {
      vTally = await runVerify(db, verifyLimit, {
        callLlm: (prompt, allowedTools) => callProvider(prompt, opts, allowedTools),
        log,
        shouldStop: () => stopping,
      });
      log(passVDoneLine(vTally));
    }
    for (const target of dTargets) {
      if (stopping) { log("종료 요청 — 남은 개념은 다음 틱이 잇는다"); break; }
      try {
        const r = await runEnrich(db, target, {
          callLlm: (prompt, allowedTools) => callProvider(prompt, opts, allowedTools),
          log,
        });
        tally = addEnrichResult(tally, r);
        log(enrichDoneLine(target, r));
      } catch (e) {
        const limit = asLimitError(e); // 개념 단위 격리 대상이 아니다(위와 같은 논거)
        if (limit) throw await blockLimit(db, limit, summary());
        tally = addEnrichFailure(tally);
        log(`실패 ${target.kind}/${target.slug}: ${formatRunError(e)}`);
      }
    }
    if (tally.dSectionSumMismatch > 0) log(`⚠ 절 집계 불일치 ${tally.dSectionSumMismatch}종`);
    return summary();
  });
  // ⚠ 알려진 한계: runVerify는 "던지지 않는 계약"이라 검증기 안에서 난 LimitError는 여기까지
  //   올라오지 못한다(그 회차는 vUnparsed/failedV로 남는다). 한도 감지가 걸리는 자리는 note·suggest·
  //   enrich 세 곳이고, 그 셋 중 하나가 걸리면 일시정지가 서므로 실질 공백은 "verify만 도는 회차"뿐이다.
}

/**
 * 큐레이션 한 회차(개념 층 §3.1) — 사람이 [지금 큐레이션]을 눌렀거나 배치 틱에서 주기가 도래했을 때.
 *
 * drainBatch와 다른 점 하나: **0건이어도 이력을 남긴다.** 이 행의 startedAt이 주기의 기준
 * (curateDue)이라, 안 남기면 매 틱마다 같은 후보를 다시 훑는다(0050 이후 후보 묶음 자체는 이 행이
 * 아니라 methods.curated_at이 정한다 — 이력은 **언제 또 돌릴까**만 답한다). 한도는 노트·배치와
 * **같은 경로**다(blockOnLimit → 정책 일시정지 → blocked 회차 → pump가 대기).
 */
async function drainCurate(db: Db): Promise<void> {
  const policy = await loadOrInitPolicy(db);
  const opts = runOptsFromPolicy(policy);
  resetLlmCounters();
  await recordRun(db, "curate", async () => {
    log("큐레이션 — 후보 수집 → 묶음별 호출(≤3) → 적용");
    try {
      const summary = await runCurate(db, {
        embed,
        // 노트 러너와 **같은** 정책 공급자·폴백을 탄다(§3.2) — 큐레이터만 다른 모델을 쓰면
        // /status에서 고른 공급자가 조용히 갈린다. 동기 callProvider를 계약(Promise)에 맞춰 감싼다.
        callLlm: async (prompt) => callProvider(prompt, opts),
        // 종료 대기 상한(§7.6) — 전수 임베딩 스윕이 SIGTERM을 수 분 붙잡지 않게 한다(배치의 enrich 루프와 같은 훅).
        shouldStop: () => stopping,
      });
      log(summary.called
        ? `큐레이션 완료 — 후보 ${summary.candidates}·호출 ${summary.calls}·병합 ${summary.merged}·개명 ${summary.renamed}`
          + `·제안 ${summary.proposed}·건너뜀 ${summary.skipped}`
        : "큐레이션 — 후보 0건(호출 없음)");
      // 공급자 칸도 함께 싣는다(노트 회차와 같은 규율 — 어느 공급자가 이 회차를 돌렸나).
      return { ...summary, ...llmCounters };
    } catch (e) {
      // 한도는 큐레이션 탓이 아니다 — 같은 벽이라 다음 큐도 못 넘는다(§8.3). 후보 수는 예외에
      // 실려 오지 않으므로 0으로 닫는다(called는 true — 부르다 막힌 것이지 안 부른 게 아니다).
      const limit = asLimitError(e);
      // 공급자 칸은 blocked 회차에도 싣는다(노트·배치와 같은 규율) — 막히기 전에 어느 공급자를
      // 몇 번 불렀는지가 빠지면 "한도가 왜 지금 났나"를 이력만 보고는 못 읽는다.
      // calls도 0으로 닫는다 — 몇 번째 묶음에서 벽을 만났는지는 예외에 실려 오지 않는다(candidates와 같은 규율).
      const tally: CurateRunSummary = { candidates: 0, called: true, calls: 0, unreadable: 0, merged: 0, renamed: 0, proposed: 0, skipped: 0 };
      if (limit) throw await blockLimit(db, limit, { ...tally, ...llmCounters });
      throw e;
    }
  });
}

/**
 * 큐레이션 주기 판정의 입력 둘을 긁어온다(R5 · 수정 라운드 1 M1) — 판정 자체는 curateDue(순수)다.
 * 마지막 **성공**은 주기를, 그 뒤의 **연속 실패**는 백오프를 정한다(결정적으로 실패하는 회차가
 * 배치 틱마다 LLM 호출 1회를 태우지 않게). 둘 다 인덱스 조회이고 배치 틱에서만 불린다.
 */
async function curateDueNow(db: Db): Promise<boolean> {
  const [lastOk, lastFail] = await Promise.all([lastOkOf(db, "curate"), runFailureStreak(db, "curate")]);
  return curateDue(lastOk, lastFail, Date.now());
}

/**
 * 처리 루프 — 직렬. 진행 중이면 신호만 쌓고 즉시 돌아가고(running), 끝난 뒤 스스로 한 번 더 판정한다.
 * 판정 자체는 planNextWork(순수)이고 여기 있는 것은 그 입력을 DB에서 긁어오는 일뿐이다.
 */
async function pump(db: Db): Promise<void> {
  if (running) return;
  running = true;
  try {
    for (;;) {
      if (stopping) break;
      const taken = signal; signal = null;
      const policy = await loadOrInitPolicy(db);
      let cur = taken;
      // 데몬 쪽 일시정지 가드(T8과 같은 규칙, 같은 컬럼) — `--once`는 1-b 블록이, 데몬은 이 값이
      // planNextWork의 paused로 들어가 모든 신호를 이긴다(§8.3). 규칙을 두 벌로 적지 않기 위해
      // 판정은 planNextWork에 두고 여기서는 읽기만 한다. shouldRunNow는 이 컬럼을 보지 않는다.
      const paused = policy.pausedReason != null;
      const inWindow = inPolicyWindow(policy, new Date());
      if (!paused && policy.runNowRequested) {
        // 플래그와 NOTIFY는 같은 뜻이다(§7.8). 1회성이므로 실행 전에 먼저 내린다(실패해도 재소비 방지).
        await consumeRunNow(db);
        cur = mergeSignal(cur, "run_now");
        log("runNowRequested 소비 — 창 무시 1회");
      }
      // 사람이 누른 [지금 실행]·[재개]는 "지금 다시 해 보라"는 뜻이다 — 실패 억제를 비운다(리뷰 R1 ①).
      // 자동 신호(paper_ready·tick)는 비우지 않는다: 그랬다간 새 논문 한 편이 올 때마다 억제가 풀려
      // 실패하는 논문이 다시 매번 시도된다(억제가 있으나 마나가 된다).
      if (cur === "run_now" || cur === "resume") { failCooldown.clear(); suppressNoticeAt = 0; }
      // 백로그는 **수만** 묻는다(리뷰 R1 ②) — selectTargetsForMode는 논문 전량의 full_text를 끌어와
      // 해시하므로 30초마다 부를 질의가 아니다. 비싼 선별은 실제로 훑을 때(drainNotes)만 돈다.
      // 억제 중인 논문은 아예 빼고 센다(리뷰 R2) — 안 그러면 "백로그 있음 → drain → 전원 필터 →
      // 0편"의 헛걸음이 30초마다 돌아 비싼 선별이 되살아난다.
      const action = planNextWork({
        // enabled=false는 "지금은 일하지 마라"라 paused와 같은 자리에 넣는다. run_now만 그것을
        // 넘는다 — shouldRunNow(--once)의 우선순위와 같은 규칙을 데몬에서도 지킨다.
        paused: paused || (!policy.enabled && cur !== "run_now"),
        backlog: await countBacklog(db, failCooldown.activeIds(new Date())),
        signal: cur,
        inWindow,
        // 큐레이션 주기는 job_runs에서 직접 읽는다(R5) — 판정은 curateDue(순수)가 하고 여기는
        // 그 입력을 긁어올 뿐이다. **배치 틱일 때만** 읽는다: planNextWork가 이 칸을 보는 조합이
        // tick ∧ 창 하나뿐인데(버튼 신호는 주기를 안 본다) 30초 안전망이 부르는 평범한 pump마다
        // job_runs를 두 번 더 읽을 이유가 없다.
        curateDue: cur === "tick" && inWindow ? await curateDueNow(db) : false,
      });
      if (action.kind === "wait") break;
      try {
        if (action.kind === "drain_notes") {
          // 진척(끝낸 편수)이 0이면 멈춘다 — 실패·skip만 남은 상태에서 계속 돌면 같은 논문을
          // 백오프 없이 다시 부른다(리뷰 R1 ①). 다음 기회는 30초 안전망이 준다.
          if (await drainNotes(db) === 0) break;
        } else if (action.kind === "drain_curate") {
          // 배치와 같은 종결 규율: 한 판 돌고 루프를 닫는다. 남은 노트 백로그는 30초 안전망이 곧
          // 다음 라운드를 열고, enrich·verify 배치는 다음 배치 틱이 잇는다.
          await drainCurate(db); break;
        } else if (action.kind === "drain_batch") {
          await drainBatch(db); break;
        } else {
          await drainNotes(db); await drainBatch(db); break;
        }
      } catch (e) {
        if (!(e instanceof BlockedSignal)) throw e;
        // 일시정지·이력 종결은 blockOnLimit과 recordRun이 이미 했다(집계를 실은 blocked 회차).
        // 여기 남은 일은 루프를 대기로 보내는 것뿐이다 — 자동 재개 없음(D10), /status [재개]까지.
        log(`${e.message} · /status [재개]까지 새 논문을 시도하지 않는다`);
        break;
      }
    }
  } catch (e) {
    // 루프를 죽이지 않는다 — 30초 안전망이 다음 판정을 다시 부른다(DB 일시 장애가 데몬을 끝내면
    // 스케줄러 재시작에 기대게 되고, 그 사이 백로그가 쌓인다).
    log(`루프 오류(대기로 복귀): ${formatRunError(e)}`);
  } finally {
    running = false;
    if (stopping && idleResolve) { idleResolve(); idleResolve = null; }
  }
}

async function runDaemon(url: string): Promise<void> {
  const workSql = postgres(url, { max: 2, idle_timeout: 10, connection: PG_CONNECTION });
  const db = drizzle(workSql, { schema }) as unknown as Db;
  // 잠금·LISTEN 전용 연결 — Drizzle 풀과 **별개**다. advisory lock은 세션에 붙으므로 풀이 돌려쓰는
  // 커넥션에 걸면 그 커넥션이 반환·재사용되는 순간 조용히 풀린다. reserve()로 한 커넥션을 프로세스
  // 수명 내내 쥔다(postgres.js의 listen은 그와 별개로 자기 연결을 쓴다 — 끊기면 자동 재-LISTEN).
  const ctl = postgres(url, { max: 1, connection: { ...PG_CONNECTION, application_name: "ah-note-runner" } });
  let lock: Awaited<ReturnType<typeof ctl.reserve>> | null = null;
  let listener: { unlisten: () => Promise<void> } | null = null;
  let poll: SafetyPoll | null = null;
  let tick: ReturnType<typeof setInterval> | null = null;
  let stopRequests = 0;
  const onStop = (name: string) => {
    stopRequests++;
    if (stopRequests >= 2) { log(`${name} 재수신 — 즉시 종료(진행 중 호출은 버린다)`); process.exit(130); }
    stopping = true;
    log(`${name} — 진행 중 호출을 마치고 종료한다(최대 ${CLAUDE_CALL_TIMEOUT_MS / 60_000}분. 다시 누르면 즉시)`);
    if (!running && idleResolve) { idleResolve(); idleResolve = null; }
  };
  process.on("SIGINT", () => onStop("SIGINT"));
  process.on("SIGTERM", () => onStop("SIGTERM"));

  try {
    lock = await ctl.reserve();
    const held = lock;
    const startup = await runDaemonStartup({
      tryLock: async () => {
        const [row] = await held<{ locked: boolean }[]>`select pg_try_advisory_lock(${NOTE_RUNNER_LOCK_KEY}) as locked`;
        return row?.locked === true;
      },
      notifyRunNow: () => notifyNoteRunner(db, "run_now"),
      abortUnfinishedRuns: () => abortUnfinishedRuns(db),
      loadPaused: async () => (await loadOrInitPolicy(db)).pausedReason != null,
      log,
    });
    if (!startup.ok) return; // 잠금 실패 — 신호는 보냈다. exit 0으로 조용히 끝난다.

    log(`데몬 시작 — 잠금 ${NOTE_RUNNER_LOCK_KEY}·채널 ${NOTE_RUNNER_CHANNEL}`
      + `·안전망 ${NOTE_RUNNER_SAFETY_POLL_MS}ms·배치 틱 ${BATCH_TICK_MS / 60_000}분`);
    // 4. 백로그 훑기(paused면 planNextWork가 곧장 wait를 준다). 기동 직후 배치 틱도 한 번 넣는다 —
    //    서버가 꺼져 있던 동안 밀린 enrich·verify를 다음 정시(최대 60분 뒤)까지 기다리지 않게(사용자 09-20:
    //    "돌리는 시간으로 하면 서버가 꺼져 있을 때 밀린다"). 창 밖이면 planNextWork가 wait를 준다.
    // 5. 깨우기를 **백로그 훑기보다 먼저** 건다(09-20 실측 — 기동 직후 배치 틱이 8분을 도는 동안 온
    //    `curate` 신호가 유실됐다). 30초 안전망은 paper_ready(백로그)·run_now(플래그)만 되살리고 curate에는
    //    남는 표지가 없어 안전망이 못 덮는다. pump는 running 가드로 직렬이라 먼저 걸어도 신호는 병합만
    //    되고 라운드가 끝난 뒤 스스로 한 번 더 판정한다(스펙 §7.3의 순서 예외 — 이유는 이 한 줄).
    listener = await ctl.listen(NOTE_RUNNER_CHANNEL, (payload) => {
      const s = parseNotifyPayload(payload);
      if (!s) { log(`알 수 없는 신호 무시: ${payload}`); return; }
      log(`신호 ${payload}`);
      signal = mergeSignal(signal, s);
      void pump(db);
    });
    signal = mergeSignal(signal, "tick");
    await pump(db);
    /**
     * 안전망 틱 1회 — **잠금 점검 먼저, 그다음 판정**(리뷰 R1 ③).
     * advisory lock은 세션에 붙으므로 이 커넥션이 조용히 끊겼다 다시 붙으면 잠금만 사라진다:
     * 프로세스는 멀쩡한데 둘째 러너가 들어와 같은 논문을 동시에 돈다(이 태스크가 없애려던 고장).
     * 상실이면 **이 프로세스가 물러난다** — 스케줄러가 1분 뒤 되살리고, 그때 잠금을 쥔 쪽이 하나로
     * 남는다(먼저 죽는 쪽이 늘 안전한 쪽이다). 점검 자체가 실패하면(DB 일시 장애) 판단을 미룬다.
     */
    const safetyTick = async (): Promise<void> => {
      try {
        const [row] = await held<{ n: number }[]>`
          select count(*)::int as n from pg_locks
          where locktype = 'advisory' and objid = ${NOTE_RUNNER_LOCK_KEY} and pid = pg_backend_pid()`;
        let reacquired = false;
        if (Number(row?.n ?? 0) === 0) {
          const [r] = await held<{ locked: boolean }[]>`select pg_try_advisory_lock(${NOTE_RUNNER_LOCK_KEY}) as locked`;
          reacquired = r?.locked === true;
        }
        const health = lockHealth(Number(row?.n ?? 0), reacquired);
        if (health === "lost") {
          log("잠금 상실 — 다른 러너가 있음. 이 프로세스는 물러난다(스케줄러가 1분 뒤 재시작)");
          process.exit(1);
        }
        if (health === "reacquired") log("잠금이 끊겼다 다시 잡혔다(연결 재수립) — 계속 진행");
      } catch (e) {
        log(`잠금 확인 실패(다음 주기에 다시 본다): ${formatRunError(e)}`);
      }
      await pump(db);
    };
    // 안전망은 startSafetyPoll(가짜 타이머로 못박은 조각)에 맡긴다. 여기서 setInterval을 직접 부르면
    // 주기 리터럴과 예외 삼킴이 테스트 밖으로 새어 나간다.
    poll = startSafetyPoll(() => { void safetyTick(); }, NOTE_RUNNER_SAFETY_POLL_MS,
      (e) => log(`안전망 폴링 오류(다음 주기에 다시 본다): ${formatRunError(e)}`));
    tick = setInterval(() => { signal = mergeSignal(signal, "tick"); void pump(db); }, BATCH_TICK_MS);

    await new Promise<void>((resolve) => {
      if (stopping && !running) { resolve(); return; }
      idleResolve = resolve;
    });
    log("종료");
  } finally {
    if (poll) poll.stop();
    if (tick) clearInterval(tick);
    if (listener) { try { await listener.unlisten(); } catch { /* 종료 경로 — 무시 */ } }
    if (lock) {
      // 연결을 닫기만 해도 커널이 풀지만, 명시 해제가 있으면 다음 기동이 곧바로 잠금을 잡는다.
      try { await lock`select pg_advisory_unlock(${NOTE_RUNNER_LOCK_KEY})`; } catch { /* 무시 */ }
      lock.release();
    }
    await ctl.end({ timeout: 5 });
    await workSql.end({ timeout: 5 });
  }
}

/** 기존 1회 경로(디버깅·수동). 달라진 것은 앞뒤의 잠금과 5번 가드 삭제뿐 — 판정·예산·큐 배분·
 *  한도 처리(T8)는 종전 그대로다. `process.exit(0)`이 아니라 `return`인 것이 유일한 형태 변화다:
 *  이 함수는 finally에서 잠금을 풀고 연결을 닫으므로 중간 exit는 그 정리를 건너뛴다. */
async function runOnce(url: string): Promise<void> {
  const workSql = postgres(url, { max: 2, idle_timeout: 10, connection: PG_CONNECTION });
  const db = drizzle(workSql, { schema }) as unknown as Db;
  const ctl = postgres(url, { max: 1, connection: { ...PG_CONNECTION, application_name: "ah-note-run-once" } });
  let lock: Awaited<ReturnType<typeof ctl.reserve>> | null = null;
  try {
    lock = await ctl.reserve();
    const [row] = await lock<{ locked: boolean }[]>`select pg_try_advisory_lock(${NOTE_RUNNER_LOCK_KEY}) as locked`;
    if (row?.locked !== true) {
      log("데몬이 살아 있음 — run_now 신호를 보내고 종료(수동 실행이 데몬을 깨우는 손잡이다)");
      await notifyNoteRunner(db, "run_now");
      return;
    }

    // 1. 정책 로드(없으면 DEFAULT_POLICY로 upsert 후 사용 — 최초 실행 자동 초기화).
    const policy = await loadOrInitPolicy(db);

    // 1-b. 한도 일시정지 중이면 여기서 끝(§8.3) — job_runs도 남기지 않는다(빈 이력 방지).
    //      **shouldRunNow는 pausedReason을 보지 않는다**(run-policy.ts) — 이 블록을 지우면 --once가
    //      일시정지 중에도 돈다. 데몬 쪽 같은 규칙은 pump의 paused(planNextWork 입력)에 있다.
    //      runNowRequested도 **소비하지 않는다**: 재개가 먼저다(자동 재개 없음 — D10). 소비해 버리면
    //      사람이 [재개]를 누른 뒤 "지금 실행"을 다시 눌러야 한다. 요청은 그대로 살려 둔다.
    if (policy.pausedReason) {
      log(`일시정지 중(${policy.pausedReason}) — 실행 안 함`
        + `${policy.resetAt ? ` · 재설정 예정 ${policy.resetAt.toISOString()}` : " · 재설정 미상"}`
        + ` · /status 정책 카드의 [재개]를 눌러야 이어간다(고장이 아니다)`);
      return;
    }

    // 2. 판정 — false면 job_runs 기록 없이 조용히 종료(빈 이력 방지·구독 소모 0).
    const decision = shouldRunNow(policy, new Date());
    if (!decision.run) { log(`실행 안 함 — ${decision.reason ?? "미상"}`); return; }

    // 3. runNowRequested 1회 소비 — 실행 실패해도 재소비 방지(먼저 내려둔다).
    if (policy.runNowRequested) {
      await consumeRunNow(db);
      log(`runNowRequested 소비(false로 갱신) — 창 무시하고 지금 실행`);
    }

    // 4. 예산·model·effort는 정책값이 기본, CLI 인자가 있으면 인자 우선(수동 디버깅 존중).
    //    예산이 셋(논문·개념·검증)이고 인자 해석 규칙이 mode에 따라 갈리므로 판단은 resolveRunBudget에.
    //    (종전 5번 "동시 실행 가드"는 삭제됐다 — 잠금이 위에서 사실로 답한다. 그래서 "예산이 가드보다
    //    먼저"라는 종전 순서 논거도 함께 사라졌고, 남은 것은 순수 인자 해석뿐이다.)
    const modelArg = arg("model");
    const model = modelArg ?? policy.model; // null이면 CLI 기본(Opus)
    const effortArg = arg("effort");
    const effort = effortArg ?? policy.effort; // null이면 --effort를 아예 넘기지 않음(CLI 기본)
    // 공급자·폴백도 같은 규칙(정책 기본·CLI 인자 우선). 플래그 파싱·검증은 readProviderFlags 한 곳에
    // 있다 — 여기서 문자열을 다시 읽으면 오타가 조용히 무시되거나 잘못된 값이 실행 직전에야 터진다.
    const pf = readProviderFlags(process.argv);
    const provider = pf.provider ?? policy.provider;
    const fallback = pf.noFallback ? false : policy.fallback; // --no-fallback은 끄기만 한다(켜기는 정책에서)
    const codexModel = policy.codexModel; // codex 모델은 CLI 인자를 안 둔다 — --model은 claude 전용
    const mode: StageMode = parseStageMode(arg("stage")); // 잘못된 값이면 throw — 아무 stage도 돌지 않는다
    // 예산 인자는 값 검증까지 여기서 끝난다 — 잘못된 값이면 throw(조용히 0건으로 끝나지 않는다).
    const { paperLimit, enrichLimit, verifyLimit, paperId, enrichZeroReason, verifyZeroReason } =
      resolveRunBudget({ mode, argv: process.argv, policy });

    // 5. (삭제) 동시 실행 가드 — advisory lock이 위에서 이미 사실로 답했다.

    // 6. 대상 산정 — 0건이면 job_runs 기록 없이 종료(백로그 소진 후 빈 이력 방지).
    //    큐 배분·예산·겹침 제외는 selectTargetsForMode가 판단한다(여기선 --paper 지정만 우회).
    //    --paper는 지정한 1편에 mode 그대로 적용: suggest면 B 큐 자리, 그 외는 A 큐 자리(all = A→B).
    //    --paper는 논문 지정이라 **D 대상은 비어야 한다**(--stage enrich와 함께 오면 위에서 이미 throw).
    const forced: NoteTarget[] = paperId ? [{ id: paperId, title: "(지정)" }] : [];
    const { aTargets, bTargets, dTargets } = paperId
      ? { aTargets: mode === "suggest" ? [] : forced, bTargets: mode === "suggest" ? forced : [], dTargets: [] as EnrichTarget[] }
      : await selectTargetsForMode(db, mode, paperLimit, enrichLimit);

    // 큐마다 도는 stage가 다르다: A 큐는 mode note면 note만·그 외 note→suggest, B 큐는 언제나 suggest만.
    const noteStages = mode === "note" ? ("note" as const) : ("note_suggest" as const);
    const jobs: DrainJob[] = [
      ...aTargets.map((t) => ({ t, stages: noteStages })),
      ...bTargets.map((t) => ({ t, stages: "suggest" as const })),
    ];
    // V 큐 대상 유무도 recordRun 판정에 든다("대상 0편이면 기록 없이 종료"). 수는 선별로 세되
    // (countVerifyTargets — 순수 읽기·결정론이라 본 실행의 재선별과 안 어긋난다), 실제 선별·처리는
    // recordRun 안의 runVerify가 다시 한다 — 그 시점 선별이어야 이 회차 B가 갓 적립한 카드도 본다.
    const vCount = await countVerifyTargets(db, verifyLimit);
    if (jobs.length === 0 && dTargets.length === 0 && vCount === 0) {
      // 안내는 resolveRunBudget의 판정에서 유도한다 — 0을 강제하는 규칙이 거기 있으므로 여기서
      // 조건을 다시 적으면 한쪽이 바뀔 때 안내가 조용히 거짓말한다.
      const hint = (enrichZeroReason === "off"
        ? " · 개념 보강 예산이 0(끔) — /status 정책의 '회당 개념 수'를 올리거나 --enrich-limit으로 지정"
        : "")
        + (verifyZeroReason === "off"
          ? " · 검증(V) 예산이 0(끔) — /status 정책의 '회당 검증(V)'을 올리거나 --verify-limit으로 지정"
          : "");
      log(`대상 0건 — 종료(이력 기록 없음)${hint}`);
      return;
    }

    // 7. 그 외는 기존대로 recordRun 래핑.
    try {
      await recordRun(db, "notes", async () => {
        // V 큐 대상 수는 여기 안 싣는다 — 선별이 runVerify 실행 시점(아래)이라 이 줄에 적으면 A→B가
        // 갓 적립한 카드만큼 어긋날 수 있다. runVerify의 "V 큐 선별" 로그가 그 시점 수를 말한다.
        // 회차 첫 줄은 "누가 이 회차를 돌리나" — 폴백이 켜졌는지까지 한눈에(좌초 창이 ×2가 된 이유이기도).
        log(`공급자 ${provider}${fallback ? `(폴백 ${otherProvider(provider)})` : ""}`
          + ` · ${providerLabel(provider, { model, codexModel })} · effort ${effort ?? CLI_DEFAULT}`);
        log(`대상 논문 ${jobs.length}편·개념 ${dTargets.length}종 (stage ${mode} — A 큐 ${aTargets.length}편·`
          + `B 큐 ${bTargets.length}편·D 큐 ${dTargets.length}종, 논문 예산 ${paperLimit}·개념 예산 ${enrichLimit}`
          + `·검증 예산 ${verifyLimit}${model ? `, model ${model}` : ""}${effort ? `, effort ${effort}` : ""})`);
        const opts: RunOpts = { provider, fallback, model, codexModel, effort };
        // doneA/doneB를 나눠 센다 — 합계만 남기면 "B 백로그가 줄고 있나"를 이력으로 못 답한다.
        // 논문 루프 몫은 drainNotesRound가 채워 돌려준다(I-6 — 데몬과 **같은 함수**).
        let paperTally: DrainRoundTally = emptyDrainTally();
        let vTally = emptyPassVTally(0);
        let tally = emptyEnrichTally(dTargets.length);
        // `satisfies`가 이 객체와 /status의 summarizeRun을 잇는다 — 키를 하나 바꾸거나 빠뜨리면
        // 여기서 tsc가 터진다(전에는 이름을 바꿔도 전 스위트가 초록이었다).
        const summary = (t: DrainRoundTally = paperTally): NoteRunSummary => ({
          targets: jobs.length, done: t.doneA + t.doneB, failed: t.failed, pass: mode,
          targetsA: aTargets.length, targetsB: bTargets.length, doneA: t.doneA, doneB: t.doneB,
          deposited: t.deposited, autoApplied: t.autoApplied,
          // model은 공급자 라벨이다 — 공급자가 둘인 뒤로 "sonnet"만으론 어느 CLI였는지 못 읽는다.
          skippedRejected: t.skippedRejected, skippedUnknown: t.skippedUnknown,
          model: providerLabel(provider, { model, codexModel }),
          effort: effort ?? CLI_DEFAULT,
          // enrich는 단위가 개념·분야라 targets/done(논문)에 합치지 않는다 — 합치면 이력에서
          // "회당 몇 편 돌았나"가 개념 수에 오염된다(비용도 다르다: 논문 2회 vs 개념 1회).
          ...tally,
          // V 큐도 같은 규율 — 단위가 "제안 slug 1종"이라 어느 칸에도 안 합친다(검증 라인 설계 §3).
          ...vTally,
          // 공급자 호출 수·폴백 수(§6) — 단위가 "LLM 호출 1회"라 역시 안 합친다. 폴백이 0이 아닌
          // 회차는 주 공급자 가용성을 의심하라는 신호다(로그 '폴백:' 줄에 사유가 함께 남는다).
          ...llmCounters,
        });
        /** 한도를 만났다 — 정책을 일시정지하고 이 회차를 blocked로 닫는다(§8.3).
         *  **남은 대상은 시도하지 않는다**: 다음 것도 같은 한도에 걸리고, 그만큼 이력이 거짓 실패로
         *  채워진다(도입 전 실제 동작 — 08-06 자정 회차 실패 18건). 반환값을 호출부가 throw한다.
         *  T9에서 본체가 blockOnLimit(파일 위)으로 올라갔다 — 데몬의 두 drain이 같은 계약을 쓰기
         *  때문이다. 여기 남은 것은 "이 회차의 집계"를 닫아 넘기는 한 줄뿐이다. */
        const blockOn = (limit: LimitError): Promise<BlockedSignal> => blockLimit(db, limit, summary());
        // 논문 루프(스테이지 배분·한도·실패 격리)는 데몬과 **같은 함수**다(I-6). `--once`만의 차이는
        // 셋: 정책을 다시 읽지 않고(CLI 인자가 섞인 고정 스냅샷이다), 게이트가 없고(shouldRunNow가
        // 이미 봤다 — run_now는 enabled=false도 이긴다), 억제는 프로세스와 함께 사라진다.
        paperTally = await drainNotesRound(db, jobs, {
          runNote: (p, o) => runNote(db, p, o),
          runSuggest: (p, input, o) => runSuggest(db, p, input, o),
          loadSuggestInput: (paperId) => loadSuggestInput(db, paperId),
          readPolicy: async () => ({ opts, stop: null }),
          cooldown: createFailureCooldown(NOTE_RUNNER_FAIL_COOLDOWN_MS),
          log,
          now: () => new Date(),
          summary,
        });
        // V 큐 — 신규 벤치마크 제안 자동 검증(검증 라인 설계 §3). 큐 순서는 A→B → **V** → D:
        // A→B **뒤**라 이 회차 B가 갓 적립한 신규 제안 카드까지 그 자리에서 선별되고(선별은 runVerify
        // 안·실행 시점), D **앞**이지만 dTargets 스냅샷은 위(6)에서 이미 잡혔으므로 **V가 만든
        // 벤치마크는 이 회차 D 스냅샷 밖이다** — 다음 회차 게이트(enrich-targets)가 잡는다(같은 회차
        // 재스냅샷 금지 — 검증 라인 설계 §3 수렴 계약. 이 순서를 D 뒤로 옮겨도 이 계약은 깨지지 않지만,
        // V 앞으로 dTargets 선별을 옮기면 조용히 깨진다).
        // 선별·auto 버킷 선처리·순차 처리·실패 격리(종 단위 + 선별 실패 — **runVerify는 던지지 않는
        // 계약**이라, V의 일시 DB 오류가 recordRun의 catch로 흘러 이미 끝난 A·B 집계를 {error}로
        // 지우는 일이 없다)는 전부 runVerify(src/verify/run-verify.ts)에 산다(run-enrich 동형 — 러너는
        // callProvider를 닫아 넘길 뿐이고, allowedTools(WebSearch)는 검증기 선언이 callLlm 둘째 인자로
        // 흐른다). httpCheck는 미주입 = 그쪽의 defaultHttpCheck 실전 조립.
        if (verifyLimit > 0) {
          vTally = await runVerify(db, verifyLimit, {
            callLlm: (prompt, allowedTools) => callProvider(prompt, opts, allowedTools),
            log,
          });
          log(passVDoneLine(vTally));
        }

        // enrich(절 보강) — 개념·분야 단위라 논문 루프 뒤에 따로 돈다(note→suggest→verify→enrich: 노트가 있어야 분류가 되고
        // 분류가 붙어야 보강할 개념이 정해진다 — 데이터 흐름과 같은 방향, 설계 §8).
        // 집계 6칸을 **합치지 않는 것**이 여기의 규율이다. 특히 unparsed(형식 고장 신호)와
        // identical(설계 §9 경보 — "매번 뭐라도 쓴다")은 뜻이 정반대라 한 숫자로 뭉개면 인입이
        // 그 칸들을 가른 작업이 무효가 된다(ingest-enrich.ts IngestEnrichResult 도크).
        // 실패도 논문과 따로 센다 — 한 칸에 합치면 "enrich가 통째로 죽고 있다"가 논문 실패에 묻힌다
        // (doneA/doneB를 나눈 것과 같은 판단: 단위가 다른 숫자는 이력에서도 갈라 놔야 읽힌다).
        for (const target of dTargets) {
          try {
            const r = await runEnrich(db, target, {
              // allowedTools는 runEnrich가 kind로 판단해 넘긴다(benchmark만 WebSearch) — 여기는 통과뿐.
              callLlm: (prompt, allowedTools) => callProvider(prompt, opts, allowedTools),
              log,
            });
            tally = addEnrichResult(tally, r); // 여섯 칸 누적·정합 검사가 여기 산다(run-enrich.ts)
            log(enrichDoneLine(target, r));
          } catch (e) {
            const limit = asLimitError(e);
            if (limit) throw await blockOn(limit); // blocked ≠ failed — 이 회차를 여기서 끝낸다
            tally = addEnrichFailure(tally); // 개념 단위 격리 — 다음 개념으로
            log(`실패 ${target.kind}/${target.slug}: ${formatRunError(e)}`);
          }
        }
        if (tally.dSectionSumMismatch > 0)
          log(`⚠ 절 집계 불일치 ${tally.dSectionSumMismatch}종 — 인입이 절을 흘렸다(요약에도 남는다)`);

        return summary();
      });
    } catch (e) {
      // 한도는 크래시가 아니다 — 회차는 이미 blocked로 닫혔고, 사람이 [재개]를 누를 때까지 조용히 끝낸다.
      if (e instanceof BlockedSignal) { log(e.message); return; }
      throw e;
    }
  } finally {
    if (lock) {
      try { await lock`select pg_advisory_unlock(${NOTE_RUNNER_LOCK_KEY})`; } catch { /* 무시 */ }
      lock.release();
    }
    await ctl.end({ timeout: 5 });
    await workSql.end({ timeout: 5 });
  }
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL 없음 — --env-file=.env.local 확인");
  if (process.argv.includes("--once")) await runOnce(url);
  else await runDaemon(url);
}

main().catch((e) => { console.error(e); process.exit(1); });

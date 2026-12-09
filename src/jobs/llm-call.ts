/**
 * 공급자 호출 한 벌(실행 구조 리뉴얼 §3·§4 · Task 5) — 데몬 스크립트에 살던 callProvider의 이사판.
 * 이름은 createLlmCaller(deps).forPolicy(...)다(판정 R6 — callProvider 이름 폐기).
 *
 * 왜 옮기나: 스크립트 안의 호출은 테스트가 못 닿는다. 그 사이에 결함 둘이 숨어 있었다(§1 실측) —
 * ① 폴백이 답해도 노트·요약의 model이 **주 공급자 라벨**로 기록됐다(누가 썼는지 거짓말).
 * ② effort 칸이 공용이라 claude 어휘("max")가 codex `model_reasoning_effort`로 그대로 갔다.
 * 그래서 호출 결과를 문자열이 아니라 LlmReply {text, provider, model, effort, fellBack, usage, answeredId}로 돌려주고(usage · answeredId = 답한 명령이 낸 토큰 · 웹 검색 수 · 실제로 답한 모델 id — 호출 종류 설계 §8),
 * 칸은 공급자별(ProviderSlot)로 조립한다: 주 칸 = 정책의 주 칸, 폴백 칸 = 정책이 푼 보조 공급자 칸.
 *
 * 폴백 칸의 원천은 유효 정책의 fallbackProvider·fallbackModel·fallbackEffort다 — 정책 해석이 이미 풀어 싣는다: 잡 정책(policy.ts
 * resolveJobPolicy)은 "폴백이면 전역 폴백 공급자(주와 같으면 전역 주), 그 공급자의 전역 모델·effort"를(T2 수정 라운드 · 0084), 종류 정책(resolveCallPolicy — toLlmCallPolicy가
 * 이 형상으로 옮긴다)은 종류가 가진 폴백 묶음(종류 칸 → 집 잡 칸 → 추천표 → 전역 칸)을 싣는다.
 * 여기서 정책을 다시 읽어 같은 규칙을 한 번 더 두면 두 벌이 된다 — 라우팅(scheduler.routeProvider)도
 * 같은 fallbackProvider를 원천으로 읽는다.
 *
 * 형상의 정본은 여기가 아니다: LlmReply·PolicyCall은 Task 4 (T4a) runners/types.ts 한 벌이고(판정 R28),
 * provenance 라벨(replyLabel·replyEffort)·호출 집계(trackLlm)도 runners/common.ts 한 벌이다 — 이 파일은
 * 그 형상을 **구현**만 한다. 두 벌이면 readonly 칸 하나로 타입이 갈라지고 집계가 두 번 더해진다.
 * 정책 하나를 닫는 것(forPolicy)까지가 이 파일의 일이고, 호출 종류(무엇을 묻나)로 정책을 고르는 것은 kind-caller.ts다(잡은 종류마다 이 forPolicy로 잇는다).
 *
 * 순수 조립 + 실행 주입: 명령 1회 실행(execFileSync·임시 파일·한도 판정 입구)은 데몬이 exec로 넘긴다.
 * 폴백 규칙은 llm-fallback.ts, 인자 조립은 llm-provider.ts/claude-args.ts 그대로다(바이트 동일 계약 유지).
 * 허용 어휘 표(CLAUDE_MODELS·CLAUDE_EFFORTS·CODEX_MODELS·CODEX_EFFORTS)는 Task 2가 둔 한 벌(jobs/llm-vocab.ts,
 * llm-provider.ts가 재수출).
 */
import { CODEX_DEFAULT_MODEL, type LlmProvider } from "@/db/schema";
import { codexEventReason, reasonLine, type ExecResult } from "@/jobs/call-usage";
import {
  buildProviderCommand, CLAUDE_MODELS, CLAUDE_EFFORTS, CODEX_MODELS, CODEX_EFFORTS, AGY_MODELS, AGY_EFFORTS,
  type ProviderCommand,
} from "@/notes/llm-provider";
import { AGY_DEFAULT_EFFORT, AGY_DEFAULT_MODEL } from "@/jobs/llm-vocab";
import { runWithFallback } from "@/notes/llm-fallback";
import { asLimitError, type LimitError } from "@/notes/llm-limit";
import { formatRunError } from "@/ops/job-runs";
import { limitReason } from "@/jobs/runners/common";
import type { EffectiveCallPolicy, EffectiveJobPolicy } from "@/jobs/policy";
import type { LlmReply, PolicyCall } from "@/jobs/runners/types";

/** 한 공급자에게 넘길 칸. 값은 이미 그 공급자의 어휘 안에 있다(slotFor가 보증). */
export type ProviderSlot = { provider: LlmProvider; model: string | null; effort: string | null };
export type LlmCallSpec = { primary: ProviderSlot; secondary: ProviderSlot | null };

/** 호출 조립이 읽는 유효 정책의 칸 — 주 칸 넷 + 폴백 칸 셋 + (있으면) 다시 물을 칸(escalation — 종류의 정책은 늘 싣고(toLlmCallPolicy), 잡 밖 호출(웹 질문)은 없다). */
export type LlmCallPolicy = Pick<
  EffectiveJobPolicy,
  "provider" | "fallback" | "model" | "effort" | "fallbackProvider" | "fallbackModel" | "fallbackEffort"
> & { escalation?: EffectiveCallPolicy["escalation"] };

/** 호출 종류의 유효 정책(policy.ts resolveCallPolicy) → 호출 조립이 읽는 칸. 종류가 푼 주 칸 · 폴백 칸 · 다시 물을 칸을 그대로 옮긴다 —
 *  폴백 칸이 없으면(전역 폴백 꺼짐 · 폴백 공급자 정지로 닫음) fallback false · 폴백 칸 셋 null이라 호출 조립의 보조도 없다. */
export function toLlmCallPolicy(p: EffectiveCallPolicy): LlmCallPolicy {
  return {
    provider: p.primary.provider, fallback: p.fallback != null, model: p.primary.model, effort: p.primary.effort,
    fallbackProvider: p.fallback?.provider ?? null, fallbackModel: p.fallback?.model ?? null, fallbackEffort: p.fallback?.effort ?? null,
    escalation: p.escalation,
  };
}

/** 어휘 밖 값을 떨굴 때 알림 받는 자리(선택) — 값이 조용히 사라지지 않게 호출기가 로그 1회를 남긴다. */
export type SlotDropHandler = (provider: LlmProvider, field: "model" | "effort", value: string) => void;

function inVocab(
  v: string | null, vocab: readonly string[], onDrop: ((value: string) => void) | undefined,
): string | null {
  if (v == null) return null;
  if (vocab.includes(v)) return v;
  onDrop?.(v);
  return null;
}

/** 공급자별 칸 조립. 어휘 밖 값은 **떨군다**(null = 플래그 미전달) — 정책 검증(Task 2 validate*)이 1차
 *  관문이고(허용 밖 값은 저장 거부 — R7) 여기는 2차 방어다: 저장 경로 밖에서 들어온 값 하나가 그 공급자의
 *  **모든** 호출을 CLI 인자 오류로 죽이는 것보다 CLI 기본으로 답하고 기록(reply.effort=null)이 그 사실을
 *  말하는 편이 낫다. codex 모델 null → CODEX_DEFAULT_MODEL: buildProviderCommand가 어차피 그 값을 -m으로
 *  넘긴다 — 기록도 "실제로 넘긴 값"이어야 한다. */
export function slotFor(
  provider: LlmProvider, model: string | null, effort: string | null, onDrop?: SlotDropHandler,
): ProviderSlot {
  const dropModel = onDrop && ((v: string) => onDrop(provider, "model", v));
  const dropEffort = onDrop && ((v: string) => onDrop(provider, "effort", v));
  if (provider === "claude") {
    return { provider, model: inVocab(model, CLAUDE_MODELS, dropModel), effort: inVocab(effort, CLAUDE_EFFORTS, dropEffort) };
  }
  if (provider === "agy") {
    // agy는 모델과 effort를 한 낱말(`gemini-4-neon-medium`)로 넘겨 둘 다 늘 찬다 — 비거나 어휘 밖이면 CLI 기본으로 본 값(호출 종류 설계 §13.2).
    return {
      provider,
      model: inVocab(model, AGY_MODELS, dropModel) ?? AGY_DEFAULT_MODEL,
      effort: inVocab(effort, AGY_EFFORTS, dropEffort) ?? AGY_DEFAULT_EFFORT,
    };
  }
  return {
    provider,
    model: inVocab(model, CODEX_MODELS, dropModel) ?? CODEX_DEFAULT_MODEL,
    effort: inVocab(effort, CODEX_EFFORTS, dropEffort),
  };
}

/** 유효 정책(잡의 것 또는 종류의 toLlmCallPolicy) → 주/폴백 칸. 잡 덮어쓰기(model·effort)는 주 칸에만 먹는다 — 덮어쓰기는 "이 잡의
 *  공급자"에 대한 선택이지 보조 공급자에 대한 선택이 아니다(§4 J3). 폴백 칸은 정책이 푼 보조 공급자 칸이다(잡 정책은 그 공급자의
 *  전역 칸). fallback이 꺼져 있으면 폴백 칸이 남아 있어도 보조 없음 — 라우팅된 정책(Task 7 routedPolicy)은
 *  폴백 칸을 그대로 펼친 채 fallback만 끈다. */
export function llmCallSpec(p: LlmCallPolicy, onDrop?: SlotDropHandler): LlmCallSpec {
  const primary = slotFor(p.provider, p.model, p.effort, onDrop);
  if (!p.fallback || p.fallbackProvider == null) return { primary, secondary: null };
  return { primary, secondary: slotFor(p.fallbackProvider, p.fallbackModel, p.fallbackEffort, onDrop) };
}

/** 실행 환경(데몬이 채운다). outputFile은 명령마다 새 경로(codex -o 임시 파일). */
export type LlmRunEnv = {
  cwd: string; isWin: boolean; codexExecutable: string | null; env: NodeJS.ProcessEnv; outputFile: () => string;
  /** 설치된 codex가 아는 기능 이름(없음·null = 모름 → 끌 기능을 전부 넘긴다 — llm-provider CODEX_DISABLED_FEATURES). */
  codexFeatures?: ReadonlySet<string> | null;
  /** claude 잡 호출 설정 파일(훅 끔). 없음·null = --settings 없이. */
  claudeSettingsFile?: string | null;
  /** agy 실행 파일(llm-provider resolveAgyExecutable). 없음·null = 설치되지 않음 → agy 칸은 조립하지 못해 폴백만 부른다(호출 종류 설계 §13.3). */
  agyExecutable?: string | null;
};

/** 칸 하나 → 명령. buildProviderCommand의 model(claude 전용)·codexModel(codex 전용) 두 칸에 공급자별로
 *  나눠 넣는다 — 한 칸 값이 다른 CLI로 새지 않는다. */
export function buildSlotCommand(
  slot: ProviderSlot, prompt: string, allowedTools: readonly string[] | undefined, run: LlmRunEnv,
): ProviderCommand {
  return buildProviderCommand(slot.provider, prompt, {
    model: slot.provider === "claude" ? slot.model : null,
    codexModel: slot.provider === "codex" ? slot.model : null,
    agyModel: slot.provider === "agy" ? slot.model : null,
    effort: slot.effort, allowedTools, cwd: run.cwd, outputFile: run.outputFile(),
    isWin: run.isWin, codexExecutable: run.codexExecutable, env: run.env,
    codexFeatures: run.codexFeatures ?? null, claudeSettingsFile: run.claudeSettingsFile ?? null,
    agyExecutable: run.agyExecutable ?? null,
  });
}

export type LlmCallDeps = {
  /**
   * 명령 1회 실행 — **답 본문 + 그 호출의 사용량**(ExecResult — call-usage.ts: text · usage · answeredId)을 돌려주고, 실패는 throw한다(호출 종류 설계 §8). 이 모듈은 조립·폴백·기록만 하고
   * 아래 책임은 전부 exec 쪽이다(실전 = llm-exec.ts `execCommand` — 계약을 바꾸면 거기도 같이):
   *  - **실행:** `execFileSync(cmd.file, cmd.args)`, cwd = `cmd.cwd`(저장소 밖 빈 작업 폴더 — 2026-12-04), stdin = `cmd.prompt`,
   *    env = `process.env` + `cmd.env`(codex CODEX_HOME),
   *    timeout = `CLAUDE_CALL_TIMEOUT_MS`(데몬 종료 대기 상한과 한 원천), maxBuffer 32MB.
   *  - **stdio는 전부 pipe:** codex exec는 프롬프트 전문을 stderr에 되뿌린다 — 상속하면 로그가 덮인다.
   *    pipe여도 실패 예외의 `.stderr`는 채워진다(여기 폴백 로그의 사유 원천).
   *  - **Windows 인용:** win32는 `shell: true`(claude.cmd)라 file·args를 공백으로 잇는다 — 공백 든 토큰
   *    (codex 실행 파일 경로)을 `"…"`로 감싼다(quoteForShell).
   *  - **응답 읽기:** `cmd.output.via === "stdout"`(claude)이면 stdout의 봉투에서 본문을, `"file-with-events"`(codex)이면 **답을 늘 `cmd.output.path`(-o 파일)에서** 읽고
   *    (비었으면 stdout 사건 줄의 마지막 agent_message) stdout은 `--json` 사건 줄이다. 그 파일은 성공·실패 모두 **finally로 지운다**.
   *  - **사용량:** claude는 같은 봉투의 modelUsage 전체에서(토큰 · 웹 검색 수의 합 — 맨 위 usage는 주 모델만 싣는다 · 실제로 답한 모델 id는 맨 위 usage와 수가 같은 modelUsage 키), codex는 사건 줄의
   *    turn.completed · web_search 항목에서 읽는다.
   *    CLI가 수를 내지 않았으면 usage null — 0을 지어내지 않는다. 던진 호출은 사용량을 돌려주지 않는다.
   *  - **claude 봉투 언랩:** `--output-format json` 봉투를 풀어 본문을 돌려준다(`readProviderOutput`) —
   *    봉투의 is_error·api_error_status도 여기서 본다.
   *  - **한도 판정:** 성공 경로는 봉투에서, 예외 경로는 stdout+stderr에서(`limitFromExecError` — codex는 stderr와 오류 사건의 글뿐이고 답 글은 안 본다) 가려
   *    한도면 `LimitError(provider = cmd.provider, resetAt)`를 던진다. 그 밖은 **원 예외 그대로**(stderr 보존).
   */
  exec: (cmd: ProviderCommand) => ExecResult;
  run: LlmRunEnv;
  log: (msg: string) => void;
  /** 관찰한 한도 전부(판정 R25 — 시그니처 정본). **폴백이 답해 호출이 성공해도** 주 공급자의 한도는
   *  여기로 온다 — 안 그러면 다음 호출도 막힌 주 공급자를 먼저 두드린다. 호출이 던지는 LimitError
   *  (러너의 blocked 판정)와는 별개 통로. 받는 쪽은 e.provider·e.resetAt(null = 재설정 미상)을 읽는다. */
  onLimit: (e: LimitError) => void;
  /** 명령 1회의 결과 관찰(10-05 — 한도가 아닌 공급자 고장의 회로 차단 재료, loop.ts advanceProviderStreaks). ok = 본문이 있는 응답,
   *  !ok = **한도가 아닌** 실패(인증 만료·CLI 고장·5xx·타임아웃). 한도는 onLimit으로만 가고 여기 오지 않는다. 빈 응답은 어느 쪽도
   *  아니다(답했는지 고장인지 모른다 — 적지 않는다). 폴백이 답한 호출이면 주 공급자의 실패와 보조의 성공이 따로 온다. */
  onResult?: (provider: LlmProvider, ok: boolean) => void;
};

/** 폴백 로그에 실을 주 공급자 실패 사유 — **뒤** 300자, 한 줄(구 러너 규칙 그대로: codex는 결정적 `Error:` 줄 앞에 배너를 찍고, execFileSync message는 긴 명령줄로 300자를 채운다).
 *  우선순위: ① codex 오류 사건의 글 — codex는 `--json`이라(호출 종류 설계 §8) 실패 사유가 stdout의 `error` · `turn.failed` 사건으로 온다(parseCodexEvents). stderr의 배너나 stdout의 JSON 꼬리가
 *  사유 자리에 서면 안 된다 ② stderr ③ 실행 실패 사유(formatRunError — stdout 꼬리 포함). */
function primaryFailureReason(e: unknown): string {
  const o = e as { stdout?: unknown; stderr?: unknown } | null;
  const events = o?.stdout == null ? "" : codexEventReason(String(o.stdout));
  const detail = events !== "" ? events : o?.stderr == null ? "" : reasonLine(String(o.stderr));
  return detail !== "" ? detail.slice(-300) : formatRunError(e);
}

export type LlmCaller = {
  call(spec: LlmCallSpec, prompt: string, allowedTools?: readonly string[]): LlmReply;
  /** 유효 정책 하나(정지 라우팅까지 마친 것 — 종류의 것은 toLlmCallPolicy(routedCallPolicy(…)), 웹 질문은 전역 정책)를 닫은 호출 — 종류를 모른다.
   *  잡의 JobCtx.callLlm은 이것을 종류마다 잇는 kind-caller.ts createKindCallLlm이 만든다. */
  forPolicy(p: LlmCallPolicy): PolicyCall;
};

/** 프로세스당 1개. 상태는 경고 빗장뿐이다 — "보조 조립 불가 1회"(원인이 환경 사실이라 호출마다 같은 줄), "주 조립 불가는 (공급자·사유)마다 1회",
 *  "어휘 밖 값 떨굼은 (공급자·칸·값)마다 1회"(정책이 바뀌기 전까지 단위마다 같은 줄). */
export function createLlmCaller(deps: LlmCallDeps): LlmCaller {
  let secondaryBuildWarned = false;
  const primaryBuildWarned = new Set<string>();
  const dropWarned = new Set<string>();
  const onDrop: SlotDropHandler = (provider, field, value) => {
    const key = `${provider}|${field}|${value}`;
    if (dropWarned.has(key)) return;
    dropWarned.add(key);
    deps.log(`어휘 밖 ${field} 떨굼(${provider}: "${value}") — CLI 기본으로 호출(1회만 알림)`);
  };

  // 관찰 통로의 고장이 호출 판정을 바꾸면 안 된다(onLimit과 같은 규율) — 삼키고 로그만.
  const observeResult = (provider: LlmProvider, ok: boolean): void => {
    try { deps.onResult?.(provider, ok); }
    catch (e) { deps.log(`onResult 실패(${provider}): ${formatRunError(e)} — 호출 판정은 그대로`); }
  };

  function call(spec: LlmCallSpec, prompt: string, allowedTools?: readonly string[]): LlmReply {
    let primary: ProviderCommand;
    try { primary = buildSlotCommand(spec.primary, prompt, allowedTools, deps.run); }
    catch (e) {
      // 주 공급자를 조립하지 못했다(agy가 없는 설치본 · 인자 상한을 넘는 프롬프트 — 호출 종류 설계 §13.3 · §13.5). 폴백이 있으면 그 공급자만 부른다 —
      // 주가 답하지 못한 것과 같아 fellBack이다. 폴백이 없으면 부를 공급자가 없으니 그대로 던진다(지금 규칙).
      if (spec.secondary == null) throw e;
      const reason = formatRunError(e);
      const key = `${spec.primary.provider}|${reason.replace(/\d+/g, "N")}`;
      if (!primaryBuildWarned.has(key)) {
        primaryBuildWarned.add(key);
        deps.log(`주 공급자 조립 불가(${spec.primary.provider}): ${reason} — ${spec.secondary.provider}만 부른다(사유마다 1회만 알림)`);
      }
      const only = call({ primary: spec.secondary, secondary: null }, prompt, allowedTools);
      return { ...only, fellBack: true };
    }
    let secondary: ProviderCommand | null = null;
    if (spec.secondary) {
      // 보조 조립 실패(codex CLI 미설치 등)는 이 호출을 죽일 사유가 아니다 — 주 공급자만으로 간다.
      try { secondary = buildSlotCommand(spec.secondary, prompt, allowedTools, deps.run); }
      catch (e) {
        if (!secondaryBuildWarned) {
          secondaryBuildWarned = true;
          deps.log(`폴백 공급자 조립 불가(${spec.secondary.provider}): ${formatRunError(e)} — 주 공급자만(1회만 알림)`);
        }
      }
    }
    // 폴백 로그에 "주가 왜 죽었나"를 싣기 위한 관찰. 판정은 runWithFallback·llm-limit에 두고 여기는 적기만 한다.
    let primaryFailure: string | null = null;
    const exec = (cmd: ProviderCommand): ExecResult => {
      try {
        const out = deps.exec(cmd);
        if (cmd === primary && out.text.trim() === "") primaryFailure = "빈 응답";
        if (out.text.trim() !== "") observeResult(cmd.provider, true);
        return out;
      } catch (e) {
        const limit = asLimitError(e);
        // 사유를 **먼저** 적는다 — 아래 onLimit이 무엇을 하든 폴백 로그의 사유는 남아야 한다.
        if (cmd === primary) primaryFailure = limit ? limitReason(limit) : primaryFailureReason(e);
        if (limit) {
          // 관찰 통로의 고장(정지 기록 실패 등)이 호출 판정을 바꾸면 안 된다 — 삼키고 로그만.
          try { deps.onLimit(limit); }
          catch (le) { deps.log(`onLimit 실패(${limit.provider}): ${formatRunError(le)} — 호출 판정은 그대로`); }
        } else {
          observeResult(cmd.provider, false);
        }
        throw e;
      }
    };
    const r = runWithFallback(primary, secondary, exec);
    // 어느 칸이 답했는지는 명령 동일성으로 안다(라벨 문자열을 파싱하지 않는다).
    const slot = r.used === primary || spec.secondary == null ? spec.primary : spec.secondary;
    if (r.fellBack) {
      // "성공"이 아니라 "응답" — 보조의 빈 문자열도 그대로 반환하는 계약(llm-fallback §5).
      deps.log(`폴백: ${primary.label} 실패(${primaryFailure ?? "사유 미상"}) → ${r.used.label} 응답`);
    }
    // 사용량 · 답한 모델 id는 답한 명령의 것이 그대로 온다(r — runWithFallback이 답한 쪽의 ExecResult를 펼친다). 여기서 만들지도 합치지도 않는다 — 종류별로 더하는 것은 추적기(runners/common.ts trackLlm).
    return { text: r.text, provider: slot.provider, model: slot.model, effort: slot.effort, fellBack: r.fellBack, usage: r.usage, answeredId: r.answeredId };
  }

  return {
    call,
    forPolicy(p) {
      const spec = llmCallSpec(p, onDrop);
      // 어려우면 큰 모델로 다시(2026-11-26) — strong 호출은 다시 물을 칸(정책 escalation = 주 공급자의 전역 칸)으로. 폴백 칸은 그대로.
      // 칸이 없으면 strong도 정책의 주 칸 그대로(종류의 정책이거나 웹 질문의 전역 정책) — 러너는 canEscalate(trackLlm)로 미리 거른다.
      const strong = p.escalation ? llmCallSpec({ ...p, model: p.escalation.model, effort: p.escalation.effort }, onDrop) : null;
      return async (prompt, opts) => call(opts.strong && strong ? strong : spec, prompt, opts.allowedTools);
    },
  };
}

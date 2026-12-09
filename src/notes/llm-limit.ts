/**
 * 한도 감지 커널(인박스 여정 스펙 §8.1 · D10 · D13①) — DB·프로세스·네트워크를 모르는 순수 모듈.
 *
 * 왜 따로 사는가. "이 실패가 한도인가"는 **러너·공급자 모듈·폴백 규칙 셋이 같이 물어야 하는 질문**
 * 인데, 러너(scripts/)는 테스트가 못 닿고 공급자 모듈은 명령 조립이 일이다. 판정을 여기 한 벌만 두면
 * 세 자리가 같은 답을 쓰고, 어휘표를 고칠 때 한 군데만 고친다.
 *
 * ⚠ **이 함수들은 "이미 실패로 판정된" 회차의 사유만 가른다.** 성공 응답 본문에 "rate limit"이
 * 들어 있다고 한도로 읽으면 멀쩡한 논문 한 편이 백로그 전체를 세운다 — 게이트는 호출자의 몫이다
 * (예외 발생 ∨ exitCode ≠ 0 ∨ claude 봉투의 is_error ∨ api_error_status 존재). readProviderOutput·
 * limitFromExecError가 그 게이트를 이미 걸고 이 함수를 부른다.
 *
 * 원본: RealtimeEventWorld `asr/judge.py:246-286` `_limit_of` — 봉투 상태값 우선, 없으면 본문 키워드,
 * 시각은 `usage limit reached|<epoch>` 꼴에서만. **보수적 판정**이 그쪽의 규율이고 여기도 같다.
 */
import type { LlmProvider } from "@/db/schema";
import { parseCodexEvents } from "@/jobs/call-usage";
import { unwrapClaudeJson } from "./claude-args";

/** 한도 사유로 읽을 본문 어휘(실측 표기 — claude·codex 양쪽). 소문자 비교라 표기 흔들림에 견딘다.
 *  "한도"는 한국어 CLI·프록시 응답 대비(사이드 프로젝트 _LIMIT_WORDS와 같은 이유). */
export const LIMIT_KEYWORDS = [
  "usage limit", "weekly limit", "5-hour", "too many requests", "rate limit", "한도",
] as const;

/** 한도로 죽은 호출. **일반 실패(Error)와 타입으로 갈라 두는 것**이 이 모듈의 핵심이다 —
 *  러너는 `instanceof`로만 blocked/failed를 나누고, 문자열을 다시 읽지 않는다(사유 판정 한 원천). */
export class LimitError extends Error {
  constructor(
    readonly provider: LlmProvider,
    readonly resetAt: Date | null,
    message: string,
  ) {
    super(message);
    this.name = "LimitError";
  }
}

/** `usage limit reached|<epoch>` 꼴에서만 재설정 시각을 읽는다. 9~13자리 숫자만 받고, 10자리 초과는
 *  밀리초로 본다(두 표기가 섞여 나온다 — judge.py의 10_000_000_000 분기와 같은 기준).
 *  못 읽으면 null — "resets 9am (Asia/Seoul)" 같은 사람 말은 **지어내지 않고 미상으로 둔다**(D10). */
export function extractResetEpoch(text: string): Date | null {
  const m = /usage limit reached\|(\d{9,13})/i.exec(text);
  if (!m) return null;
  const v = Number(m[1]);
  if (!Number.isFinite(v) || v <= 0) return null;
  return new Date(v > 10_000_000_000 ? v : v * 1000);
}

/**
 * 쓸 공급자가 이미 정지 중이라 **부르지 않은** 호출(jobs/kind-caller.ts) — 한도를 새로 만난 것이 아니다. LimitError의 하위형이라 러너는 같은 자리(asLimitError)에서 blocked로 받는다(대상 억제 없음).
 * 다만 provider·resetAt은 정지 표에 이미 있는 값의 사본일 뿐이다 — 이것을 새 한도로 적으면 데몬이 정지를 그 시각으로 다시 쓰고(걸음 처음에 읽은 시각이라 그 사이에 누른 [재개]나 더 늦게 걸린 정지가
 * 낡은 값으로 덮인다) 이력에 가짜 `limit:<공급자>` 기록이 남아 화면의 정지 추정(view.ts pauseEstimated)을 어지럽힌다. 그래서 결과를 만드는 자리(runners/common.ts blockedFields)가 이 하위형은
 * 공급자 칸 없이 blocker "paused"로 말하고 데몬은 한도로 읽지 않는다(loop.ts limitOf · dispatchJob). 잡 판정(scheduler blockingProvider)이 먼저 걸러 이 갈래는 판정 뒤 정지가 바뀐 경합뿐이다.
 */
export class ProviderPausedError extends LimitError {
  constructor(provider: LlmProvider, resetAt: Date | null, message: string) {
    super(provider, resetAt, message);
    this.name = "ProviderPausedError";
  }
}

export type ProviderFailure = { kind: "limit"; resetAt: Date | null } | { kind: "other" };

/**
 * 실패 한 건의 사유를 가른다. 429가 가장 확실하고, 없으면 stdout+stderr를 소문자로 합쳐 어휘표를 본다.
 * `exitCode`는 판정에 쓰지 않는다 — **"실패인가"는 호출자가 이미 정했고 여기는 "왜"만 답한다**
 * (기록·디버깅용으로 계약에 남긴다). 429 이외의 상태(401 인증 만료·500 서버 오류)는 한도가 아니다.
 */
export function classifyProviderFailure(input: {
  stdout: string; stderr: string; exitCode: number | null;
  apiErrorStatus?: number | null; isError?: boolean;
}): ProviderFailure {
  const body = `${input.stdout}\n${input.stderr}`;
  const low = body.toLowerCase();
  const hit = input.apiErrorStatus === 429 || LIMIT_KEYWORDS.some((k) => low.includes(k));
  if (!hit) return { kind: "other" };
  return { kind: "limit", resetAt: extractResetEpoch(body) };
}

/** 던져진 값이 한도인가 — 맞으면 그 LimitError를 그대로 돌려준다(러너가 provider·resetAt을 쓴다).
 *  blocked/failed 갈림(§8.3·§8.5)의 유일한 판정이다: 한도면 blocked(공급자 정지 — 데몬 loop.ts), 그 밖은 failed. */
export function asLimitError(e: unknown): LimitError | null {
  return e instanceof LimitError ? e : null;
}

/**
 * `execFileSync` 예외에서 판정 재료만 뽑는다 — Node는 stdout·stderr(Buffer 또는 string)·status를
 * 오류 객체에 얹는다. timeout·ENOENT면 status가 없어 null이지만, **실패라는 사실은 이미 확정**이다
 * (이 함수를 부르는 자리가 catch다). 그래서 exitCode null이 "성공"으로 읽히는 경로는 없다.
 */
export function execErrorParts(e: unknown): { stdout: string; stderr: string; exitCode: number | null } {
  const o = (e ?? {}) as { stdout?: unknown; stderr?: unknown; status?: unknown };
  const s = (v: unknown) => (v == null ? "" : String(v));
  return { stdout: s(o.stdout), stderr: s(o.stderr), exitCode: typeof o.status === "number" ? o.status : null };
}

/**
 * **성공 경로**의 입구(§8.1). 호출이 예외 없이 끝났을 때의 응답을 다음 파서용 텍스트로 바꾼다.
 *
 * claude: 원시 stdout의 봉투를 풀고, 봉투가 스스로 "오류"라고 말할 때만(`is_error` ∨ `api_error_status`) 사유를
 * 가른다 — 이것이 §8.5를 지키는 게이트다. 봉투가 조용하면 본문을 **읽지 않고** 통과시킨다.
 * codex: 봉투가 없으니 그대로 통과(codex의 실패는 종료 코드로 오고 그건 예외 경로다). 넘기는 것은 stdout이 아니라 **답 글**이다 — stdout은 `--json` 사건 줄이라
 * 답은 `-o` 파일에서 읽는다(llm-exec.ts execCommand).
 */
export function readProviderOutput(provider: LlmProvider, raw: string): string {
  if (provider !== "claude") return raw;
  const env = unwrapClaudeJson(raw);
  if (!env.isError && env.apiErrorStatus == null) return env.text;
  const message = (env.text || "claude 봉투가 is_error를 표시했다(본문 없음)").trim().slice(-300);
  const verdict = classifyProviderFailure({
    stdout: env.text, stderr: "", exitCode: null,
    apiErrorStatus: env.apiErrorStatus, isError: env.isError,
  });
  if (verdict.kind === "limit") throw new LimitError("claude", verdict.resetAt, message);
  throw new Error(message);
}

/**
 * **예외 경로**의 입구(§8.1). 예외 = 실패 확정이라 게이트 없이 바로 사유를 가른다.
 * claude면 stdout에 봉투가 실려 오는 일이 있어 먼저 풀어 `api_error_status`를 건진다.
 * 한도가 아니면 null — 호출자가 **원 예외를 그대로** 다시 던진다(사유를 갈아치우면 stack이 사라진다).
 * 메시지는 **뒤** 300자: codex는 결정적 `Error:` 줄 앞에 배너를 먼저 찍는다(primaryFailureReason 실측).
 *
 * ⚠ codex의 stdout은 `--json` 사건 줄이다(호출 종류 설계 §8) — 모델의 답(agent_message)이 그대로 실려 있다. 답에 "rate limit"이 들어 있다고 한도로 읽으면 시간 초과 같은 다른 실패가
 * 한도로 둔갑해 러너가 멀쩡한 백로그를 세운다(위 §8.5와 같은 규율). 그래서 codex는 stderr와 **오류 사건(`error` · `turn.failed`)의 글만** 판정 재료로 삼는다.
 */
export function limitFromExecError(provider: LlmProvider, e: unknown): LimitError | null {
  const parts = execErrorParts(e);
  const env = provider === "claude" ? unwrapClaudeJson(parts.stdout) : null;
  const stdout = provider === "codex" ? parseCodexEvents(parts.stdout).errors.join("\n") : parts.stdout;
  const verdict = classifyProviderFailure({
    stdout, stderr: parts.stderr, exitCode: parts.exitCode,
    apiErrorStatus: env?.apiErrorStatus ?? null, isError: env?.isError ?? false,
  });
  if (verdict.kind !== "limit") return null;
  const raw = env?.text || parts.stderr || stdout || (e instanceof Error ? e.message : String(e));
  return new LimitError(provider, verdict.resetAt, raw.trim().slice(-300));
}

/**
 * agy 한도 판정(호출 종류 설계 §13.4) — `agy usage --json`(토큰을 쓰지 않는다)의 "Gemini Models" 묶음에서 주간 · 5시간 창의 남은 몫을 본다.
 * agy는 한도가 차면 오류 없이 빈 답을 내므로(2026-12-05 실측) 답이 없을 때 호출부(llm-exec.ts)가 이것을 부른다.
 *  · 주간이 0이면 주간이 다시 차는 시각까지(5시간 창이 먼저 차도 쓸 수 없다). 주간이 남고 5시간 창이 0이면 5시간 창의 시각까지.
 *  · 쓰지 않는 "Claude and GPT models" 묶음은 보지 않는다.
 *  · 못 읽으면 null — 한도로 지어내지 않는다(일반 실패로 폴백이 받는다). 시각이 깨져 있으면 resetAt null(데몬이 1시간 뒤 다시 본다 — R2).
 */
/** `agy usage --json`의 Gemini 묶음 칸 — 읽을 수 없으면 null(모양이 바뀐 CLI · 깨진 출력). agyLimitFromUsage · isAgyUsage가 같은 읽기를 쓴다. */
function agyGeminiBuckets(raw: string): { id?: unknown; remaining_fraction?: unknown; reset_time?: unknown }[] | null {
  let d: unknown = null;
  try { d = JSON.parse(raw.trim()); } catch { return null; }
  const groups = (d as { command?: { data?: { groups?: unknown } } } | null)?.command?.data?.groups;
  if (!Array.isArray(groups)) return null;
  const gemini = groups.find((g) => (g as { name?: unknown })?.name === "Gemini Models") as { buckets?: unknown } | undefined;
  return Array.isArray(gemini?.buckets) ? gemini.buckets : null;
}

/** 한도 확인 출력을 읽을 수 있었나(Gemini 묶음이 있다) — 빈 답이 한도가 아님을 **알았는지** 가른다(llm-exec execAgy). */
export function isAgyUsage(raw: string): boolean {
  return agyGeminiBuckets(raw) != null;
}

export function agyLimitFromUsage(raw: string): LimitError | null {
  const found = agyGeminiBuckets(raw);
  if (found == null) return null;
  // 칸은 id로 찾는다(2026-12-09 실측 `gemini-weekly` · `gemini-5h`) — 주간 칸이 먼저다.
  const empty = (id: string) => found.find((b) => b?.id === id && typeof b.remaining_fraction === "number" && b.remaining_fraction <= 0);
  const WEEK = "gemini-weekly";
  const hit = empty(WEEK) ?? empty("gemini-5h");
  if (hit == null) return null;
  const at = typeof hit.reset_time === "string" ? new Date(hit.reset_time) : null;
  const resetAt = at != null && Number.isFinite(at.getTime()) ? at : null;
  return new LimitError("agy", resetAt, `agy Gemini 한도(${hit.id === WEEK ? "주간" : "5시간 창"}) — 다시 차는 시각 ${resetAt?.toISOString() ?? "미상"}`);
}

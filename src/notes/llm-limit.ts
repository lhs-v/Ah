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

/** 던져진 값이 한도인가 — 맞으면 그 LimitError를 그대로 돌려준다(러너가 provider·resetAt을 쓴다). */
export function asLimitError(e: unknown): LimitError | null {
  return e instanceof LimitError ? e : null;
}

/**
 * 실패 하나를 만난 러너가 회차를 어떻게 닫을지(§8.3·§8.5). 한도면 `blocked` — 정책을 일시정지하고
 * **남은 대상을 시도하지 않는다**. 그 밖은 지금처럼 `failed` — 대상 단위 격리, 다음으로 넘어간다.
 * `asLimitError`와 같은 판정의 두 표현이다(좁히기가 필요한 자리는 그쪽을 쓴다).
 */
export function decideAfterFailure(e: unknown): "blocked" | "failed" {
  return asLimitError(e) ? "blocked" : "failed";
}

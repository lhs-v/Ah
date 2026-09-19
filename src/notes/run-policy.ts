/**
 * F-2 노트 러너 정책 판단 — DB 접근 없는 순수 함수. "언제 깨우나"(OS 고정 틱)와
 * "깨어나서 뭘 하나"(이 정책)를 분리하는 핵심(§Plan Why). 러너(scripts/note-run.ts)가
 * DB에서 정책 1행을 읽어 이 함수에 넘기고 그 판정만 따른다.
 */
import type { LlmProvider } from "@/db/schema";

export type NoteRunPolicy = {
  enabled: boolean;
  limitPerRun: number; // 회당 논문 수(Pass A→B)
  /**
   * 회당 개념·분야 수(Pass D). 논문 예산과 **별개 숫자**다 — 논문 1편은 claude -p 2회, 개념 1종은
   * 1회라 한 숫자로 합치면 회당 호출 수 예측이 깨진다(설계 §8). 0 = 끔(아래 기본값 주석).
   */
  enrichLimitPerRun: number;
  /**
   * 회당 검증 수(V 큐 — 신규 벤치마크 제안 자동 검증). 역시 **별개 숫자** — 단위가 "제안 slug 1종"
   * 이고 1종 = claude -p 1회(WebSearch)라 논문·개념 예산에 섞으면 회당 호출 수 예측이 깨진다
   * (검증 라인 설계 §3). 0 = 끔(아래 기본값 주석).
   */
  verifyLimitPerRun: number;
  windowStartHour: number; // 로컬 시(포함)
  windowEndHour: number; // 로컬 시(제외). start>end면 자정 넘김. start==end면 24시간.
  model: string | null;
  effort: string | null; // claude -p --effort. null = CLI 기본(전달 안 함)
  /**
   * LLM 공급자 이중화(설계 §3). provider = 주 공급자(claude -p | codex exec),
   * fallback = 주 호출이 죽으면 보조 공급자로 1회 재시도,
   * codexModel = codex 전용 모델(null이면 CODEX_DEFAULT_MODEL). model은 claude 전용이라 서로 안 겹친다.
   */
  provider: LlmProvider;
  fallback: boolean;
  codexModel: string | null;
  runNowRequested: boolean;
};

export const DEFAULT_POLICY: NoteRunPolicy = {
  enabled: true,
  limitPerRun: 10,
  /**
   * 절 보강 기본값이 **0(끔)**인 이유. 예약 러너와 /status "지금 실행"은 `--stage`를 넘기지 않아
   * all이고, all은 이제 enrich를 포함한다. 스케줄 간격이 1시간이라 기본값이 5면 사람이 절 보강 산출을
   * **한 번도 보기 전에** 하루 120회 호출이 나간다. 사용자가 산출을 확인한 뒤 /status에서 올린다.
   * (그래서 API도 0을 **허용**한다 — 올린 뒤 다시 끌 수 없으면 그 판단이 일방통행이 된다.)
   */
  enrichLimitPerRun: 0,
  // V 큐 기본값도 **0(끔)** — enrich와 같은 논거(산출을 한 번도 검수하기 전에 배치가 먼저 달리지
  // 않게). 코디네이터가 1종 실측 검수 후 /status에서 올린다(검증 라인 플랜 V-Task 6).
  verifyLimitPerRun: 0,
  windowStartHour: 0,
  windowEndHour: 8,
  model: null,
  effort: null,
  // 기본은 도입 전 동작 그대로 — claude -p가 주 공급자다(설계 §3). fallback은 켜 둔다:
  // 주 CLI가 죽었을 때(OAuth 만료·크래시) 배치가 통째로 비는 것이 이중화의 동기였다.
  provider: "claude",
  fallback: true,
  codexModel: null, // null = CODEX_DEFAULT_MODEL
  runNowRequested: false,
};

/**
 * /status 저장 폼이 POST하는 필드 — **입력 컨트롤과 별개 위치**라 컨트롤만 늘리면 화면은 바뀌는데
 * 저장이 조용히 무시된다(effort 작업에서 실제로 놓칠 뻔한 자리). 그 목록을 화면에서 떼어 여기 두고
 * 테스트가 구조로 잡는다(tests/notes/run-policy.test.ts — 정책에 필드가 늘면 먼저 빨개진다).
 *
 * `runNowRequested`만 빠진다: 저장 폼이 아니라 "지금 실행" 버튼의 몫이고(true로만 세울 수 있다),
 * false는 러너가 1회성으로 소비한다.
 */
export function policySavePayload(p: NoteRunPolicy): Omit<NoteRunPolicy, "runNowRequested"> {
  return {
    enabled: p.enabled,
    limitPerRun: p.limitPerRun,
    enrichLimitPerRun: p.enrichLimitPerRun,
    verifyLimitPerRun: p.verifyLimitPerRun,
    windowStartHour: p.windowStartHour,
    windowEndHour: p.windowEndHour,
    model: p.model,
    effort: p.effort,
    provider: p.provider,
    fallback: p.fallback,
    codexModel: p.codexModel,
  };
}

export type RunDecision = {
  run: boolean;
  reason?: string;
  ignoreWindow: boolean; // runNowRequested로 창을 무시했는지(러너 로그·감사용)
};

/** 시간 창 안인지(로컬 시 기준, start 포함·end 제외). start==end면 24시간 창(항상 true).
 *  T9에서 export로 올렸다 — 데몬은 "실행할까"(shouldRunNow) 대신 "지금이 **배치** 창인가"만 묻는데
 *  (note·suggest는 창을 안 본다 — D9), 그 판정을 러너에 다시 적으면 규칙이 두 벌이 된다. */
export function inWindow(startHour: number, endHour: number, hour: number): boolean {
  if (startHour === endHour) return true; // 24시간
  if (startHour < endHour) return hour >= startHour && hour < endHour;
  return hour >= startHour || hour < endHour; // 자정 넘김(예: 22~6)
}

/** 정책 한 행 + 시각 → 배치 창 안인가. enabled·runNowRequested는 보지 않는다(호출부 판단 — 데몬은
 *  planNextWork가, --once는 shouldRunNow가 그 둘을 본다). */
export function inPolicyWindow(p: NoteRunPolicy, now: Date): boolean {
  return inWindow(p.windowStartHour, p.windowEndHour, now.getHours());
}

/** 정책 + 현재 시각 → 실행 여부. 우선순위: runNowRequested(무조건) → !enabled(미실행) → 시간 창. */
export function shouldRunNow(policy: NoteRunPolicy, now: Date): RunDecision {
  if (policy.runNowRequested) {
    return { run: true, ignoreWindow: true };
  }
  if (!policy.enabled) {
    return { run: false, reason: "정책 비활성(enabled=false)", ignoreWindow: false };
  }
  const hour = now.getHours();
  if (!inWindow(policy.windowStartHour, policy.windowEndHour, hour)) {
    return {
      run: false,
      reason: `시간 창 밖(${policy.windowStartHour}~${policy.windowEndHour}시, 현재 ${hour}시)`,
      ignoreWindow: false,
    };
  }
  return { run: true, ignoreWindow: false };
}

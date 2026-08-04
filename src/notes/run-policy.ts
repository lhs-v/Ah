/**
 * F-2 노트 러너 정책 판단 — DB 접근 없는 순수 함수. "언제 깨우나"(OS 고정 틱)와
 * "깨어나서 뭘 하나"(이 정책)를 분리하는 핵심(§Plan Why). 러너(scripts/note-run.ts)가
 * DB에서 정책 1행을 읽어 이 함수에 넘기고 그 판정만 따른다.
 */
export type NoteRunPolicy = {
  enabled: boolean;
  limitPerRun: number;
  windowStartHour: number; // 로컬 시(포함)
  windowEndHour: number; // 로컬 시(제외). start>end면 자정 넘김. start==end면 24시간.
  model: string | null;
  effort: string | null; // claude -p --effort. null = CLI 기본(전달 안 함)
  runNowRequested: boolean;
};

export const DEFAULT_POLICY: NoteRunPolicy = {
  enabled: true,
  limitPerRun: 10,
  windowStartHour: 0,
  windowEndHour: 8,
  model: null,
  effort: null,
  runNowRequested: false,
};

export type RunDecision = {
  run: boolean;
  reason?: string;
  ignoreWindow: boolean; // runNowRequested로 창을 무시했는지(러너 로그·감사용)
};

/** 시간 창 안인지(로컬 시 기준, start 포함·end 제외). start==end면 24시간 창(항상 true). */
function inWindow(startHour: number, endHour: number, hour: number): boolean {
  if (startHour === endHour) return true; // 24시간
  if (startHour < endHour) return hour >= startHour && hour < endHour;
  return hour >= startHour || hour < endHour; // 자정 넘김(예: 22~6)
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

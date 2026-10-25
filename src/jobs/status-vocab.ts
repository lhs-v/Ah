/**
 * 잡 회차 상태 5어휘의 화면 라벨·색 한 벌(실행 구조 리뉴얼 §5 · J7 BullMQ/Actions 관례).
 *
 * 왜 따로 두나: 이력 표·잡 표 "마지막" 칸·상단 띠가 같은 상태를 각자 칠하면 갈라진다 — 종전 /status 이력은
 * `ok` 불리언만 보고 blocked(한도)·aborted(기동 시 좌초)를 "실패"로 칠했다. 순수 상수라 "use client"가 import한다
 * (타입 import만 — drizzle 값이 번들에 실리지 않는다; tests/jobs/registry-meta.test.ts 트립와이어).
 * 색은 기존 /status가 쓰던 CSS 변수 그대로다(--ok·--accent-gold·--err·--muted).
 * 판정 R27 — `TONE_COLOR`도 리포에 한 벌뿐이다(T8 `labels.ts`의 자체 톤 색 표는 폐기하고 이것을 import한다).
 */
import type { JobRunStatus } from "./ids";

export type StatusTone = "ok" | "warn" | "bad" | "muted";

export const STATUS_VOCAB: Record<JobRunStatus, { label: string; tone: StatusTone }> = {
  ok: { label: "성공", tone: "ok" },
  // 일부 단위 실패·한도 전 중단 — 다음 틱이 이어 가므로 실패색이 아니다.
  partial: { label: "부분", tone: "warn" },
  failed: { label: "실패", tone: "bad" },
  // 막힘(blocked ≠ failed) — 한도 정지·공급자 회로 차단·임베딩 서버(Ollama) 연결 안 됨처럼 밖의 사정으로 멈춘 것.
  // 스스로 풀리거나 사람이 환경을 고치면 풀린다. 주의색이되 실패색은 아니다. "(한도)"를 뺀 이유(2026-10-19 B4): 한도가 아닌
  // 막힘(Ollama 미기동)이 생겼고 원인은 이력 행의 사유 칸이 적는다 — 라벨이 원인을 단정하지 않는다.
  blocked: { label: "막힘", tone: "warn" },
  // 데몬 재시작이 닫은 좌초 행 — 사람이 할 일이 없는 기록이라 흐리게. "(프로세스 종료)"까지 적는 이유(2026-10-19): "중단"만으로는
  // 사람이 멈춘 것인지 회차가 스스로 그만둔 것인지 읽히지 않는다 — 실제는 회차 도중 프로세스가 죽었고 다음 기동이 행을 닫았다.
  // 그래서 이 행의 소요는 걸린 시간이 아니다(labels.ts fmtRunDuration이 "—"로 적는다).
  aborted: { label: "중단(프로세스 종료)", tone: "muted" },
};

/** 데몬 종료 사유 낱말 한 벌(2026-10-25 후속 5) — /status/jobs 띠(labels.ts daemonStripView)와 홈 경보·내비 점(alerts.ts)이 같은 말을 쓴다.
 *  reason null = 데몬이 정지 기록(daemon_heartbeat.stop_reason)을 못 남기고 죽었다 — 네이티브 크래시·강제 종료(10-25 0xC0000409). */
export const STOP_REASON_MISSING = "기록 없음(급정지)";
export function stopReasonText(reason: string | null | undefined): string {
  return reason == null || reason.trim() === "" ? STOP_REASON_MISSING : reason;
}

/** finished_at null 행(진행 중) — 상태 어휘 밖이라 따로 둔다(진행 중 행은 status가 아니라 finished_at으로 식별 — schema jobRuns 주석). */
export const IN_PROGRESS_VOCAB: { label: string; tone: StatusTone } = { label: "진행 중", tone: "warn" };

/** 톤 → CSS 변수. 판정 R27 — 리포의 톤 색 표는 이것 **한 벌**이다(T8 `labels.ts`는 자체 `TONE_COLOR`를 두지 않고 이것을 import한다). */
export const TONE_COLOR: Record<StatusTone, string> = {
  ok: "var(--ok)",
  warn: "var(--accent-gold)",
  bad: "var(--err)",
  muted: "var(--muted)",
};

/** "실패 중"으로 세는 회차 결과 — 실패와 좌초(재시작이 닫은 회차). 연속 실패 셈(job-runs failureStreakOf)과 같은 편
 *  가르기다: blocked는 한도라 고장이 아니고, partial은 다음 틱이 이어 간다. /status/jobs 띠(labels.ts failingJobsView)와
 *  홈 경보 줄(src/spotlight/alerts.ts)이 이 한 벌을 읽는다 — 두 화면이 같은 잡을 다르게 부르지 않게. */
export const FAILING_STATUSES: readonly JobRunStatus[] = ["failed", "aborted"];

/**
 * 잡 백오프(실행 구조 리뉴얼 스펙 §3 "실패") — 주기 잡의 회차가 실패하면 그 잡을 1h×2ⁿ⁻¹(상한 24h) 동안
 * 열지 않는다. 구 큐레이션 전용 규칙(schedule.ts curateDue의 2단 — Task 10에서 은퇴)을 전 주기 잡으로 일반화한 것이다.
 *
 * 규칙을 새로 적지 않는 이유: 대기 산식은 논문 실패 억제(failure-cooldown `failureWaitMs`)와, 연속 실패
 * 계산은 큐레이션 백오프(job-runs `failureStreakOf` — blocked는 세지도 끊지도 않고 aborted는 센다)와
 * **같은 함수**다. 백오프 규칙이 두 벌이면 한쪽만 고쳐지는 날이 온다 — 이 파일은 둘을 잇는 이음매뿐이다.
 *
 * 왜 job_runs(DB)에서 읽나(메모리 억제와 다른 점): 주기 잡의 회차는 며칠에 한 번이라 재시작을 건너
 * 기억해야 한다. 좌초(aborted)도 실패로 세므로 재기동이 반복되면 대기가 배로 는다.
 *
 * 즉시·배치 잡은 여기 오지 않는다: 그 잡들의 실패는 **단위**(논문·엔티티 id)의 문제라 failure-cooldown이
 * 단위 id 키로 받는다. 잡 전체를 멈추면 고장 난 1편 때문에 멀쩡한 99편이 기다린다.
 *
 * partial(부분 실패 — S2 429 등): 스펙은 "백오프 없이 다음 틱". 그런데 partial은 ok가 아니라 주기가
 * 계속 도래한 채라, 대기가 0이면 30초 안전망이 곧바로 같은 회차를 다시 연다. 그래서 가장 최근 회차가
 * partial이면 **첫 실패와 같은 1단계 대기**(1시간 = 60분 틱 리듬)만 주고, 이어져도 늘리지 않는다.
 * partial은 연속 실패를 끊는다 — 한 걸음은 나아갔다.
 * (2026-10-25 후속 5) 처리 1건 이상 partial은 주기 판정에서 "돌았다"라(job-runs isDoneRun) 이 대기가 실제로 막는 것은 처리 0건 partial이다.
 * S2 429 회로로 멈춘 partial(summary.circuit)은 같은 1단계를 회차 **끝** 시각부터 센다(s2CircuitTripped).
 * (2026-12-02) S2 수확(JOB_META.retryPartial — s2·authors)은 부분 회차를 "돌았다"로 치지 않아(state.ts runFactsOf) 이 대기가 그날 다시 도는 간격이 된다 —
 * 그래서 하루(24시간) 안 부분 회차 수 n만큼 1h×2ⁿ⁻¹로 늘린다(1·2·4·8·16시간 — 나쁜 날에도 하루 몇 번). ok 회차가 이음을 끊는다.
 */
import { NOTE_RUNNER_FAIL_COOLDOWN_MS, NOTE_RUNNER_FAIL_COOLDOWN_MAX_MS } from "@/db/schema";
import { failureWaitMs } from "@/notes/failure-cooldown";
import { failureStreakOf, type JobRunRow } from "@/ops/job-runs";
import type { RunFailure } from "@/ops/schedule";
import { EMBED_BLOCKED_REASON } from "@/jobs/run-record";

/** 백오프 판정이 읽는 칸만 — 성공 판정은 status + finished_at(isOkRun — audit A33: 구 `ok` 불리언을 읽지 않는다).
 *  summary는 blocked의 원인(한도 / 공급자 아닌 막힘)을 가를 때만 읽는다(없으면 종전처럼 한도로 본다). */
export type RunRowLite = Pick<JobRunRow, "startedAt" | "finishedAt" | "status"> & { summary?: unknown; unitCount?: number };

/** 공급자 아닌 막힘(2026-10-19 B4 — 임베딩 서버 Ollama 연결 안 됨, summary.blockedReason `embed:ollama`)인가. 한도 막힘은 공급자 정지가
 *  잡을 쉬게 하지만 이쪽은 정지할 공급자가 없어, 대기가 0이면 서버가 뜰 때까지 30초 안전망마다 같은 회차를 다시 연다 — partial과 같은
 *  1단계 대기 자리다. 실패가 아니므로 연속 실패도 늘리지 않는다(failureStreakOf는 blocked를 세지 않는다). */
function nonLimitBlocked(r: RunRowLite): boolean {
  if (r.status !== "blocked") return false;
  return (r.summary as { blockedReason?: unknown } | null | undefined)?.blockedReason === EMBED_BLOCKED_REASON;
}

const DAY_MS = 86_400_000;

/** 마지막 실패 + failureWaitMs(n). 실패가 없으면 null. */
export function backoffUntil(lastFailures: RunFailure | null): Date | null {
  if (lastFailures == null) return null;
  const wait = failureWaitMs(lastFailures.n, NOTE_RUNNER_FAIL_COOLDOWN_MS, NOTE_RUNNER_FAIL_COOLDOWN_MAX_MS);
  return new Date(lastFailures.at.getTime() + wait);
}

/**
 * 한 잡의 최근 회차(startedAt 내림차순) → 백오프 만료 시각(없으면 null).
 * 가장 최근 partial 앞(더 최근)만 연속 실패로 센다 — partial이 연속을 끊는다. 그 구간에 실패가 없고
 * (blocked만 있거나 비었고) partial이 있으면 partial 시각 + 1단계.
 */
export function jobBackoffUntil(rows: readonly RunRowLite[], opts: { retryPartial?: boolean } = {}): Date | null {
  const cut = rows.findIndex((r) => r.status === "partial" || nonLimitBlocked(r));
  const head = cut < 0 ? rows : rows.slice(0, cut);
  const streak = failureStreakOf(head);
  if (streak != null) return backoffUntil(streak);
  if (cut >= 0 && head.every((r) => r.status === "blocked")) {
    const r = rows[cut];
    // S2 429 회로로 멈춘 회차는 **멈춘 시각**(= 회차 끝)부터 — 회차가 거절 속에 길게 돌았어도 대기를 온전히 쉰다.
    return backoffUntil({ at: s2CircuitTripped(r) ? (r.finishedAt ?? r.startedAt) : r.startedAt, n: opts.retryPartial ? partialsWithinDay(rows, cut) : 1 });
  }
  return null;
}

/** rows[from]부터 이어진 partial 회차 수 — 그 회차 시작에서 하루(24시간) 안만(retryPartial의 대기 단계). partial이 아닌 행에서 멈춘다. */
function partialsWithinDay(rows: readonly RunRowLite[], from: number): number {
  const since = rows[from].startedAt.getTime() - DAY_MS;
  let n = 0;
  for (let i = from; i < rows.length && rows[i].status === "partial" && rows[i].startedAt.getTime() > since; i++) n++;
  return Math.max(1, n);
}

/** S2 429 회로로 멈춘 partial인가(2026-10-25 후속 5) — 수확 러너(runners/harvest.ts s2Circuit)가 counters.circuit 1을 싣고, run-record가
 *  그것을 summary 숫자 칸으로 남긴다. 실패가 아니다(연속 실패를 늘리지 않는다 — partial과 같은 1단계, 기준 시각만 회차 끝). */
export function s2CircuitTripped(r: RunRowLite): boolean {
  if (r.status !== "partial") return false;
  const c = (r.summary as { circuit?: unknown } | null | undefined)?.circuit;
  return typeof c === "number" && c >= 1;
}

/**
 * 데몬 맥박(브리프 B1) — daemon_heartbeat 한 행의 읽기·쓰기와 그 판정 둘. 표를 만지는 곳은 여기 한 곳이다.
 *
 * 왜 job_runs와 따로 두나: job_runs는 "실제로 잡을 돌렸다"(마지막 작업)의 사실이라 할 일이 없는 데몬은 몇 시간째
 * 같은 값을 보인다 — 화면이 그것을 "마지막 틱"이라 부르자 살아 있는 데몬이 죽은 것처럼 읽혔고, 반대로 매 회차
 * 실패하는 잡은 띠에서 드러나지 않았다. 틱은 **데몬이 살아서 판정하고 있다**는 사실이고 30초 안전망이 찍는다
 * (pump 안이 아니라 타이머 경로 — 긴 LLM 호출로 pump가 바빠도 프로세스가 살아 있으면 틱은 찍힌다).
 *
 * 쓰는 쪽: scripts/note-run.ts 데몬 기동 1회(markDaemonStart) + 안전망 주기마다(markDaemonTick) — 둘 다 createTickBeat로
 * 감싸 실패를 삼키고, 실패한 기동 쓰기는 다음 틱이 갚는다. `--once`는 쓰지 않는다(데몬이 아니다 — tickStale 도크의
 * 알려진 한계). 읽는 쪽: view.ts loadDaemonView.
 * 정지 기록(0073 — 2026-10-25 후속 5): 데몬이 멈출 때 markDaemonStop이 시각·사유를 남기고(best-effort) daemonStopLine이 로그 한 줄을
 * 만든다 — 맥박이 끊긴 것만으로는 "왜 멈췄나"를 몰랐다(10-25 16:29 종료 코드 0xC0000409 — logs/notes-run.log에도 아무 말이 없었다).
 */
import { eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { daemonHeartbeat, NOTE_RUNNER_SAFETY_POLL_MS } from "@/db/schema";
import { formatRunError } from "@/ops/job-runs";

const ROW_ID = "default";

/** stoppedAt·stopReason(0073 — 2026-10-25 후속 5) = 데몬이 스스로 알고 멈춘 시각·사유(markDaemonStop). 기동이 둘 다 비운다 —
 *  정지(잠금 없음)인데 둘 다 null이면 JS 처리기가 돌 틈 없이 죽은 급정지다(10-25 16:29 종료 코드 0xC0000409 — 로그도 비었다). */
export type Heartbeat = { startedAt: Date; tickAt: Date; stoppedAt: Date | null; stopReason: string | null };

/** 종료 사유 한 줄의 상한 — job_runs summary.error·실패 사유와 같은 길이(job-runs RUN_ERROR_MAX). */
export const STOP_REASON_MAX = 300;

/** 틱 지연 문턱 — 안전망 주기의 3배. 한 번 늦은 틱(DB 일시 장애·이벤트 루프 점유)은 지연이 아니고, 세 번 연속
 *  빠지면 "살아는 있는데 응답이 늦다"라 말한다. 주기에서 유도한다(리터럴을 따로 두면 주기를 바꿀 때 갈린다). */
export const TICK_STALE_MS = NOTE_RUNNER_SAFETY_POLL_MS * 3;

export async function loadHeartbeat(db: Db): Promise<Heartbeat | null> {
  const [row] = await db
    .select({
      startedAt: daemonHeartbeat.startedAt, tickAt: daemonHeartbeat.tickAt,
      stoppedAt: daemonHeartbeat.stoppedAt, stopReason: daemonHeartbeat.stopReason,
    })
    .from(daemonHeartbeat)
    .where(eq(daemonHeartbeat.id, ROW_ID))
    .limit(1);
  return row ?? null;
}

/** 데몬 기동 — started_at = tick_at = now(재기동이면 둘 다 새로) · 지난 정지 기록(stopped_at·stop_reason)은 비운다(그것은 죽은 프로세스의 것이다). */
export async function markDaemonStart(db: Db, now: Date): Promise<void> {
  await db
    .insert(daemonHeartbeat)
    .values({ id: ROW_ID, startedAt: now, tickAt: now, stoppedAt: null, stopReason: null })
    .onConflictDoUpdate({ target: daemonHeartbeat.id, set: { startedAt: now, tickAt: now, stoppedAt: null, stopReason: null } });
}

/**
 * 데몬 정지 기록(2026-10-25 후속 5) — 정상 종료·종료 신호·잡히지 않은 예외·잠금 상실 때 scripts/note-run.ts가 **best-effort로** 부른다
 * (프로세스가 끝나기 직전이라 실패해도 할 일이 없다 — 호출부가 시간 상한을 걸고 삼킨다). 행이 있을 때만 갱신한다: 기동 기록이 없는 데몬의
 * 정지는 화면이 말할 맥박도 없다. 사유는 STOP_REASON_MAX로 자른다.
 */
export async function markDaemonStop(db: Db, at: Date, reason: string): Promise<void> {
  await db
    .update(daemonHeartbeat)
    .set({ stoppedAt: at, stopReason: reason.slice(0, STOP_REASON_MAX) })
    .where(eq(daemonHeartbeat.id, ROW_ID));
}

/** 데몬 종료 한 줄(순수) — `[note-run <ISO>] 데몬 종료 — 코드 n · 사유 …`. note-run.ts가 exit·신호·예외 처리기에서 **동기로**
 *  (fs.writeSync(1, …)) 쓴다 — 비동기 console.log는 프로세스가 곧 끝나는 자리에서 파일에 닿지 못할 수 있다(10-25 정지 때 로그가 비었다). */
export function daemonStopLine(now: Date, code: number | string | null, reason: string): string {
  return `[note-run ${now.toISOString()}] 데몬 종료 — 코드 ${code ?? "?"} · 사유 ${reason.replace(/\s*\r?\n\s*/g, " | ").slice(0, STOP_REASON_MAX)}\n`;
}

/** 안전망 틱 — tick_at만 **전진**(greatest — 늦게 끝난 옛 쓰기가 맥박을 뒤로 돌리지 않는다). 행이 없으면 이 틱을
 *  기동 시각으로 삼아 만든다 — "틱 기록 없음"으로 남는 것보다 덜 틀린다(기동이 이보다 이를 수는 있어도 늦을 수는 없다).
 *  옛 데몬의 행이 남은 채 기동 쓰기가 실패한 경우는 여기가 아니라 createTickBeat가 기동 쓰기를 대신 갚는다. */
export async function markDaemonTick(db: Db, now: Date): Promise<void> {
  await db
    .insert(daemonHeartbeat)
    .values({ id: ROW_ID, startedAt: now, tickAt: now })
    .onConflictDoUpdate({ target: daemonHeartbeat.id, set: { tickAt: sql`greatest(${daemonHeartbeat.tickAt}, excluded.tick_at)` } });
}

/**
 * 틱 지연(순수) — 잠금은 쥐고 있는데 마지막 틱이 TICK_STALE_MS를 **넘게** 지났다. 잠금이 없으면 지연이 아니라
 * 정지다(화면이 따로 말한다). 틱 기록이 없으면 판단하지 않는다(화면 "틱 기록 없음").
 * 알려진 한계: 잠금 주인이 데몬이 아니라 `--once`(맥박을 찍지 않는다 — 데몬이 아니다)면 옛 데몬의 맥박을 보고 지연이라
 * 말한다. 잠금만으로는 둘을 못 가르고, 데몬 없이 `--once`를 돌리는 것은 드문 운영 경로라 구분 칸을 두지 않았다.
 */
export function tickStale(lockHeld: boolean, tickAt: Date | null, now: Date): boolean {
  return lockHeld && tickAt != null && now.getTime() - tickAt.getTime() > TICK_STALE_MS;
}

/** 데몬 맥박 쓰기 손잡이 — start(기동 1회)·beat(안전망마다). 둘 다 **던지지 않는다**. */
export type TickBeat = { start: () => Promise<void>; beat: () => Promise<void> };

/**
 * 맥박 쓰기 손잡이 — **던지지 않는다**(쓰기 실패가 데몬을 죽이거나 pump를 막지 않게). 세 규율:
 *   · 로그는 첫 실패와 복구만 — 30초마다 부르므로 실패를 매번 적으면 DB 장애 동안 로그가 도배된다.
 *   · 재진입 없음 — 앞 쓰기가 안 끝났으면(느린 DB) 이번 틱은 건너뛴다. 쓰기가 쌓여 연결을 먹지 않고, 역순 완료도
 *     줄인다(그래도 남는 역순은 markDaemonTick의 greatest가 막는다).
 *   · 기동 쓰기를 빚지면 갚는다 — start가 실패한 채 옛 데몬의 행이 남아 있으면 틱(tick_at만 전진)만으로는 started_at이
 *     옛 값으로 남아 화면이 죽은 프로세스의 기동 시각을 말한다. 그래서 start가 성공할 때까지 beat가 틱 대신 기동
 *     쓰기를 한다(기동 시각이 그만큼 늦게 적히지만 옛 데몬의 값보다 덜 틀린다).
 */
export function createTickBeat(
  writes: { start: () => Promise<void>; tick: () => Promise<void> },
  log: (msg: string) => void,
): TickBeat {
  let failing = false;
  let startOwed = false;
  let busy = false;
  const run = async (asStart: boolean): Promise<void> => {
    if (busy) return;
    busy = true;
    const doStart = asStart || startOwed;
    try {
      if (doStart) {
        startOwed = true; // 실패하면 빚으로 남는다
        await writes.start();
        startOwed = false;
      } else {
        await writes.tick();
      }
      if (failing) {
        failing = false;
        log("틱 기록 복구");
      }
    } catch (e) {
      if (!failing) {
        failing = true;
        log(`틱 기록 실패(복구될 때까지 다시 적지 않는다${startOwed ? " · 다음 틱이 기동 기록을 잇는다" : ""}): ${formatRunError(e)}`);
      }
    } finally {
      busy = false;
    }
  };
  return { start: () => run(true), beat: () => run(false) };
}

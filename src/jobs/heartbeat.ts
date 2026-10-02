/**
 * 데몬 맥박(브리프 B1) — daemon_heartbeat 한 행의 읽기·쓰기와 그 판정 둘. 표를 만지는 곳은 여기 한 곳이다.
 *
 * 왜 job_runs와 따로 두나: job_runs는 "실제로 잡을 돌렸다"(마지막 작업)의 사실이라 할 일이 없는 데몬은 몇 시간째
 * 같은 값을 보인다 — 화면이 그것을 "마지막 틱"이라 부르자 살아 있는 데몬이 죽은 것처럼 읽혔고, 반대로 매 회차
 * 실패하는 잡은 띠에서 드러나지 않았다. 틱은 **데몬이 살아서 판정하고 있다**는 사실이고 30초 안전망이 찍는다
 * (pump 안이 아니라 타이머 경로 — 긴 LLM 호출로 pump가 바빠도 프로세스가 살아 있으면 틱은 찍힌다).
 *
 * 쓰는 쪽: scripts/note-run.ts 데몬 기동 1회(markDaemonStart) + 안전망 주기마다(markDaemonTick — createTickBeat로
 * 감싸 실패를 삼킨다). `--once`는 쓰지 않는다(데몬이 아니다). 읽는 쪽: view.ts loadDaemonView.
 */
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { daemonHeartbeat, NOTE_RUNNER_SAFETY_POLL_MS } from "@/db/schema";
import { formatRunError } from "@/ops/job-runs";

const ROW_ID = "default";

export type Heartbeat = { startedAt: Date; tickAt: Date };

/** 틱 지연 문턱 — 안전망 주기의 3배. 한 번 늦은 틱(DB 일시 장애·이벤트 루프 점유)은 지연이 아니고, 세 번 연속
 *  빠지면 "살아는 있는데 응답이 늦다"라 말한다. 주기에서 유도한다(리터럴을 따로 두면 주기를 바꿀 때 갈린다). */
export const TICK_STALE_MS = NOTE_RUNNER_SAFETY_POLL_MS * 3;

export async function loadHeartbeat(db: Db): Promise<Heartbeat | null> {
  const [row] = await db
    .select({ startedAt: daemonHeartbeat.startedAt, tickAt: daemonHeartbeat.tickAt })
    .from(daemonHeartbeat)
    .where(eq(daemonHeartbeat.id, ROW_ID))
    .limit(1);
  return row ?? null;
}

/** 데몬 기동 — started_at = tick_at = now(재기동이면 둘 다 새로). */
export async function markDaemonStart(db: Db, now: Date): Promise<void> {
  await db
    .insert(daemonHeartbeat)
    .values({ id: ROW_ID, startedAt: now, tickAt: now })
    .onConflictDoUpdate({ target: daemonHeartbeat.id, set: { startedAt: now, tickAt: now } });
}

/** 안전망 틱 — tick_at만 전진. 행이 없으면(기동 쓰기가 실패했던 데몬) 이 틱을 기동 시각으로 삼아 만든다 —
 *  "틱 기록 없음"으로 남는 것보다 덜 틀린다(기동이 이보다 이를 수는 있어도 늦을 수는 없다). */
export async function markDaemonTick(db: Db, now: Date): Promise<void> {
  await db
    .insert(daemonHeartbeat)
    .values({ id: ROW_ID, startedAt: now, tickAt: now })
    .onConflictDoUpdate({ target: daemonHeartbeat.id, set: { tickAt: now } });
}

/**
 * 틱 지연(순수) — 잠금은 쥐고 있는데 마지막 틱이 TICK_STALE_MS를 **넘게** 지났다. 잠금이 없으면 지연이 아니라
 * 정지다(화면이 따로 말한다). 틱 기록이 없으면 판단하지 않는다(화면 "틱 기록 없음").
 */
export function tickStale(lockHeld: boolean, tickAt: Date | null, now: Date): boolean {
  return lockHeld && tickAt != null && now.getTime() - tickAt.getTime() > TICK_STALE_MS;
}

/**
 * 안전망 틱의 맥박 쓰기 손잡이 — **던지지 않는다**(쓰기 실패가 데몬을 죽이거나 pump를 막지 않게). 30초마다 부르므로
 * 실패를 매번 적으면 DB 장애 동안 로그가 도배된다: 첫 실패와 복구만 남긴다.
 */
export function createTickBeat(write: () => Promise<void>, log: (msg: string) => void): () => Promise<void> {
  let failing = false;
  return async () => {
    try {
      await write();
      if (failing) {
        failing = false;
        log("틱 기록 복구");
      }
    } catch (e) {
      if (!failing) {
        failing = true;
        log(`틱 기록 실패(복구될 때까지 다시 적지 않는다): ${formatRunError(e)}`);
      }
    }
  };
}

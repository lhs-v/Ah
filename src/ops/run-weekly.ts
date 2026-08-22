/**
 * §10 주간 실행 진입점 — 헤드리스 러너(scripts/weekly-run)·상태 탭 수동 실행(/api/ops/run
 * job=weekly)이 공유하는 단일 함수. (구 POST /api/cron/weekly 진입점은 S-Task C에서 제거 —
 * 소비자 0 실측·중복 진입점.)
 *
 * weeklyHandler(순수 조립)를 recordedSteps로 돌리고, 전체를 job_runs "weekly"로 감싼다.
 * ok 판정: 각 스텝 결과에 error 키가 하나도 없을 때만 성공(부분 실패는 weekly ok=false — 신선도가 안 잡음).
 */
import type { Db } from "@/db/client";
import { weeklyHandler, type WeeklyResult, type WeeklySteps } from "./weekly-handler";
import { recordedWeeklySteps } from "./weekly-steps";
import type { WeeklyRunSummary } from "./job-runs";
import { jobRuns } from "@/db/schema";
import { eq } from "drizzle-orm";

/** steps 결과 맵에서 error 키를 가진 스텝이 하나라도 있으면 부분 실패. */
export function weeklyAllOk(steps: Record<string, unknown>): boolean {
  return Object.values(steps).every((s) => !(s != null && typeof s === "object" && "error" in (s as object)));
}

/**
 * 주간 루틴 전체 실행 — 개별 스텝 이력 + weekly 요약 이력을 남기고 WeeklyResult를 반환.
 * steps 주입은 테스트 전용(기본은 실제 수확 조립을 recordRun으로 감싼 것).
 */
export async function runWeekly(db: Db, steps: WeeklySteps = recordedWeeklySteps(db)): Promise<WeeklyResult> {
  const [run] = await db.insert(jobRuns).values({ job: "weekly" }).returning({ id: jobRuns.id });
  const result = await weeklyHandler(steps);

  if (result.status === 409) {
    // 동시 재진입 차단 — 이 실행은 아무 것도 안 했으므로 흔적을 지운다(빈 weekly 행 노이즈 방지).
    await db.delete(jobRuns).where(eq(jobRuns.id, run.id));
    return result;
  }

  const stepResults = (result.body.steps ?? {}) as Record<string, unknown>;
  const ok = weeklyAllOk(stepResults);
  await db
    .update(jobRuns)
    .set({
      ok,
      finishedAt: new Date(),
      // satisfies(S-Task C2): weekly 행 요약 키는 job-runs.ts WeeklyRunSummary와 tsc로 묶인다
      // (소비자 summarizeRun의 "스텝" 칸 — 키가 갈라지면 여기서 터진다).
      summary: { ok, steps: Object.keys(stepResults).length, ranAt: result.body.ranAt } satisfies WeeklyRunSummary,
    })
    .where(eq(jobRuns.id, run.id));

  return result;
}

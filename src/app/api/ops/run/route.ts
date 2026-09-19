import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { runWeekly } from "@/ops/run-weekly";
import { recordedWeeklySteps } from "@/ops/weekly-steps";
import { weeklyRunning, type WeeklySteps } from "@/ops/weekly-handler";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * §10 ④ 수동 실행 — 상태 탭 버튼이 호출. job = "weekly"(전체) 또는 개별 스텝명.
 * 개별 스텝도 recordedWeeklySteps로 실행해 job_runs 이력을 남긴다(수동도 신선도에 반영).
 * 조립은 @/ops 단일 원천 — weekly route와 동일 계약.
 * 동시성: weekly in-flight 중이면 개별 스텝도 409(스케줄러 러너가 도는 중 수동 개별 실행이
 *  같은 수확을 이중으로 돌려 rate 낭비·중복 upsert하는 것을 차단 — 07-19 리뷰).
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { job?: string };
  const job = body.job;

  if (job === "weekly") {
    const result = await runWeekly(db);
    return NextResponse.json(result.body, { status: result.status });
  }

  const steps = recordedWeeklySteps(db);
  const stepNames = Object.keys(steps) as (keyof WeeklySteps)[];
  if (job && (stepNames as string[]).includes(job)) {
    if (weeklyRunning.value) {
      return NextResponse.json({ ok: false, job, error: "주간 루틴 실행 중 — 잠시 후 다시" }, { status: 409 });
    }
    // WeeklySteps.evolution이 선택 필드가 된 뒤로(인박스 여정 §6.1 폐지) 인덱싱 결과가 undefined일 수
    // 있다 — stepNames는 Object.keys(steps) 파생이라 실제로는 항상 있지만, 없으면 말단 400과 같은 말을
    // 한다(조용한 크래시 금지).
    const step = steps[job as keyof WeeklySteps];
    if (!step) {
      return NextResponse.json({ error: `알 수 없는 job: ${job}`, allowed: ["weekly", ...stepNames] }, { status: 400 });
    }
    try {
      const out = await step();
      return NextResponse.json({ ok: true, job, result: out });
    } catch (e) {
      return NextResponse.json(
        { ok: false, job, error: String(e instanceof Error ? e.message : e).slice(0, 300) },
        { status: 200 }, // 스텝 실패는 정상 흐름(기록됨) — 200에 ok:false로 표현.
      );
    }
  }

  return NextResponse.json(
    { error: `알 수 없는 job: ${job ?? "(없음)"}`, allowed: ["weekly", ...stepNames] },
    { status: 400 },
  );
}

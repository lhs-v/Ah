/**
 * GET /api/jobs/state — /status/jobs 표 데이터(실행 구조 리뉴얼 §6 · 화면 30초 새로고침).
 * 얇은 어댑터: 조립은 @/jobs/view loadJobsState 한 벌(서버 첫 렌더와 같은 함수 — 두 벌이면 새로고침 뒤 표가 달라진다).
 * ?job=<잡> → 이력 표 필터(§5). 어휘 밖이면 400(구 값(LEGACY_JOB_NAMES)은 과거 행 조회라 허용).
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadJobsState } from "@/jobs/view";
import { isJobRunName } from "../shared";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const job = new URL(req.url).searchParams.get("job");
  if (job != null && !isJobRunName(job)) {
    return NextResponse.json({ error: `알 수 없는 잡: ${job}` }, { status: 400 });
  }
  return NextResponse.json(await loadJobsState(db, new Date(), { job: job ?? undefined }));
}

/**
 * POST /api/jobs/[id]/run — [지금 실행](실행 구조 리뉴얼 §6 · 구 주간 수동 실행·큐레이션 신호 라우트의 후계 — 둘 다 Task 10에서 은퇴).
 * 본체는 수동 입구 한 벌 src/jobs/manual-request.ts requestJobRun(R20) — 이 라우트는 id 가드와 상태 코드뿐이다.
 * 202 { ok, queued, providerPaused? } — 받았다는 뜻이지 끝났다는 뜻이 아니다(실행은 상주 데몬). 꺼진 잡도 받는다
 * (수동은 꺼짐·창·주기·상한을 무시 — 정지 공급자만 존중하고 그때는 providerPaused로 알린다). 404 잡 아님.
 */
import { errorBody } from "@/app/api-error-text";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { isJobId } from "@/jobs/ids";
import { requestJobRun } from "@/jobs/manual-request";
import { unknownJob } from "../../shared";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!isJobId(id)) {
    const f = unknownJob(id);
    return NextResponse.json(errorBody(f), { status: f.status });
  }
  return NextResponse.json({ ok: true, ...(await requestJobRun(db, id)) }, { status: 202 });
}

import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadOpsQueueCounts } from "@/ops/status-data";

export const dynamic = "force-dynamic";

/** 트리아지 3덱(인용 확인·여정 잔량·출처 확정) 잔량(W2-2) + 개념 제안 수(curate — 순환 밖, 덱 빈 상태의 "따로 볼 것" 줄) —
 *  덱 빈 상태의 "다음 대기열 →" 순환 링크가 1회 로드. nav 뱃지와 동일 계산. */
export async function GET() {
  const counts = await loadOpsQueueCounts(db);
  return NextResponse.json(counts);
}

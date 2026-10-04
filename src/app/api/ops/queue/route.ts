import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadInboxCounts } from "@/inbox/counts";

export const dynamic = "force-dynamic";

/** 인박스 여섯 흐름의 남은 수(loadInboxCounts — nav 뱃지·홈·/status와 동일 계산) — 덱 빈 상태의 "다음 대기열 →" 순환 링크
 *  (citation·repair·venue 셋)와 "따로 볼 것" 줄(concept)이 1회 로드한다. */
export async function GET() {
  const counts = await loadInboxCounts(db);
  return NextResponse.json(counts);
}

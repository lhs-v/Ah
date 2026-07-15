import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { computeMapStats } from "@/graph/map-stats";

export const dynamic = "force-dynamic";

/** 특이점 지도 통계 JSON (E-2 §1.9) — 지도 패널이 1회 로드. */
export async function GET() {
  const stats = await computeMapStats(db);
  // Map → 직렬화 가능 형태로 변환
  return NextResponse.json({
    yearHistogram: Object.fromEntries(stats.yearHistogram),
    areaCounts: Object.fromEntries(stats.areaCounts),
    divergenceTop: stats.divergenceTop,
    intentProfile: Object.fromEntries(stats.intentProfile),
    generationDepth: Object.fromEntries(stats.generationDepth),
    stubTop: stats.stubTop,
    pendingCitations: stats.pendingCitations,
  });
}

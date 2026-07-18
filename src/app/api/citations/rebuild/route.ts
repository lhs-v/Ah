import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { buildCitationsForCorpus } from "@/citations/build";

export const dynamic = "force-dynamic";

/** 운영용 전량 재구축(§2.8). 로컬 단일 사용자 전제 — 인증 없음. LLM·S2 호출 없음.
 * 지도 반영은 즉시·자동(07-18 단일 원천화 — query2가 citations 직접 읽음, 캐시 재파생 폐지). */
export async function POST() {
  try {
    const report = await buildCitationsForCorpus(db);
    return NextResponse.json(report);
  } catch (e) {
    return NextResponse.json({ error: String(e instanceof Error ? e.message : e).slice(0, 500) }, { status: 500 });
  }
}

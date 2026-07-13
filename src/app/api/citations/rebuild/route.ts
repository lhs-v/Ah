import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { buildCitationsForCorpus } from "@/citations/build";
import { rebuildAllEdges } from "@/graph/edges";

export const dynamic = "force-dynamic";

/** 운영용 전량 재구축(§2.8). 로컬 단일 사용자 전제 — 인증 없음. LLM·S2 호출 없음.
 * citations 재구축 후 edges까지 재파생해 새 인용 쌍을 즉시 그래프에 반영한다. */
export async function POST() {
  try {
    const report = await buildCitationsForCorpus(db);
    const edgesRebuilt = await rebuildAllEdges(db);
    return NextResponse.json({ ...report, edgesRebuilt });
  } catch (e) {
    return NextResponse.json({ error: String(e instanceof Error ? e.message : e).slice(0, 500) }, { status: 500 });
  }
}

import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { buildCitationsForCorpus } from "@/citations/build";

export const dynamic = "force-dynamic";

/** 운영용 전량 재구축(§2.8). 로컬 단일 사용자 전제 — 인증 없음. LLM·S2 호출 없음. */
export async function POST() {
  const report = await buildCitationsForCorpus(db);
  return NextResponse.json(report);
}

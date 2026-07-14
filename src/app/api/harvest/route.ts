import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db/client";
import { harvestBatch } from "@/ingest/harvest";
import {
  s2ById, s2References, s2CitationContexts, s2CitationYears,
} from "@/ingest/semantic-scholar";

export const dynamic = "force-dynamic";

/** 운영용 배치 수확(§2.5). 로컬 단일 사용자 전제 — 인증 없음.
 * body { limit?: number }(기본 10) → s2FetchedAt 오래된(null 우선) 순으로 재수확.
 * remaining 0까지 반복 호출하면 코퍼스 전량이 1회전한다. */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const limit = typeof body?.limit === "number" ? body.limit : 10;
    const report = await harvestBatch(
      db,
      {
        paper: s2ById,
        references: s2References,
        reception: s2CitationContexts,
        years: (s2Id) => s2CitationYears(s2Id, 1100),
        paceMs: 1100,
      },
      limit,
    );
    return NextResponse.json(report);
  } catch (e) {
    return NextResponse.json(
      { error: String(e instanceof Error ? e.message : e).slice(0, 500) },
      { status: 500 },
    );
  }
}

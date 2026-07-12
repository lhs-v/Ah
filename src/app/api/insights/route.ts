import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { generateInsight } from "@/llm/insight";
import { parseInsightBody } from "./validate";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const parsed = parseInsightBody(await req.json().catch(() => null));
  if (!parsed) return NextResponse.json({ error: "citingId, citedId 필요" }, { status: 400 });
  try {
    const insight = await generateInsight(db, parsed.citingId, parsed.citedId);
    return NextResponse.json({ insight });
  } catch (e) {
    // 인사이트 생성 실패(LLM 오류·논문 없음)는 카드가 빈 칸으로 처리 — 500 대신 구조화 에러
    const error = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error }, { status: 502 });
  }
}

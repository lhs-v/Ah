/**
 * POST /api/classify/batch  { paperId, approve[], reject[], unlink[], withSiblings }
 *   정리(제안) 카드 한 장의 일괄 처리(스펙 §4.D·§10) — 논문 하나 몫이 한 트랜잭션.
 *   기존 단건 POST /api/classify는 그대로다: 두 경로가 같은 함수(approveNoteLink·rejectSuggestion)를
 *   부르므로 승인 규칙이 갈릴 자리가 없다.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { applySuggestionBatch, parseSuggestionBatchBody } from "@/notes/suggestion-batch";

export async function POST(req: Request) {
  const raw = await req.json().catch(() => null);
  const parsed = parseSuggestionBatchBody(raw);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const result = await applySuggestionBatch(db, parsed.body);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result);
}

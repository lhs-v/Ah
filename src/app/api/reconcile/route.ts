import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { parseReconcileDecision } from "./validate";
import { decideCitation } from "@/citations/decide";

export const dynamic = "force-dynamic";

// 인용 판정(인박스 인용 흐름 카드가 부른다). 목록 GET은 지웠다(2026-10-04 최종 리뷰 S8 — 제품 소비처 0, 목록은 인박스 서버 로더
// src/inbox/load-citation.ts가 직접 읽는다). 되돌리기는 ./undo.
export async function POST(req: Request) {
  const parsed = parseReconcileDecision(await req.json().catch(() => null));
  if (!parsed) return NextResponse.json({ error: "citingId·citedId + (approve | tier) 필요" }, { status: 400 });
  try {
    const result = await decideCitation(db, parsed.citingId, parsed.citedId, parsed.decision);
    if (result === "not_pending") return NextResponse.json({ error: "not_found", message: "pending 상태의 해당 쌍 없음" }, { status: 404 });
    return NextResponse.json({ ok: true, status: result }); // 추출 전 응답 계약 유지({ ok, status })
  } catch (e) {
    return NextResponse.json({ error: String(e instanceof Error ? e.message : e).slice(0, 500) }, { status: 500 });
  }
}

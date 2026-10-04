import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadCitationDeck } from "@/inbox/load-citation";
import { parseReconcileDecision } from "./validate";
import { decideCitation } from "./decide";

export const dynamic = "force-dynamic";

/** 인용 확인 목록 — 인박스 인용 흐름과 같은 조회 한 벌(src/inbox/load-citation.ts: 신원 pending 먼저, 뒤에 중요도 선택 카드). */
export async function GET() {
  try {
    return NextResponse.json(await loadCitationDeck(db));
  } catch (e) {
    return NextResponse.json({ error: String(e instanceof Error ? e.message : e).slice(0, 500) }, { status: 500 });
  }
}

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

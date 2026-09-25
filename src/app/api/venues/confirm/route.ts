/** GET /api/venues/confirm — venue 확정 덱(정본 미연결 + 유의미 원문 문자열 논문, 자동 매칭 제안 첨부).
 *  확정 액션은 기존 POST /api/venues/assign 재사용(assignVenueByUser) — 여기선 후보 목록만 낸다. */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadVenueConfirmDeck } from "@/ops/venue-confirm";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const deck = await loadVenueConfirmDeck(db); // { unlinked, unpublished, allVenues }
    return NextResponse.json(deck);
  } catch (e) {
    return NextResponse.json({ error: String(e instanceof Error ? e.message : e).slice(0, 300) }, { status: 500 });
  }
}

/** POST /api/venues/unassign — 사용자 출처 지정 해제(인박스 출처 흐름의 되돌리기, 2026-10-04 스펙 §2 venue 행).
 * body { paperId }. venue_source='user'인 지정만 푼다(아니면 409) — 검증·쓰기는 unassignVenueByUser(src/ingest/venues.ts). */
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db/client";
import { unassignVenueByUser } from "@/ingest/venues";
import { isUuid } from "@/lib/uuid";
import { errorBody } from "@/app/api-error-text";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const paperId = typeof body?.paperId === "string" ? body.paperId : "";
    if (!isUuid(paperId)) return NextResponse.json({ error: "paperId 형식" }, { status: 400 });
    const result = await unassignVenueByUser(db, paperId);
    if (!result.ok) return NextResponse.json(errorBody(result), { status: result.status });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: String(e instanceof Error ? e.message : e).slice(0, 300) }, { status: 500 });
  }
}

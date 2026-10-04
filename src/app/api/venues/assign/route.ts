/** POST /api/venues/assign — venue 수동 확정(§9, user 소스=우선순위 4).
 * body { paperId, venueId? | create?: {shortName, fullName?, kind?}, year?, note? } → { ok, venueId, createdVenue } */
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db/client";
import { assignVenueByUserResult, type VenueKind } from "@/ingest/venues";
import { isUuid } from "@/lib/uuid";

export const dynamic = "force-dynamic";

const KINDS = new Set(["conference", "journal", "workshop", "other"]);

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const paperId = typeof body?.paperId === "string" ? body.paperId : "";
    if (!isUuid(paperId)) return NextResponse.json({ error: "paperId 형식" }, { status: 400 });
    const venueId = isUuid(body?.venueId) ? body.venueId : null;
    const rawKind = body?.create?.kind;
    const create =
      body?.create && typeof body.create.shortName === "string" && body.create.shortName.trim()
        ? {
            shortName: body.create.shortName,
            fullName: typeof body.create.fullName === "string" ? body.create.fullName : null,
            kind: (KINDS.has(rawKind) ? rawKind : "conference") as VenueKind,
          }
        : null;
    const done = await assignVenueByUserResult(db, {
      paperId,
      venueId,
      create,
      // 서버측 범위 검증(07-18 리뷰) — 클라 검증만 믿지 않는다(int4 초과 500 방지).
      year: typeof body?.year === "number" && Number.isInteger(body.year) && body.year > 1900 && body.year < 2100 ? body.year : null,
      note: typeof body?.note === "string" && body.note.trim() ? body.note.trim() : null,
    });
    if (!done) return NextResponse.json({ error: "적용 실패 — venueId 또는 create 필요" }, { status: 400 });
    // venueId·createdVenue — 인박스 되돌리기(unassign { createdVenueId })가 이번에 새로 만든 빈 출처를 지울지 가르는 재료.
    return NextResponse.json({ ok: true, venueId: done.venueId, createdVenue: done.createdVenue });
  } catch (e) {
    return NextResponse.json({ error: String(e instanceof Error ? e.message : e).slice(0, 300) }, { status: 500 });
  }
}

/** POST /api/venues/unassign — 출처 지정 해제(인박스 출처 흐름의 되돌리기, 2026-10-04 스펙 §2 venue 행 · §7 LLM 지정 되돌리기).
 * body { paperId, createdVenueId? }. venue_source ∈ {user, llm}인 지정만 푼다(아니면 409) — llm 지정을 풀면 venue_check.overruled가
 * 서서 LLM이 다시 판정하지 않고 사람 대기로 간다. createdVenueId = 지정 응답의 createdVenue가 참일 때 그 출처 id — 해제 뒤 빈 출처면
 * 행도 지운다(llm 지정은 venue_check.createdVenue를 쓴다). 검증·쓰기는 unassignVenueByUser(src/ingest/venues.ts). */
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
    if (body?.createdVenueId != null && !isUuid(body.createdVenueId)) {
      return NextResponse.json({ error: "createdVenueId 형식" }, { status: 400 });
    }
    const result = await unassignVenueByUser(db, paperId, { createdVenueId: body?.createdVenueId ?? null });
    if (!result.ok) return NextResponse.json(errorBody(result), { status: result.status });
    // removedVenue — 이번 해제가 지운 빈 출처(약칭·정식 이름·종류). 카드가 해제를 무를 때 같은 출처를 새로 만든다(지운 id로 다시 지정하면 FK 오류).
    return NextResponse.json({ ok: true, removedVenue: result.removedVenue });
  } catch (e) {
    return NextResponse.json({ error: String(e instanceof Error ? e.message : e).slice(0, 300) }, { status: 500 });
  }
}

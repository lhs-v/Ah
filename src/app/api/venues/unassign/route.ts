/** POST /api/venues/unassign — 출처 지정 해제(인박스 출처 흐름의 되돌리기, 2026-10-04 스펙 §2 venue 행 · §7 LLM 지정 되돌리기).
 * body { paperId, createdVenueId?, restore? }. venue_source ∈ {user, llm}인 지정만 푼다(아니면 409) — llm 지정을 풀면 venue_check.overruled가
 * 서서 LLM이 다시 판정하지 않고 사람 대기로 간다. createdVenueId = 지정 응답의 createdVenue가 참일 때 그 출처 id — 해제 뒤 빈 출처면
 * 행도 지운다(llm 지정은 venue_check.createdVenue를 쓴다). restore = {venueId, source(seed·s2·llm), note} — 실린 해 없는 논문 카드의 되돌리기가
 * 지정 전 상태(그 출처 · 해 없음 · 그 원천·비고)로 돌아가게 싣는다(2026-11-19 · llm 지정은 venue_check.prior를 쓴다). 검증·쓰기는
 * unassignVenueByUser(src/ingest/venues.ts). */
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db/client";
import { RESTORABLE_SOURCES, unassignVenueByUser, type VenueRestore } from "@/ingest/venues";
import { VENUE_NOTE_MAX } from "@/verify/venue/parse";
import { isUuid } from "@/lib/uuid";
import { errorBody } from "@/app/api-error-text";

/** body.restore 해석 — 없으면 null, 형식이 틀리면 "invalid"(400). */
function restoreOf(raw: unknown): VenueRestore | null | "invalid" {
  if (raw == null) return null;
  if (typeof raw !== "object") return "invalid";
  const r = raw as Record<string, unknown>;
  const note = r.note == null ? null : typeof r.note === "string" && r.note.length <= VENUE_NOTE_MAX ? r.note : undefined;
  if (!isUuid(r.venueId) || !(RESTORABLE_SOURCES as readonly unknown[]).includes(r.source) || note === undefined) return "invalid";
  return { venueId: r.venueId as string, source: r.source as VenueRestore["source"], note };
}

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const paperId = typeof body?.paperId === "string" ? body.paperId : "";
    if (!isUuid(paperId)) return NextResponse.json({ error: "paperId 형식" }, { status: 400 });
    if (body?.createdVenueId != null && !isUuid(body.createdVenueId)) {
      return NextResponse.json({ error: "createdVenueId 형식" }, { status: 400 });
    }
    const restore = restoreOf(body?.restore);
    if (restore === "invalid") return NextResponse.json({ error: "restore 형식 — {venueId, source(seed·s2·llm), note}" }, { status: 400 });
    const result = await unassignVenueByUser(db, paperId, { createdVenueId: body?.createdVenueId ?? null, restore });
    if (!result.ok) return NextResponse.json(errorBody(result), { status: result.status });
    // removedVenue — 이번 해제가 지운 빈 출처(약칭·정식 이름·종류). 카드가 해제를 무를 때 같은 출처를 새로 만든다(지운 id로 다시 지정하면 FK 오류).
    return NextResponse.json({ ok: true, removedVenue: result.removedVenue });
  } catch (e) {
    return NextResponse.json({ error: String(e instanceof Error ? e.message : e).slice(0, 300) }, { status: 500 });
  }
}

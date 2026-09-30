/**
 * GET /api/anchors/preview?kind=method|task&entityId=<uuid> — 승격 미리보기(앵커 공간 /anchors). DB 쓰기 없음.
 *   → 200 {name, kind, entityId, ...PromotionPreview} · 400 {error:"kind"|"entity_id"} · 409 {error:"already_anchor"} · 404 {error:"not_found"}
 * 로더 1회(loadPaperAnchors) + 후보 입력 하나(loadCandidateInput — 논문 벡터는 view.paperVectors를 그대로 쓴다). 계산은 @/anchors/preview.
 * 이미 앵커인지를 엔티티 존재보다 먼저 본다(store.addAnchor가 중복을 상한보다 먼저 보는 것과 같은 결 — 대상이 사라진 앵커도 409).
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadCandidateInput, loadPaperAnchors } from "@/anchors/load";
import { previewPromotion } from "@/anchors/preview";
import { parseAnchorPreviewQuery } from "../validate";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const q = parseAnchorPreviewQuery(new URL(req.url).searchParams);
  if ("error" in q) return NextResponse.json({ error: q.error }, { status: 400 });
  const view = await loadPaperAnchors(db);
  if (view.inputs.some((a) => a.kind === q.kind && a.entityId === q.entityId)) {
    return NextResponse.json({ error: "already_anchor" }, { status: 409 });
  }
  const candidate = await loadCandidateInput(db, q.kind, q.entityId);
  if (!candidate) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const p = previewPromotion(view, candidate, view.paperVectors);
  return NextResponse.json({ name: candidate.name, kind: q.kind, entityId: q.entityId, ...p });
}

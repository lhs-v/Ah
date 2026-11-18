/**
 * GET /api/anchors[?detail=1] — /graph 범례 state를 돌려준다(로더 부산물 그대로 · 스펙 §3). detail=1이면 관리 페이지의 점검 목록·하늘 순서까지.
 *   경로는 R10에 따라 /api/anchors다. 스펙 §3의 /api/anchors/state 표기는 조립 때 각주로 정정한다.
 *   T5 토글·T7 범례가 이 경로를 쓴다.
 *   byPaper·assign은 싣지 않는다. 둘 다 논문 수만큼 커지고, 노드 색·배치는 서버 렌더가 같은 로더에서 직접 읽는다.
 * POST /api/anchors {kind, entityId}
 *   → 201 {row} · 400 본문 · 404 {error:"not_found"} · 409 {error:"limit"|"duplicate"}
 * 얇은 어댑터다. 검증은 ./validate, 규칙은 @/anchors/store(상한·중복·엔티티 검사 한 벌)에 있다.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadAnchorReview, loadPaperAnchors } from "@/anchors/load";
import { loadSkyOrder, skyOrderMaterialFor } from "@/anchors/sky-order-store";
import { addAnchor } from "@/anchors/store";
import { parseAnchorPost } from "./validate";

export const dynamic = "force-dynamic";

export async function GET(req?: Request) {
  const v = await loadPaperAnchors(db);
  const state = { anchors: v.anchors, overlaps: v.overlaps, proposals: v.proposals, residualCount: v.residualCount, paperCount: v.paperCount };
  // ?detail=1 — 앵커 관리 페이지(/anchors)가 바꾼 뒤 다시 읽을 때: 점검 목록(잔여 구성 · 두 앵커 사이 별)과 하늘 순서(지도와 같은 판단 — 집합이 바뀌었으면 여기서 새로 정한다)까지.
  //   지도 범례(작은 조종 칸)는 기본 응답만 받는다(목록은 관리 페이지 한 곳에만 — 2026-11-18).
  if (req && new URL(req.url).searchParams.get("detail") === "1") {
    const [review, sky] = await Promise.all([loadAnchorReview(db, v), skyOrderMaterialFor(db, v).then((m) => loadSkyOrder(db, m))]);
    return NextResponse.json({ ...state, review, sky });
  }
  return NextResponse.json(state);
}

export async function POST(req: Request) {
  const input = parseAnchorPost(await req.json().catch(() => null));
  if (!input) return NextResponse.json({ error: "kind(method|task)와 entityId(uuid)가 필요합니다" }, { status: 400 });
  const r = await addAnchor(db, input.kind, input.entityId);
  if (r.ok) return NextResponse.json({ row: r.row }, { status: 201 });
  return NextResponse.json({ error: r.reason }, { status: r.reason === "not_found" ? 404 : 409 });
}

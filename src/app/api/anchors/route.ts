/**
 * GET /api/anchors — /graph 범례 state를 돌려준다(로더 부산물 그대로 · 스펙 §3).
 *   경로는 R10에 따라 /api/anchors다. 스펙 §3의 /api/anchors/state 표기는 조립 때 각주로 정정한다.
 *   T5 토글·T7 범례가 이 경로를 쓴다.
 *   byPaper·assign은 싣지 않는다. 둘 다 논문 수만큼 커지고, 노드 색·배치는 서버 렌더가 같은 로더에서 직접 읽는다.
 * POST /api/anchors {kind, entityId}
 *   → 201 {row} · 400 본문 · 404 {error:"not_found"} · 409 {error:"limit"|"duplicate"}
 * 얇은 어댑터다. 검증은 ./validate, 규칙은 @/anchors/store(상한·중복·엔티티 검사 한 벌)에 있다.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadPaperAnchors } from "@/anchors/load";
import { addAnchor } from "@/anchors/store";
import { parseAnchorPost } from "./validate";

export const dynamic = "force-dynamic";

export async function GET() {
  const v = await loadPaperAnchors(db);
  return NextResponse.json({ anchors: v.anchors, overlaps: v.overlaps, proposals: v.proposals, residualCount: v.residualCount, paperCount: v.paperCount });
}

export async function POST(req: Request) {
  const input = parseAnchorPost(await req.json().catch(() => null));
  if (!input) return NextResponse.json({ error: "kind(method|task)와 entityId(uuid)가 필요합니다" }, { status: 400 });
  const r = await addAnchor(db, input.kind, input.entityId);
  if (r.ok) return NextResponse.json({ row: r.row }, { status: 201 });
  return NextResponse.json({ error: r.reason }, { status: r.reason === "not_found" ? 404 : 409 });
}

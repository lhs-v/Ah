import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { papers } from "@/db/schema";
import { monthValue } from "@/graph/query2";
import type { SkyRow } from "@/graph/sky";
import { loadPaperAnchors, paperAnchorOf } from "@/anchors/load";

/**
 * GET /api/sky — "오늘의 하늘" 경량 투영(G-2c §4, C4 처방).
 *   구 미니맵의 /api/graph 전량 로드(loadGraph2 — 인용·저자·스텁 전부) 대체.
 *   papers 컬럼 투영 select + 앵커 로더 1회(색은 저장이 아니라 읽기 시 계산 — 잔여는 로더가 RESIDUAL_HUE) — loadGraph2 호출 금지.
 *   대상: mapStatus='active'(지도 실물과 동일 — shelved·pending_entry 제외).
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const rows = await db
    .select({
      id: papers.id,
      publicationDate: papers.publicationDate,
      isMilestone: papers.isMilestone,
      createdAt: papers.createdAt,
    })
    .from(papers)
    .where(eq(papers.mapStatus, "active"));

  const view = await loadPaperAnchors(db);
  const stars: SkyRow[] = rows.map((p) => ({
    id: p.id,
    t: monthValue(p.publicationDate),
    hue: paperAnchorOf(view, p.id).hue,
    milestone: p.isMilestone,
    createdAtMs: p.createdAt.getTime(),
  }));
  return Response.json({ stars });
}

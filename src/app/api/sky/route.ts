import { eq, and } from "drizzle-orm";
import { db } from "@/db/client";
import { papers, paperTasks, taskAreaMap, myAreas } from "@/db/schema";
import { monthValue } from "@/graph/query2";
import type { SkyRow } from "@/graph/sky";

/**
 * GET /api/sky — "오늘의 하늘" 경량 투영(G-2c §4, C4 처방).
 *   구 미니맵의 /api/graph 전량 로드(loadGraph2 — 인용·저자·스텁 전부) 대체.
 *   papers 컬럼 투영 select + Area hue 조인 1개만 — loadGraph2 호출 금지.
 *   대상: mapStatus='active'(지도 실물과 동일 — shelved·pending_entry 제외).
 */
export const dynamic = "force-dynamic";

const MISC_HUE = "#6b7280"; // 미분류 회색(서재 misc와 동일)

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

  // Area hue: primary task → taskAreaMap → myAreas (홈 AreaGrid·서재와 같은 결).
  const hueRows = await db
    .select({ paperId: paperTasks.paperId, hue: myAreas.hue })
    .from(paperTasks)
    .innerJoin(taskAreaMap, eq(taskAreaMap.taskId, paperTasks.taskId))
    .innerJoin(myAreas, eq(myAreas.id, taskAreaMap.myAreaId))
    .where(and(eq(paperTasks.isPrimary, true)));
  const hueOf = new Map(hueRows.map((r) => [r.paperId, r.hue]));

  const stars: SkyRow[] = rows.map((p) => ({
    id: p.id,
    t: monthValue(p.publicationDate),
    hue: hueOf.get(p.id) ?? MISC_HUE,
    milestone: p.isMilestone,
    createdAtMs: p.createdAt.getTime(),
  }));
  return Response.json({ stars });
}

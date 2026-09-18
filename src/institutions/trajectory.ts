/**
 * 기관 궤적(기관 스펙 §7 institutionTrajectory — D1 "연구 방향 궤적" 재료): paper_institutions × 논문 연도 ×
 * (paper_tasks is_primary → task_area_map → my_areas). 조인은 graph/top-authors.ts:34-45 선례와 같되,
 * 거기서는 미매핑을 집계에서 빼고 여기서는 "misc"로 센다(query2·map-stats의 MISC_AREA.slug 폴백과 같은 뜻 —
 * 궤적 막대는 지도 도넛처럼 전량을 설명해야 한다). 연도 없는 편은 축에 놓을 수 없어 제외(paperCount에는 든다 —
 * snapshot.ts). 흡수된 기관 id로 물으면 흡수처의 궤적(재구축이 이미 흡수처로 접었으므로 id만 해소).
 * 정렬: year asc → area asc, misc는 꼬리(결정론 — 막대·스냅샷 byYearArea가 같은 순서를 본다).
 */
import { and, eq, inArray } from "drizzle-orm";
import { myAreas, paperInstitutions, paperTasks, papers, taskAreaMap } from "@/db/schema";
import type { Db } from "@/db/client";
import { MISC_AREA } from "@/classify/my-areas";
import { loadInstitutionsById, resolveMerged } from "./rebuild";

export type TrajectoryCell = { year: string; area: string; count: number };

const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const cmpArea = (a: string, b: string) =>
  a === b ? 0 : a === MISC_AREA.slug ? 1 : b === MISC_AREA.slug ? -1 : cmpStr(a, b);

/** 흡수처 해소된 기관 id — snapshot.ts도 같은 해소를 쓴다. */
export async function resolveInstitutionId(db: Db, institutionId: string): Promise<string> {
  const insts = await loadInstitutionsById(db);
  return resolveMerged(institutionId, new Map([...insts.values()].map((i) => [i.id, i.mergedIntoId] as const)));
}

export async function institutionTrajectory(db: Db, institutionId: string): Promise<TrajectoryCell[]> {
  const target = await resolveInstitutionId(db, institutionId);
  const linked = await db
    .select({ paperId: paperInstitutions.paperId, publicationDate: papers.publicationDate })
    .from(paperInstitutions)
    .innerJoin(papers, eq(papers.id, paperInstitutions.paperId))
    .where(eq(paperInstitutions.institutionId, target));
  if (linked.length === 0) return [];
  const areaRows = await db
    .select({ paperId: paperTasks.paperId, slug: myAreas.slug })
    .from(paperTasks)
    .innerJoin(taskAreaMap, eq(taskAreaMap.taskId, paperTasks.taskId))
    .innerJoin(myAreas, eq(myAreas.id, taskAreaMap.myAreaId))
    .where(and(eq(paperTasks.isPrimary, true), inArray(paperTasks.paperId, linked.map((l) => l.paperId))));
  const areaByPaper = new Map(areaRows.map((r) => [r.paperId, r.slug] as const));

  const counts = new Map<string, TrajectoryCell>();
  for (const l of linked) {
    const year = l.publicationDate?.slice(0, 4);
    if (!year) continue;
    const area = areaByPaper.get(l.paperId) ?? MISC_AREA.slug;
    const key = `${year}|${area}`;
    const cell = counts.get(key) ?? { year, area, count: 0 };
    cell.count += 1;
    counts.set(key, cell);
  }
  return [...counts.values()].sort((a, b) => cmpStr(a.year, b.year) || cmpArea(a.area, b.area));
}

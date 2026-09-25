/**
 * 기관 궤적(기관 스펙 §7 institutionTrajectory — D1 "연구 방향 궤적" 재료): paper_institutions × 논문 연도 ×
 * **앵커 소속**(loadPaperAnchors — 저장 없음·읽기 시 계산, 앵커 묶음 A7). 영역 키 = anchorId(R17 — 개념·태스크
 * 앵커가 같은 slug여도 갈라진다), 문턱 미달·벡터 없는 편은 RESIDUAL_ANCHOR.key("residual")로 센다(궤적 막대는 지도
 * 도넛처럼 전량을 설명해야 한다). 연도 없는 편은 축에 놓을 수 없어 제외(paperCount에는 든다 — snapshot.ts).
 * 흡수된 기관 id로 물으면 흡수처의 궤적(재구축이 이미 흡수처로 접었으므로 id만 해소).
 * 정렬: year asc → 앵커 position asc, residual 꼬리(결정론 — 막대·스냅샷 byYearArea·프롬프트가 같은 순서를 본다).
 * view: 한 요청에서 로더를 이미 부른 호출자(institutionDetail·기관 페이지·검증 프롬프트)는 넘겨서 요청당 1회를 지킨다.
 */
import { eq } from "drizzle-orm";
import { paperInstitutions, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { loadPaperAnchors, paperAnchorOf, type AnchorsView } from "@/anchors/load";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { loadInstitutionsById, resolveMerged, type InstitutionPreload, type InstitutionRow } from "./rebuild";
import { cmpStr } from "@/lib/cmp";
import { yearStr } from "@/lib/year";

export type TrajectoryCell = { year: string; area: string; count: number };

/** 흡수처 해소된 기관 id — snapshot.ts도 같은 해소를 쓴다. insts: 같은 요청에서 이미 읽은 기관 전량(없으면 읽는다). */
export async function resolveInstitutionId(db: Db, institutionId: string, preInsts?: Map<string, InstitutionRow>): Promise<string> {
  const insts = preInsts ?? (await loadInstitutionsById(db));
  return resolveMerged(institutionId, new Map([...insts.values()].map((i) => [i.id, i.mergedIntoId] as const)));
}

export async function institutionTrajectory(db: Db, institutionId: string, view?: AnchorsView, pre?: InstitutionPreload): Promise<TrajectoryCell[]> {
  const target = await resolveInstitutionId(db, institutionId, pre?.insts);
  const linked = await db
    .select({ paperId: paperInstitutions.paperId, publicationDate: papers.publicationDate })
    .from(paperInstitutions)
    .innerJoin(papers, eq(papers.id, paperInstitutions.paperId))
    .where(eq(paperInstitutions.institutionId, target));
  if (linked.length === 0) return [];
  const v = view ?? (await loadPaperAnchors(db));
  const rank = new Map(v.anchors.map((a, i) => [a.id, i] as const));
  const rankOf = (area: string) => rank.get(area) ?? v.anchors.length; // residual(과 모르는 키)는 꼬리

  const counts = new Map<string, TrajectoryCell>();
  for (const l of linked) {
    const year = yearStr(l.publicationDate);
    if (!year) continue;
    const area = paperAnchorOf(v, l.paperId).anchorId ?? RESIDUAL_ANCHOR.key;
    const key = `${year}|${area}`;
    const cell = counts.get(key) ?? { year, area, count: 0 };
    cell.count += 1;
    counts.set(key, cell);
  }
  return [...counts.values()].sort((a, b) => cmpStr(a.year, b.year) || rankOf(a.area) - rankOf(b.area) || cmpStr(a.area, b.area));
}

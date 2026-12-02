/**
 * 기관 프로필 스냅샷(기관 스펙 §3.1 InstitutionProfileSnapshot) — 저자 author-snapshot.ts 동형이되 원천이 다르다:
 * 저자는 C(S2 수확)가 채우는 파생 캐시고, 기관은 **결정론 지표**(paper_institutions·paper_authors·궤적)라 K가
 * 필요할 때(프로필 apply의 마커 갱신 — snapshot_at_refresh ← 지금 계산) 계산한다.
 *   computeInstitutionSnapshot — paperCount(기관의 서재 논문 수 — 산하를 둔 기관은 계열 distinct · 연도 없는 편 포함) ·
 *                                authorCount(affiliations — 그 논문 첫 쪽에 그 저자로 적힌 소속, §15.1 — 항목 중 하나라도 이 기관(산하를 둔
 *                                기관은 구성원 어디든)으로 접힌 distinct 저자 — via paper_org·paper_byline 링크는 저자를 세지 않는다,
 *                                §3.4·§15.2 author_count 0과 같은 뜻) ·
 *                                byYearArea(institutionTrajectory — 안쪽 키 anchorId|"residual": 앵커를 바꾸면 바뀌지만 diff는 바깥 키(연도)만 본다) · topAuthors(편수 desc → name 코드유닛 asc ≤ 10) ·
 *                                latestYear(링크 논문 최댓값 연도).
 *   diffInstitutionSnapshots  — "마지막 LLM 갱신 이후"(base = profile_snapshot_at_refresh) 달라진 것.
 *   formatInstitutionDiff     — 러너가 refresh 절 제안 reason 앞에 접두하는 한 줄("편수 +3·저자 +2·…"). 변화 0이면 "".
 */
import { eq, inArray } from "drizzle-orm";
import { authors, paperAuthors, type InstitutionProfileSnapshot } from "@/db/schema";
import type { Db } from "@/db/client";
import { loadAliasMap, type InstitutionPreload } from "./rebuild";
import { institutionAuthorCounts } from "./author-counts";
import { institutionLibraryPapers, institutionTrajectory, type TrajectoryCell } from "./trajectory";
import type { AnchorsView } from "@/anchors/load";
import { cmpStr } from "@/lib/cmp";
import { yearStr } from "@/lib/year";

const TOP_AUTHORS = 10;

/**
 * pre: 같은 요청에서 이미 읽은 기관 전량·별칭 맵(InstitutionPreload)과, 같은 기관·같은 view로 이미 계산한 궤적
 * (`trajectory` — institutionDetail이 낸 것)을 넘기면 다시 읽거나 다시 계산하지 않는다(결과 동일, 감사 A76).
 */
export async function computeInstitutionSnapshot(
  db: Db, institutionId: string, view?: AnchorsView, pre?: InstitutionPreload & { trajectory?: TrajectoryCell[] },
): Promise<InstitutionProfileSnapshot> {
  // 기관의 서재 논문 한 벌(trajectory.ts institutionLibraryPapers — 산하를 둔 기관은 계열 distinct · 2026-12-02 전엔 직접 링크): 편수·저자·
  // 해마다 영역·최근 해가 페이지 머리 기본 범위와 같은 묶음을 센다(관리 칸 "마지막 갱신 뒤 달라진 것"이 머리와 다른 범위로 세던 자리).
  const { members, papers: linked } = await institutionLibraryPapers(db, institutionId, pre?.insts);
  const takenAt = new Date().toISOString();
  if (linked.length === 0) {
    return { takenAt, paperCount: 0, authorCount: 0, byYearArea: {}, topAuthors: [], latestYear: null };
  }

  const aliasMap = pre?.aliasMap ?? (await loadAliasMap(db, pre?.insts));
  const paRows = await db
    .select({ authorId: paperAuthors.authorId, affiliations: paperAuthors.affiliations, slug: authors.slug, name: authors.name })
    .from(paperAuthors)
    .innerJoin(authors, eq(authors.id, paperAuthors.authorId))
    .where(inArray(paperAuthors.paperId, linked.map((l) => l.paperId)));
  // 집계 규칙은 기관 상세 저자 표와 한 벌(author-counts.ts — 감사 이월 B6-1).
  const perAuthor = institutionAuthorCounts(paRows, aliasMap, new Set(members));
  const topAuthors = perAuthor
    .slice(0, TOP_AUTHORS)
    .map(({ row, papers }) => ({ slug: row.slug, name: row.name, papers }));

  const byYearArea: Record<string, Record<string, number>> = {};
  for (const c of pre?.trajectory ?? (await institutionTrajectory(db, institutionId, view, pre))) {
    (byYearArea[c.year] ??= {})[c.area] = c.count;
  }
  const years = linked.map((l) => yearStr(l.publicationDate)).filter((y): y is string => !!y);
  const latestYear = years.length ? years.reduce((m, y) => (y > m ? y : m)) : null;

  return { takenAt, paperCount: linked.length, authorCount: perAuthor.length, byYearArea, topAuthors, latestYear };
}

export type InstitutionSnapshotDiff = {
  firstTime: boolean;
  paperDelta: number | null;
  authorDelta: number | null;
  newYears: string[];     // now.byYearArea 키 − base 키(asc) — "새 연도 칸"
  enteredTop: string[];   // topAuthors에 새로 든 저자 name
};

export function diffInstitutionSnapshots(base: InstitutionProfileSnapshot | null, now: InstitutionProfileSnapshot): InstitutionSnapshotDiff {
  if (!base) return { firstTime: true, paperDelta: null, authorDelta: null, newYears: [], enteredTop: [] };
  const baseYears = new Set(Object.keys(base.byYearArea));
  const baseTop = new Set(base.topAuthors.map((a) => a.slug));
  return {
    firstTime: false,
    paperDelta: now.paperCount - base.paperCount,
    authorDelta: now.authorCount - base.authorCount,
    newYears: Object.keys(now.byYearArea).filter((y) => !baseYears.has(y)).sort(cmpStr),
    enteredTop: now.topAuthors.filter((a) => !baseTop.has(a.slug)).map((a) => a.name),
  };
}

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

/** 변화가 하나도 없거나 firstTime(비교 기준 없음)이면 "" — 호출자는 빈 문자열을 "접두 없음"으로 읽는다(author-snapshot 관례). */
export function formatInstitutionDiff(d: InstitutionSnapshotDiff): string {
  if (d.firstTime) return "";
  const parts: string[] = [];
  if (d.paperDelta) parts.push(`편수 ${signed(d.paperDelta)}`);
  if (d.authorDelta) parts.push(`저자 ${signed(d.authorDelta)}`);
  if (d.newYears.length) parts.push(`새 연도 ${d.newYears.join("/")}`);
  if (d.enteredTop.length) parts.push(`상위 저자 진입 ${d.enteredTop.length}명`);
  return parts.join("·");
}

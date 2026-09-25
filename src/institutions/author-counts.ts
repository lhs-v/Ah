/**
 * 기관 소속 저자·편수 집계 한 벌(감사 이월 B6-1) — 기관 상세 저자 표(lens-queries `institutionDetail`)와 기관 스냅샷
 * (`computeInstitutionSnapshot`)이 **같은 함수**를 쓴다. 전엔 두 곳이 같은 규칙을 각자 적어 값이 갈릴 자리가 있었다.
 *
 * 입력 행 = 이 기관에 링크된 논문들의 paper_authors(×authors) 행(한 행 = 논문·저자). 행의 affiliations 중 하나라도
 * 별칭 원장(aliasMap — 흡수처까지 해소된 것)으로 이 기관에 접히면 그 저자의 1편이다(같은 기관 표기 둘이어도 1편 —
 * 재구축 ①과 같은 규칙, 기관 후속 ⑤). 출력 = 저자당 1행, 편수 desc → name 코드유닛 asc → authorId asc(cmpStr — 결정론:
 * 스냅샷 쿼리에 ORDER BY가 없어 동명·동편수 저자의 상위 10 절단이 회차마다 뒤집히지 않게 마지막 열쇠를 둔다).
 * 대표 행(row)은 입력 순서상 첫 등장 행이다(호출자가 정렬해 넘긴 순서를 따른다).
 *
 * 순수 함수(DB 호출 없음) — aliasKey는 재구축과 같은 키 규칙 한 벌(rebuild.ts)을 그대로 쓴다.
 */
import { cmpStr } from "@/lib/cmp";
import { aliasKey } from "./rebuild";

export type InstitutionAuthorInputRow = { authorId: string; name: string; affiliations: readonly string[] };

/** raw 소속 목록 중 하나라도 aliasMap으로 institutionId에 접히는가. */
export function foldsInto(raws: readonly string[], aliasMap: ReadonlyMap<string, string>, institutionId: string): boolean {
  return raws.some((raw) => aliasMap.get(aliasKey(raw)) === institutionId);
}

export function institutionAuthorCounts<R extends InstitutionAuthorInputRow>(
  rows: readonly R[], aliasMap: ReadonlyMap<string, string>, institutionId: string,
): { row: R; papers: number }[] {
  const per = new Map<string, { row: R; papers: number }>();
  for (const r of rows) {
    if (!foldsInto(r.affiliations, aliasMap, institutionId)) continue;
    const cur = per.get(r.authorId);
    if (cur) cur.papers += 1;
    else per.set(r.authorId, { row: r, papers: 1 });
  }
  return [...per.values()].sort((a, b) => b.papers - a.papers || cmpStr(a.row.name, b.row.name) || cmpStr(a.row.authorId, b.row.authorId));
}

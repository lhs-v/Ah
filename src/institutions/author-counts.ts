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
 * 기관 목록(lens-queries `institutionList`)의 저자 수도 이 정의다 — 전 기관을 한 번에 세는 `institutionAuthorTotals`
 * (기관마다 전 행을 다시 훑는 N×M을 피하는 변형일 뿐, 술어는 foldsInto 한 벌이고 입력 범위도 같다: **그 기관에 링크된
 * 논문**의 행만. 전엔 목록이 링크와 무관하게 paper_authors 전량을 접어 세어, 재구축이 따라오기 전 창에서 상세와 갈렸다).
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

/** 같은 술어의 계열판 — 하나라도 ids(계열 구성원 — family.ts membersOf) 중 어느 기관에 접히는가. 기관 페이지 "계열 전체" 논문의 저자 칩. */
export function foldsIntoAny(raws: readonly string[], aliasMap: ReadonlyMap<string, string>, ids: ReadonlySet<string>): boolean {
  return raws.some((raw) => {
    const id = aliasMap.get(aliasKey(raw));
    return id != null && ids.has(id);
  });
}

/** institution: 기관 하나(foldsInto) 또는 구성원 묶음(foldsIntoAny — 산하를 둔 기관의 서재 논문 한 벌, family.ts libraryMembersOf · 스냅샷). */
export function institutionAuthorCounts<R extends InstitutionAuthorInputRow>(
  rows: readonly R[], aliasMap: ReadonlyMap<string, string>, institution: string | ReadonlySet<string>,
): { row: R; papers: number }[] {
  const per = new Map<string, { row: R; papers: number }>();
  for (const r of rows) {
    if (typeof institution === "string" ? !foldsInto(r.affiliations, aliasMap, institution) : !foldsIntoAny(r.affiliations, aliasMap, institution)) continue;
    const cur = per.get(r.authorId);
    if (cur) cur.papers += 1;
    else per.set(r.authorId, { row: r, papers: 1 });
  }
  return [...per.values()].sort((a, b) => b.papers - a.papers || cmpStr(a.row.name, b.row.name) || cmpStr(a.row.authorId, b.row.authorId));
}

/**
 * 전 기관 저자 수 한 번에 — 기관 id → distinct 저자 수(링크 논문이 없거나 0명인 기관은 맵에 없다 — 호출자가 0으로).
 * 기관마다 `institutionAuthorCounts(그 기관에 링크된 논문의 행, aliasMap, id).length`와 같다(테스트가 못박는다):
 * 행이 접히는 기관 후보는 행의 raw들이 aliasMap으로 가리키는 id뿐이라, 후보마다 foldsInto(같은 술어) ∧ 링크를 본다.
 */
export function institutionAuthorTotals(
  rows: readonly { paperId: string; authorId: string; affiliations: readonly string[] }[],
  aliasMap: ReadonlyMap<string, string>,
  linkedPapers: ReadonlyMap<string, ReadonlySet<string>>,
): Map<string, number> {
  const authorsOf = new Map<string, Set<string>>();
  for (const r of rows) {
    const candidates = new Set<string>();
    for (const raw of r.affiliations) {
      const id = aliasMap.get(aliasKey(raw));
      if (id != null) candidates.add(id);
    }
    for (const id of candidates) {
      if (!linkedPapers.get(id)?.has(r.paperId) || !foldsInto(r.affiliations, aliasMap, id)) continue;
      const set = authorsOf.get(id) ?? new Set<string>();
      set.add(r.authorId);
      authorsOf.set(id, set);
    }
  }
  return new Map([...authorsOf].map(([id, set]) => [id, set.size] as const));
}

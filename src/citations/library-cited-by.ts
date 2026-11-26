/**
 * 서재 인용 — 이 논문들을 인용한 서재 논문 수. 화면의 "서재 인용"은 이 한 셈이다: 논문 하나(홈 다음 읽기 · 스포트라이트 "서재 N편이 인용" —
 * insights/next-read internalCitationCounts, citedId 빈도)와 사람·기관(지도 `기관·저자로 찾기` 줄·카드 — entity-map/build citedBy)이 같은 수를 낸다.
 *   - 인용 = 확정된 인용(CONFIRMED_CITATION_STATUSES)이면 하중·명목 모두 — 재료를 읽는 쪽이 이 술어로 거른다(tier는 가리지 않는다).
 *   - 인용한 논문 하나는 한 번(이 논문들 여럿을 인용해도).
 *   - 이 논문들끼리의 인용은 세지 않는다 — 사람·기관이면 자기 논문(논문 하나면 자기 인용 행이 없어 citedId 빈도와 같다).
 * 2026-11-26 사용자 "서재 인용은 무엇을 의미하지? 서재 내에서 인용된 총합인가?" — 사람 보기만 옛 지도의 선 합계(inLoad: 하중 인용 한 건마다
 * 인용한 논문의 노드 저자 수만큼)를 "서재 인용"이라 적어 Alec Radford가 2,688로 보였다(이 정의로 162편).
 */

/** 인용 쌍 → 인용된 논문마다 인용한 논문들(libraryCitedBy의 재료). */
export function citersByCited(cites: readonly { citing: string; cited: string }[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const c of cites) {
    const list = out.get(c.cited);
    if (list) list.push(c.citing);
    else out.set(c.cited, [c.citing]);
  }
  return out;
}

/** 이 논문들을 인용한 서재 논문 수 — 인용한 논문 하나는 한 번, 이 논문들끼리의 인용은 뺀다. */
export function libraryCitedBy(paperIds: Iterable<string>, citersOf: ReadonlyMap<string, readonly string[]>): number {
  const own = new Set(paperIds);
  const by = new Set<string>();
  for (const p of own) for (const c of citersOf.get(p) ?? []) if (!own.has(c)) by.add(c);
  return by.size;
}

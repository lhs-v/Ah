// 전문 검색 순수 로직 — 페이지별 textmap(소문자 인덱스)에서 질의어 매치·스니펫 산출.
// 참조 구현 C:\Claude\Pdfreader\js\features\search.js(run의 tm.lower.indexOf 반복·페이지당 200
// 상한·renderResults의 ±44 스니펫)의 로직 시멘틱을 TS로 포팅. 외부 의존 0(순수 TS).
//
// 참조 구현과 의도적으로 다른 지점:
//  1) 입력 형태: 참조는 App.pages[].textMap(pdfjs 로드본)을 순회했다. 여기선 소비자가 페이지별
//     {page, lower, flat}만 넘긴다(textmap의 부분집합) — pdfjs/DOM 무관·테스트 가능.
//  2) 반환 형태: 참조는 Map<pageNum,[{start,end}]> + 렌더 시 스니펫을 만들었다. 여기선 매치마다
//     스니펫을 미리 담은 평탄 목록({page,start,end,snippet}[])으로 낸다(소비자 렌더 단순화).
//  3) 스니펫 폭: 참조 renderResults는 ±44자였으나 플랜은 ±40자. 값만 다르고 산식(flat 슬라이스 +
//     경계 말줄임)은 동형.

export type SearchMap = { page: number; lower: string; flat: string };
export type SearchHit = { page: number; start: number; end: number; snippet: string };

const SNIPPET_PAD = 40; // 매치 앞뒤 문맥 글자 수(참조 ±44 → 플랜 ±40).
const PER_PAGE_CAP = 200; // 페이지당 매치 상한(참조 while(found.length<200) 동형).
const MIN_QUERY = 2; // 참조: 두 글자 이상만 검색.

/** 전 페이지 textmap에서 질의어를 찾는다(대소문자 무시). 페이지당 최대 200건, 각 매치에 ±40자
 *  스니펫(원문 대소문자 보존·경계 말줄임)을 담아 페이지 순서대로 평탄 반환. */
export function searchInMaps(maps: SearchMap[], q: string): SearchHit[] {
  const needle = q.trim().toLowerCase();
  if (needle.length < MIN_QUERY) return [];
  const hits: SearchHit[] = [];
  for (const { page, lower, flat } of maps) {
    let idx = 0;
    let count = 0;
    while (count < PER_PAGE_CAP) {
      idx = lower.indexOf(needle, idx);
      if (idx === -1) break;
      const start = idx;
      const end = idx + needle.length;
      hits.push({ page, start, end, snippet: snippetOf(flat, start, end) });
      idx = end;
      count++;
    }
  }
  return hits;
}

/** flat 원문에서 [start,end) 매치 주변 ±SNIPPET_PAD 슬라이스 + 경계 말줄임(참조 renderResults 동형). */
function snippetOf(flat: string, start: number, end: number): string {
  const a = Math.max(0, start - SNIPPET_PAD);
  const b = Math.min(flat.length, end + SNIPPET_PAD);
  const lead = a > 0 ? "…" : "";
  const tail = b < flat.length ? "…" : "";
  return `${lead}${flat.slice(a, b)}${tail}`;
}

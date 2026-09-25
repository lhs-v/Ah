// 위키 동결(2026-07-13)의 잔존 순수 모듈 — 08-04 현재 운영 호출자 0(소비자는 tests/wiki/slug.test.ts
// 하나뿐이다). src/wiki/가 이 파일만 남았지만 옮기지 않고 여기 둔다:
//   ① 이 모듈은 범용 slugify가 아니라 위키 전용이다 — parseWikiLinks는 [[...]] 위키 링크 문법을
//      파싱하고, slugify는 그 링크·페이지 slug 규칙이다. 중립 위치(lib/ 등)로 옮기면 이름이 덜
//      정확해지고 "아무 데나 쓰는 slugify"로 오용되기 쉽다 — 다른 모듈의 slugify는 규칙이 달라
//      (harvest-cwc benchmarkSlug 등) 둘이 섞이면 슬러그 드리프트가 조용히 생긴다.
//   ② 남긴 wiki_pages·wiki_links 테이블(백업 storage/backup-wiki-relations-2026-07-13.sql)과
//      corpus/cleanup·dedupe·delete-paper의 삭제 경로와 같은 복원 표면에 속한다. 파서를 그 옆에
//      두는 편이 부활 시 한자리에서 보인다.
//   ③ 옮겨서 고칠 importer가 이제 없다(graph/edges·query2의 의존은 08-04 위키 읽기 제거로 소멸).
//      순수한 churn만 남는다.
// 되살릴 때 주의: 이 파일이 남아 있다는 것이 옛 위키 생성기(generate.ts·render.ts, 08-04 삭제)를
// 복원하라는 뜻은 아니다. 개념 층은 methods/tasks 위에 새로 세운다.

/** 위키 슬러그: 소문자, 공백→대시, 한글/영숫자/대시만 유지, 대시 접기 */
export function slugify(raw: string): string {
  return raw
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .replace(/[\s/:]+/g, "-")
    .replace(/[^\p{L}\p{N}-]/gu, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/** 마크다운에서 [[링크]]를 순서 보존·중복 제거한 slug 배열로 뽑는다 */
export function parseWikiLinks(markdown: string): string[] {
  const out: string[] = [];
  for (const m of markdown.matchAll(/\[\[([^\]]+)\]\]/g)) {
    const slug = slugify(m[1]);
    if (slug && !out.includes(slug)) out.push(slug);
  }
  return out;
}

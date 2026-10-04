/**
 * 엔티티·논문 페이지 경로 문법 한 벌 — 순수 모듈(import 0). 화면 표(app/entity-kind-ui.ts ENTITY_PAGE_HREF)·스포트라이트 수집기
 * (spotlight/collectors/ctx.ts hrefOf)·인박스 로더(src/inbox/load-author.ts)가 여기서 가져간다.
 * 왜 따로인가: entity-kind-ui는 렌더러(lens-markdown — react-markdown·KaTeX)를 같이 끌고 와, 데몬·서버 로더가 경로 하나 때문에
 * 화면 모듈을 싣게 된다. 경로 조립을 소비처마다 복제하지 않게 문법은 여기 한 곳이다. `?from=` 복귀 꼬리는 붙이지 않는다(그리는 쪽이 안다).
 */
export const ENTITY_HREF = {
  paper: (id: string) => `/papers/${id}`,
  method: (slug: string) => `/concepts/${slug}`,
  task: (slug: string) => `/tasks/${slug}`,
  benchmark: (slug: string) => `/benchmarks/${slug}`,
  author: (slug: string) => `/authors/${slug}`, // slug는 생성 후 불변(schema 주석)
  institution: (slug: string) => `/institutions/${slug}`, // slug는 생성 후 불변(schema 주석)
} as const;

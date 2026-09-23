/**
 * /concepts 목록 본문(개념 층 §2.3·§4 끝) — 단일 논문 필터 토글과 큐레이터 제안 배지.
 * page.tsx는 async라 본문을 동기 컴포넌트로 내렸고(ConceptWiki와 같은 판단) 여기가 그 경계다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { ConceptListBody } from "@/app/concepts/concept-list-body";
import type { ConceptListItem } from "@/classify/lens-queries";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const rows: ConceptListItem[] = [
  { methodId: "1", slug: "attention", name: "Attention", count: 2, introducedYear: 2017, imageUrl: null },
  { methodId: "2", slug: "dropout", name: "Dropout", count: 1, introducedYear: null, imageUrl: null },
];
const render = (onlySingle: boolean, proposalCount = 0) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <ConceptListBody rows={rows} onlySingle={onlySingle} proposalCount={proposalCount} />
    </AppRouterContext.Provider>,
  );

describe("ConceptListBody", () => {
  it("기본은 전량 + 1편 카드에 '이 논문에서만' 배지, 토글 링크는 필터 켜기", () => {
    const html = render(false);
    expect(html).toContain("Attention");
    expect(html).toContain("Dropout");
    expect(html).toContain("이 논문에서만");
    expect(html).toContain('href="/concepts?only=single"');
  });

  it("only=single이면 1편 개념만 남고 토글은 끄기로 바뀐다", () => {
    const html = render(true);
    expect(html).not.toContain(">Attention<");
    expect(html).toContain("Dropout");
    expect(html).toContain('href="/concepts"');
  });

  it("제안 수가 0보다 크면 잡 관리(/status/jobs — 제안 카드의 거처)로 가는 배지가 선다(0이면 없다)", () => {
    expect(render(false, 3)).toContain("큐레이터 제안 3");
    expect(render(false, 3)).toContain('href="/status/jobs"');
    expect(render(false, 0)).not.toContain("큐레이터 제안");
  });
});

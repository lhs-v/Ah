/**
 * 인박스 저자 흐름 셋째 카드 "이 두 저자는 같은 사람인가?"(저자 스펙 §17.4) 정적 렌더 — author-card-render.test.tsx와 같은 기법.
 * 근거 줄(쉬운 말 — 내부 분류어 없음)·두 저자 블록·행동 둘(둘 다 되돌릴 수 있다 — "되돌릴 수 없음" 표지 없음)과 저자 페이지 머리 한 줄.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import InboxStage from "@/app/inbox/inbox-stage";
import { PAIR_EFFECT, PAIR_QUESTION, authorCard, pairEvidenceLines } from "@/app/inbox/author-card";
import type { AuthorPairItem } from "@/inbox/load-author";
import { variantsLine } from "@/authors/aliases";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (el: React.ReactElement) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);

const pair: AuthorPairItem = {
  kind: "pair",
  canonical: { authorId: "00000000-0000-4000-8000-000000000001", slug: "amanda-askell", name: "Amanda Askell", pageHref: "/authors/amanda-askell", libraryCount: 4, paperTitles: ["P1", "P2", "P3"], morePapers: 1, years: "2020–2022" },
  absorbed: { authorId: "00000000-0000-4000-8000-000000000002", slug: "a-askell", name: "A. Askell", pageHref: "/authors/a-askell", libraryCount: 1, paperTitles: ["P5"], morePapers: 0, years: "2023" },
  match: "initial", closeCoauthors: 3, closeCoauthorNames: ["Coa One", "Cob Two"], reportCoauthors: 5,
  sameInstitution: [{ name: "Anthropic", years: [2022, 2023] }], sameOrg: true, conflict: false, common: false, pieces: 2,
};

describe("두 저자 카드", () => {
  it("근거 줄 — 쉬운 말", () => {
    expect(pairEvidenceLines(pair)).toEqual([
      "한쪽은 이름을 머리글자로 적었다",
      "두 저자 모두와 논문을 함께 쓴 사람 3명: Coa One · Cob Two 외 1명",
      "저자가 50명 넘는 논문들에서 두 저자 모두와 함께 적힌 사람 5명",
      "두 저자 모두 Anthropic 소속으로 적힘 — 2022년 · 2023년 논문",
      "두 저자가 같은 논문에 함께 적힌 적은 없다",
    ]);
    expect(pairEvidenceLines({ ...pair, sameInstitution: [], conflict: true, common: true, closeCoauthors: 0, reportCoauthors: 0 })).toEqual([
      "한쪽은 이름을 머리글자로 적었다",
      "저자 표시 없이 같은 기관이 적힌 논문에 두 저자가 각각 있다",
      "같은 무렵 서로 다른 기관 소속으로 적혔다",
      "흔한 이름이다 — 서재에 비슷한 이름의 저자가 여럿 있다",
      "두 저자가 같은 논문에 함께 적힌 적은 없다",
    ]);
  });

  it("무대 — 질문·판단하면 줄·두 저자·행동 둘(되돌릴 수 있다) · 카드 id·이름", () => {
    const html = render(<InboxStage stream="author" items={[pair]} />);
    expect(html).toContain(PAIR_QUESTION);
    expect(html).toContain(PAIR_EFFECT);
    expect(html).toContain("남을 저자");
    expect(html).toContain("합쳐질 저자");
    expect(html).toContain("서재 논문 4편 · 2020–2022");
    expect(html).toContain("같은 사람 — 합치기");
    expect(html).toContain("다른 사람");
    expect(html).not.toContain("되돌릴 수 없음");
    expect(html).not.toMatch(/S2|LLM|계열|근거/);
    expect(authorCard.idOf(pair)).toBe(`pair:${pair.canonical.authorId}:${pair.absorbed.authorId}`);
    expect(authorCard.label(pair)).toBe("Amanda Askell · A. Askell");
  });
});

describe("저자 페이지 머리 — 다른 표기 한 줄", () => {
  it("편수가 있는 표기는 (논문 N편) · 없으면 이름만 · 없으면 줄 없음", () => {
    expect(variantsLine([{ name: "A. Askell", papers: 1 }, { name: "Askell, A.", papers: 0 }])).toBe("다른 표기: A. Askell (논문 1편) · Askell, A.");
    expect(variantsLine([])).toBeNull();
  });
});

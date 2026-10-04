/**
 * 인박스 무대 + 저자 신원 흐름 카드 정적 렌더(스펙 §2 author 행 · §3) — stage-render.test.tsx와 같은 기법.
 *   ① 질문 · i / N · 근거(이름 · S2 프로필 링크 · 서재 논문 3 + 나머지 · 겹침 문장 · 원장 사유 · 저자 페이지 링크)
 *   ② 행동 셋(맞다 · 다른 프로필 · 재검증 요청), 강조는 첫 행동(맞다)만, 셋 다 "되돌릴 수 없음"(인박스에서는 — 맞다도
 *      검증기를 깨운다. 고치는 길은 요약이 적는다)
 *   ③ S2 id가 없는 저자는 맞다가 없다(행동 둘)
 *   ④ 다른 프로필 입력은 저자 페이지와 같은 폼(AuthorS2IdForm) — 그 행동이 포커스할 입력칸 id가 선다
 *   ⑤ 겹침 문장의 갈래(스냅샷 없음·판정 불가)
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import InboxStage from "@/app/inbox/inbox-stage";
import { overlapText } from "@/app/inbox/author-card";
import type { AuthorItem } from "@/inbox/load-author";
import { STREAM_META } from "@/inbox/streams";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (el: React.ReactElement) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);

const item: AuthorItem = {
  authorId: "00000000-0000-4000-8000-000000000001", slug: "jane-doe", name: "Jane Doe", s2AuthorId: "1701686",
  s2Url: "https://www.semanticscholar.org/author/1701686", pageHref: "/authors/jane-doe",
  libraryCount: 5, paperTitles: ["Paper One", "Paper Two", "Paper Three"], morePapers: 2,
  overlap: { k: 1, n: 5, undecidable: false }, reason: "동명이인 의심 — 분야가 다르다",
  snapshotPresent: true,
};
const other: AuthorItem = { ...item, authorId: "00000000-0000-4000-8000-000000000002", slug: "x", name: "X" };

describe("InboxStage — 저자 신원 카드", () => {
  const html = render(<InboxStage stream="author" items={[item, other]} />);

  it("질문 · i / N · 판단하면 줄", () => {
    expect(html).toContain(STREAM_META.author.question);
    expect(html).toContain("1 / 2");
    expect(html).toContain(STREAM_META.author.effect);
  });
  it("근거: 이름 · S2 프로필(외부) · 서재 논문 3 + 나머지 · 겹침 · 원장 사유 · 저자 페이지(인박스 복귀)", () => {
    expect(html).toContain("Jane Doe");
    expect(html).toContain('href="https://www.semanticscholar.org/author/1701686" target="_blank"');
    expect(html).toContain("서재 논문 5편");
    expect(html).toContain("Paper Three");
    expect(html).toContain("외 2편");
    expect(html).toContain("서재 5편 중 1편이 S2 목록과 일치");
    expect(html).toContain("동명이인 의심 — 분야가 다르다");
    expect(html).toContain(`href="/authors/jane-doe?from=%2Finbox%3Fstream%3Dauthor"`);
  });
  it("행동: 맞다(강조 · 되돌릴 수 없음 — 검증기를 깨운다) · 다른 프로필 · 재검증 요청(셋 다 되돌릴 수 없음)", () => {
    expect(html).toMatch(/<button[^>]*>맞다<\/button><span[^>]*>되돌릴 수 없음/);
    expect(html).toMatch(/<button[^>]*>다른 프로필<\/button><span[^>]*>되돌릴 수 없음/);
    expect(html).toMatch(/<button[^>]*>재검증 요청<\/button><span[^>]*>되돌릴 수 없음/);
    expect(html).toMatch(/border:1px solid var\(--accent-gold\)[^>]*>맞다<\/button>/);
    expect(html.match(/border:1px solid var\(--accent-gold\)/g)).toHaveLength(1);
  });
  it("다른 프로필 입력 = 저자 페이지와 같은 폼(둘째 행동은 local — registerLocal로 이 칸에 포커스, DOM id 우회 없음)", () => {
    expect(html).toContain('aria-label="S2 author id"');
    expect(html).not.toContain("inbox-author-s2-");
    expect(html).toContain('placeholder="S2 author id 수동 지정"');
    expect(html).toContain("다른 프로필의 S2 id");
  });
});

describe("저자 카드 — 갈래", () => {
  it("S2 id가 없으면 맞다가 없고(행동 둘 — 1 S2 id 지정 · 2 재검증), S2 링크·사유 줄을 그리지 않는다", () => {
    const html = render(
      <InboxStage stream="author" items={[{ ...item, s2AuthorId: null, s2Url: null, reason: null, overlap: null }]} />,
    );
    expect(html).not.toContain("맞다</button>");
    expect(html).toMatch(/<button[^>]*>S2 id 지정<\/button><span[^>]*>되돌릴 수 없음/);
    expect(html).toMatch(/<button[^>]*>재검증 요청/);
    // 행동 줄의 버튼은 둘뿐(한 장이라 이전/다음도 없다)
    const row = html.slice(html.indexOf("data-stage-actions="), html.indexOf(STREAM_META.author.effect));
    expect(row.match(/<button/g)).toHaveLength(2);
    expect(html).toContain("S2 id —");
    expect(html).not.toContain("semanticscholar.org");
    expect(html).not.toContain("최근 판정 사유");
  });
  it("겹침 문장: 스냅샷 없음 · 절단 · 서재 0편", () => {
    expect(overlapText(null)).toContain("겹침을 셀 수 없음");
    expect(overlapText({ k: 2, n: 4, undecidable: true })).toBe("서재 4편 중 2편이 S2 목록과 일치 — 판정 불가(S2 목록이 잘림)");
    expect(overlapText({ k: 0, n: 0, undecidable: true })).toContain("판정 불가(서재 0편)");
  });
  it("빈 흐름은 진행할 목록 없음 + emptyNote", () => {
    const html = render(<InboxStage stream="author" items={[]} />);
    expect(html).toContain("진행할 목록 없음");
    expect(html).toContain(STREAM_META.author.emptyNote);
  });
});

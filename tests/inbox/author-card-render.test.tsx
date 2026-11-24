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
import { AFFILIATION_EFFECT, AFFILIATION_QUESTION, affiliationStatusLine, asOfText, overlapText } from "@/app/inbox/author-card";
import type { AuthorAffiliationItem, AuthorItem } from "@/inbox/load-author";
import { STREAM_META } from "@/inbox/streams";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (el: React.ReactElement) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);

const item: AuthorItem = {
  kind: "identity",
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

describe("InboxStage — 저자 지금 소속 카드(저자 스펙 §16.4)", () => {
  const aff: AuthorAffiliationItem = {
    kind: "affiliation", authorId: "00000000-0000-4000-8000-000000000003", slug: "noam-shazeer", name: "Noam Shazeer",
    pageHref: "/authors/noam-shazeer", libraryCount: 4, current: null, reason: "페이지에서 그 문장을 찾지 못함",
    proposed: { name: "Google", url: "https://noamshazeer.com/", quote: "In 2024 I returned to Google", asOf: "2024-08" },
    previous: "OpenAI", at: "2026-11-16T03:00:00.000Z", atMonth: "2026년 11월",
  };
  const html = render(<InboxStage stream="author" items={[aff]} />);

  it("카드의 질문·판단하면 줄은 소속의 것(신원 카드 문구가 아니다)", () => {
    expect(html).toContain(AFFILIATION_QUESTION);
    expect(html).toContain(AFFILIATION_EFFECT);
    expect(html).not.toContain(STREAM_META.author.question);
    expect(html).not.toContain(STREAM_META.author.effect);
  });
  it("근거 — 사람 말 한 줄(이전 값 · 시도한 달) · 까닭 · 검증기가 찾은 곳(외부 링크 · 문장 · 날짜) · 저자 페이지", () => {
    expect(html).toContain("지금 소속을 출처로 확인하지 못함 · 이전 값 OpenAI · 2026년 11월 시도");
    expect(html).toContain("페이지에서 그 문장을 찾지 못함");
    expect(html).toContain('href="https://noamshazeer.com/" target="_blank"');
    expect(html).toContain("In 2024 I returned to Google");
    expect(html).toContain("2024년 8월 기준");
    expect(html).toContain(`href="/authors/noam-shazeer?from=%2Finbox%3Fstream%3Dauthor"`);
    // 내부 용어 없음
    for (const term of ["awaiting", "author_verify", "affiliationCheck", "observation", "관찰"]) expect(html).not.toContain(term);
  });
  it("출처 넣기 칸 셋은 검증기 제안으로 미리 채운다", () => {
    expect(html).toContain('aria-label="소속"');
    expect(html).toContain('value="Google"');
    expect(html).toContain('value="https://noamshazeer.com/"');
    expect(html).toContain('value="In 2024 I returned to Google"');
    expect(html).toContain("확인하고 적기");
  });
  it("행동 셋 — 출처 넣기(강조 · 되돌릴 수 없음) · 모름으로 두기(되돌릴 수 있다) · 다시 찾기(되돌릴 수 없음)", () => {
    expect(html).toMatch(/border:1px solid var\(--accent-gold\)[^>]*>출처 넣기<\/button><span[^>]*>되돌릴 수 없음/);
    expect(html).toMatch(/<button[^>]*>모름으로 두기<\/button><\/span>/);
    expect(html).toMatch(/<button[^>]*>다시 찾기<\/button><span[^>]*>되돌릴 수 없음/);
  });
  it("한 줄 문구의 갈래 — 지금 값이 남아 있으면 지금 값 · 같은 값이면 이전 값을 겹쳐 적지 않는다 · 날짜 꼴", () => {
    expect(affiliationStatusLine({ current: "Lab Q", previous: "Lab Q", atMonth: null })).toBe("지금 소속을 출처로 확인하지 못함 · 지금 값 Lab Q");
    expect(affiliationStatusLine({ current: "Lab Q", previous: "OpenAI", atMonth: "2026년 1월" }))
      .toBe("지금 소속을 출처로 확인하지 못함 · 지금 값 Lab Q · 이전 값 OpenAI · 2026년 1월 시도");
    expect([asOfText("2024"), asOfText("2024-08"), asOfText("2024-08-05"), asOfText(null)]).toEqual(["2024년 기준", "2024년 8월 기준", "2024년 8월 5일 기준", null]);
  });
});

describe("InboxStage — 규칙에 걸려 남긴 제안(2026-11-24 — 저자 스펙 §16.2)", () => {
  const base: AuthorAffiliationItem = {
    kind: "affiliation", authorId: "00000000-0000-4000-8000-000000000004", slug: "i-sutskever", name: "Ilya Sutskever",
    pageHref: "/authors/i-sutskever", libraryCount: 7, current: null, reason: "검증기가 낸 문장에 기관 이름이 없음",
    proposed: { name: "Safe Superintelligence Inc.", url: "https://ssi.inc/updates", quote: "I will be CEO of SSI", asOf: null },
    previous: "Safe Superintelligence Inc.", at: "2026-11-16T15:00:16.606Z", atMonth: "2026년 11월",
  };
  it("🔴 까닭 · 검증기가 찾은 곳(페이지 링크 · 문장) · 출처 넣기 세 칸을 그 제안으로 미리 채운다 — 맞으면 [확인하고 적기] 한 번", () => {
    const html = render(<InboxStage stream="author" items={[base]} />);
    expect(html).toContain("확인하지 못한 까닭 </span>검증기가 낸 문장에 기관 이름이 없음");
    expect(html).toContain('href="https://ssi.inc/updates" target="_blank"');
    expect(html).toContain("I will be CEO of SSI");
    expect(html).toContain('value="Safe Superintelligence Inc."');
    expect(html).toContain('value="https://ssi.inc/updates"');
    expect(html).toContain('value="I will be CEO of SSI"');
    expect(html).toContain("확인하고 적기");
  });
  it("빈 칸이 있는 제안 — 문장이 없으면 따옴표 칸을 그리지 않고 · 주소가 없으면 링크 없이 이름만 · 미리 채우기는 있는 칸만(이름이 없으면 이전 값)", () => {
    const noQuote = render(<InboxStage stream="author" items={[{ ...base, reason: "검증기가 그 페이지의 문장을 내지 않음", proposed: { ...base.proposed!, quote: "" } }]} />);
    expect(noQuote).not.toContain("<q");
    expect(noQuote).toContain('href="https://ssi.inc/updates" target="_blank"');
    const noUrl = render(<InboxStage stream="author" items={[{ ...base, proposed: { name: "Windfall Trust", url: "", quote: "Advisor", asOf: null } }]} />);
    expect(noUrl).toContain("Windfall Trust");
    expect(noUrl).not.toContain('target="_blank"');
    expect(noUrl).not.toContain("Windfall Trust · ");
    const noName = render(<InboxStage stream="author" items={[{ ...base, proposed: { name: "", url: "https://ssi.inc/updates", quote: "", asOf: null } }]} />);
    expect(noName).toContain('value="Safe Superintelligence Inc."'); // 이름 칸은 이전 값으로
    // 링크로 그릴 수 없는 주소는 링크가 되지 않는다(원장은 쓸 때 걸렀다 — 화면에서 한 번 더)
    const odd = render(<InboxStage stream="author" items={[{ ...base, proposed: { ...base.proposed!, url: "javascript:alert(1)" } }]} />);
    expect(odd).not.toContain('href="javascript:');
  });
});


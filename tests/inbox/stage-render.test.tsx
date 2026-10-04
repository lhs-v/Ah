/**
 * 인박스 무대 + 인용 흐름 카드 정적 렌더(스펙 §3 · §2 citation 행).
 *   ① 질문 · "i / N" · 근거(발췌 ↔ 서재 서지 · 매칭 칩) · 행동(숫자 키, 강조는 1번만) · "판단하면" 줄 · 최근 결정 줄
 *   ② 중요도 카드는 질문·행동이 다르고 "선택" 꼬리표 ③ 빈 흐름은 "진행할 목록 없음" + emptyNote
 *   ④ handoff·passthrough는 children을 감싸고 받는 키만 안내한다
 * 키·낙관 갱신은 순수 로직(tests/inbox/stage-logic.test.ts)이 핀한다 — 여기서는 DOM 이벤트를 돌리지 않는다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import InboxStage from "@/app/inbox/inbox-stage";
import type { CitationItem } from "@/inbox/load-citation";
import { STREAM_META } from "@/inbox/streams";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (el: React.ReactElement) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);

const base = {
  citedArxivId: "1706.03762", citedYear: "2017", citedFirstAuthor: "Ashish Vaswani", citedAuthorCount: 8, mentions: [] as string[],
};
const identity: CitationItem = {
  ...base, kind: "identity", citingId: "c1", citedId: "d1", citingTitle: "New LLM", citedTitle: "Attention Is All You Need",
  signals: { excerpt: "[2] A. Vaswani et al. Attention is all you need", matchEvidence: { surname: "Vaswani", year: 2017, titleTokensHit: 3, titleTokensTotal: 4 } },
};
const importance: CitationItem = {
  ...base, kind: "importance", citingId: "c2", citedId: "d2", citingTitle: "Other Paper", citedTitle: "Background Work",
  mentions: ["We follow prior work [3]."], signals: { mentionCount: 1, sections: ["intro"] },
};

describe("InboxStage — 인용 흐름 카드", () => {
  const html = render(<InboxStage stream="citation" from={null} mode="cards" items={[identity, importance]} />);

  it("질문 · i / N · 판단하면 줄", () => {
    expect(html).toContain(STREAM_META.citation.question);
    expect(html).toContain("1 / 2");
    expect(html).toContain(STREAM_META.citation.effect);
  });
  it("근거: 발췌의 매칭 성 강조 · 서재 서지 · 매칭 칩 · 링크는 인박스를 복귀처로", () => {
    expect(html).toContain("PDF 참고문헌 발췌");
    expect(html).toMatch(/<strong[^>]*>Vaswani<\/strong>/);
    expect(html).toContain("Ashish Vaswani 외 7");
    expect(html).toContain("2017(arXiv 기준)");
    expect(html).toContain("제목 토큰 3/4");
    expect(html).toContain(`href="/papers/c1?from=%2Finbox%3Fstream%3Dcitation"`);
  });
  it("행동: 숫자 키 1 맞다 · 2 아니다, 강조는 1번만 · 건너뛰기", () => {
    expect(html).toMatch(/<kbd[^>]*>1<\/kbd>맞다/);
    expect(html).toMatch(/<kbd[^>]*>2<\/kbd>아니다/);
    expect(html.match(/border:1px solid var\(--accent-gold\)/g)).toHaveLength(1);
    expect(html).toMatch(/건너뛰기 <kbd/); // 건너뛰기 버튼(키 안내 줄은 "</kbd> 건너뛰기")
    expect(html).not.toContain("되돌릴 수 없음"); // 인용 판정은 되돌릴 수 있다
  });
  it("최근 결정 줄과 키 안내", () => {
    expect(html).toContain("최근 결정");
    expect(html).toContain("아직 없음");
    expect(html).toMatch(/<kbd[^>]*>u<\/kbd> 되돌리기/);
  });
});

describe("InboxStage — 중요도 카드(선택)", () => {
  const html = render(<InboxStage stream="citation" from={null} mode="cards" items={[importance]} />);
  it("질문·꼬리표·행동이 다르다", () => {
    expect(html).toContain("이 인용은 하중인가 명목인가?");
    expect(html).toContain("선택(대기 수에 넣지 않음)");
    expect(html).toMatch(/<kbd[^>]*>1<\/kbd>load\(하중\)/);
    expect(html).toMatch(/<kbd[^>]*>2<\/kbd>nominal\(명목\)/);
    expect(html).toContain("We follow prior work [3].");
    expect(html).not.toMatch(/건너뛰기 <kbd/); // 한 장뿐이면 건너뛰기 버튼이 없다
  });
});

describe("InboxStage — 빈 상태·감싸기", () => {
  it("빈 흐름은 진행할 목록 없음 + emptyNote", () => {
    const html = render(<InboxStage stream="citation" from={null} mode="cards" items={[]} />);
    expect(html).toContain("진행할 목록 없음");
    expect(html).toContain(STREAM_META.citation.emptyNote);
    expect(html).not.toContain(" / ");
  });
  it("handoff는 흐름·나가기 키만, passthrough는 흐름 키만 안내하고 children을 그대로 싣는다", () => {
    const h = render(<InboxStage stream="venue" from={null} mode="handoff"><p>안내</p></InboxStage>);
    expect(h).toContain("<p>안내</p>");
    expect(h).toContain("Esc");
    expect(h).not.toContain("되돌리기");
    const p = render(<InboxStage stream="repair" from={null} mode="passthrough"><p>여정</p></InboxStage>);
    expect(p).toContain("<p>여정</p>");
    expect(p).not.toContain("Esc");
  });
});

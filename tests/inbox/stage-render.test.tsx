/**
 * 인박스 무대 + 인용 흐름 카드 정적 렌더(스펙 §3 · §2 citation 행).
 *   ① 질문 · "i / N" · 근거(발췌 ↔ 서재 서지 · 매칭 칩) · 행동(숫자 키, 강조는 1번만) · "판단하면" 줄 · 최근 결정 줄
 *   ② 중요도 카드는 질문·행동이 다르고 "선택" 꼬리표 ③ 빈 흐름은 "진행할 목록 없음" + emptyNote
 * 키·낙관 갱신은 순수 로직(tests/inbox/stage-logic.test.ts)이 핀한다 — 여기서는 DOM 이벤트를 돌리지 않는다.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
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
  const html = render(<InboxStage stream="citation" from={null} items={[identity, importance]} />);

  it("질문 · i / N · 판단하면 줄", () => {
    expect(html).toContain(STREAM_META.citation.question);
    expect(html).toContain("1 / 1"); // 중요도(선택) 카드는 N에 들지 않는다 — 레일 수(pending)와 같은 말
    expect(html).not.toContain("1 / 2");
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
  it("행동: 숫자 키 1 맞다 · 2 아니다, 강조는 1번만 · 이전/다음(강조 아님)", () => {
    expect(html).toMatch(/<kbd[^>]*>1<\/kbd>맞다/);
    expect(html).toMatch(/<kbd[^>]*>2<\/kbd>아니다/);
    expect(html.match(/border:1px solid var\(--accent-gold\)/g)).toHaveLength(1);
    expect(html).toMatch(/<button[^>]*>← 이전<\/button><button[^>]*>다음 →<\/button>/);
    expect(html).not.toContain("건너뛰기");
    expect(html).not.toContain("되돌릴 수 없음"); // 인용 판정은 되돌릴 수 있다
  });
  it("행동 줄은 카드 id로 다시 그리고 누른 버튼의 포커스를 놓는다(F1 — 포커스가 남으면 다음 카드에서 Enter·Space가 그 행동을 누른다)", () => {
    expect(html).toContain('data-stage-actions="c1|d1"');
    const src = fs.readFileSync(path.join(process.cwd(), "src/app/inbox/inbox-stage.tsx"), "utf8");
    expect(src).toContain("<div key={`actions:${stream}:${cur!.id}`} data-stage-actions=");
    // 근거와 행동 줄은 형제다 — key가 같으면 React가 중복 key로 옛 근거를 붙들어, 흐름·카드를 바꿔도 본문이 안 바뀐다(10-04 버그).
    expect(src).toContain("<Evidence key={`evidence:${stream}:${cur!.id}`}");
    expect(src).not.toMatch(/key=\{cur!\.id\}/);
    expect(src).toContain("onClick={(e) => { e.currentTarget.blur(); trigger(a); }}");
  });
  it("최근 결정 줄과 키 안내", () => {
    expect(html).toContain("최근 결정");
    expect(html).toContain("아직 없음");
    expect(html).toMatch(/<kbd[^>]*>u<\/kbd> 되돌리기/);
  });
});

describe("InboxStage — 중요도 카드(선택)", () => {
  const html = render(<InboxStage stream="citation" from={null} items={[importance]} />);
  it("질문·꼬리표·행동이 다르다", () => {
    expect(html).toContain("이 인용은 하중인가 명목인가?");
    expect(html).toContain("선택(대기 수에 넣지 않음)");
    expect(html).toContain("선택 1 / 1");
    expect(html).toMatch(/<kbd[^>]*>1<\/kbd>load\(하중\)/);
    expect(html).toMatch(/<kbd[^>]*>2<\/kbd>nominal\(명목\)/);
    expect(html).toContain("We follow prior work [3].");
    expect(html).not.toContain("← 이전"); // 한 장뿐이면 이전/다음 버튼이 없다
    expect(html).not.toContain("다음 →");
  });
  it("대기 0건 ∧ 선택 카드만: 카드 위에 '진행할 목록 없음'(대기 기준 — 레일과 같은 말)을 먼저, 그 아래 선택 카드", () => {
    const empty = html.indexOf("진행할 목록 없음");
    expect(empty).toBeGreaterThanOrEqual(0);
    expect(empty).toBeLessThan(html.indexOf("이 인용은 하중인가 명목인가?"));
  });
  it("대기 카드가 있으면 그 줄은 없다", () => {
    expect(render(<InboxStage stream="citation" from={null} items={[identity, importance]} />)).not.toContain("진행할 목록 없음");
  });
  it("출처 scope=arxiv(선택 목록이 따로인 흐름)는 지금 모양 그대로 — 그 줄을 무대가 더하지 않는다", () => {
    const arxiv = {
      paperId: "p1", title: "Only arXiv", venueText: null, pubYear: 2024, scope: "arxiv", suggestions: [], allVenues: [],
    };
    expect(render(<InboxStage stream="venue" from={null} items={[arxiv]} />)).not.toContain("진행할 목록 없음");
  });
});

describe("InboxStage — 키 안내", () => {
  it("Enter는 되돌릴 수 있을 때만 1번", () => {
    expect(render(<InboxStage stream="citation" from={null} items={[identity]} />)).toMatch(/<kbd[^>]*>Enter<\/kbd> 1번\(되돌릴 수 있을 때\)/);
  });
});

describe("InboxStage — 빈 상태", () => {
  it("빈 흐름은 진행할 목록 없음 + emptyNote", () => {
    const html = render(<InboxStage stream="citation" from={null} items={[]} />);
    expect(html).toContain("진행할 목록 없음");
    expect(html).toContain(STREAM_META.citation.emptyNote);
    expect(html).not.toContain(" / ");
  });
});

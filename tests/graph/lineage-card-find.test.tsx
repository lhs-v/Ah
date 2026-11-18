/**
 * 별 카드의 찾기 맥락 줄 · 앵커 맞춤 한 줄(지도 보기 구조 2026-11-18 §4.3·§4.4) — 정적 렌더(LineageCard 표시층).
 * 별은 언제나 논문 카드다 — 찾기가 켜져 있으면 맨 위 한 줄 + ‹ ›, 두 앵커 사이 별이면 제목 아래 한 줄.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LineageCard, type CardContext } from "@/app/graph/lineage-card";

const node = { id: "p-gpt3", title: "Language Models are Few-Shot Learners", hue: "#6f9dff" };
const noop = () => {};
const ctx = (over: Partial<CardContext> = {}): CardContext => ({
  lead: "이 별의 OpenAI 저자 · Tom B. Brown 외 30명", count: "OpenAI 별 15개 중 5번째", onPrev: noop, onNext: noop, hidden: null, ...over,
});

describe("LineageCard — 찾기 맥락 줄", () => {
  it("찾기가 켜져 있으면 제목보다 먼저 한 줄 — 앞말 · 몇 번째 + ‹ ›(이전·다음 별)", () => {
    const html = renderToStaticMarkup(<LineageCard node={node} extra={null} onClose={noop} context={ctx()} />);
    expect(html).toContain("data-find-context");
    expect(html).toContain("이 별의 OpenAI 저자 · Tom B. Brown 외 30명");
    expect(html).toContain("OpenAI 별 15개 중 5번째");
    expect(html).toContain('aria-label="찾은 별 중 이전 별"');
    expect(html).toContain('aria-label="찾은 별 중 다음 별"');
    expect(html.indexOf("data-find-context")).toBeLessThan(html.indexOf(node.title)); // 맨 위
  });

  it("찾기가 없으면 줄이 없다 · 숨긴 관계선이 있으면 그 수와 `모두 보기`/`다시 숨기기`", () => {
    expect(renderToStaticMarkup(<LineageCard node={node} extra={null} onClose={noop} />)).not.toContain("data-find-context");
    const hidden = renderToStaticMarkup(
      <LineageCard node={node} extra={null} onClose={noop} context={ctx({ hidden: { text: "찾은 별 밖으로 이어진 인용 38개는 지도에서 숨겼습니다", shown: false, onToggle: noop } })} />,
    );
    expect(hidden).toContain("찾은 별 밖으로 이어진 인용 38개는 지도에서 숨겼습니다");
    expect(hidden).toContain(">모두 보기<");
    const shown = renderToStaticMarkup(
      <LineageCard node={node} extra={null} onClose={noop} context={ctx({ hidden: { text: "찾은 별 밖으로 이어진 인용 38개도 보입니다", shown: true, onToggle: noop } })} />,
    );
    expect(shown).toContain(">다시 숨기기<");
  });

  it("폴드 시트 peek에서도 맥락 줄은 남는다 — 한 줄(앞말은 half부터) · ‹ ›는 누르는 높이 44(보이는 크기는 글 줄)", () => {
    const peek = renderToStaticMarkup(<LineageCard variant="sheet" sheetStage="peek" node={node} extra={null} onClose={noop} context={ctx()} />);
    expect(peek).toContain("OpenAI 별 15개 중 5번째");
    expect(peek).not.toContain("Tom B. Brown 외 30명");
    expect(peek).toContain("height:44px");
    const half = renderToStaticMarkup(<LineageCard variant="sheet" sheetStage="half" node={node} extra={null} onClose={noop} context={ctx()} />);
    expect(half).toContain("이 별의 OpenAI 저자 · Tom B. Brown 외 30명");
  });
});

describe("LineageCard — 앵커 맞춤 한 줄(군집 탭에서 옮겨 옴)", () => {
  it("두 앵커 사이 별이면 제목 아래 한 줄 · 없으면 줄 없음", () => {
    const html = renderToStaticMarkup(<LineageCard node={node} extra={null} onClose={noop} fitLine="두 앵커 사이: Agents · Agent Memory" />);
    expect(html).toContain("data-anchor-fit");
    expect(html).toContain("두 앵커 사이: Agents · Agent Memory");
    expect(html.indexOf(node.title)).toBeLessThan(html.indexOf("두 앵커 사이"));
    expect(renderToStaticMarkup(<LineageCard node={node} extra={null} onClose={noop} />)).not.toContain("data-anchor-fit");
  });
});

/** AnchorLegendView 정적 렌더(앵커 묶음 §3 /graph 범례) — 상태만 받는 표시층이라 router·fetch 없음. */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AnchorLegendView } from "@/app/graph/anchor-legend";
import { anchorErrorText, type AnchorsState } from "@/app/anchor-ui";

const noop = () => {};
const render = (state: AnchorsState) => renderToStaticMarkup(
  <AnchorLegendView state={state} busy={false} msg={null} onMove={noop} onRemove={noop} onPromote={noop} />,
);
const stat = (id: string, name: string, position: number, over: Partial<AnchorsState["anchors"][number]> = {}) =>
  ({ id, name, slug: name.toLowerCase(), kind: "task" as const, position, hue: "#6f9dff", count: 10, ambiguous: 0, noMaterial: false, ...over });
const proposal = { kind: "method" as const, entityId: "m1", name: "Chain of Thought", slug: "cot", residualCount: 4, linkedCount: 6 };
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;

describe("AnchorLegendView", () => {
  it("앵커 0 — 안내 한 줄 + 제안 [올리기](엔티티 링크)", () => {
    const html = render({ anchors: [], overlaps: [], proposals: [proposal], residualCount: 96, paperCount: 96 });
    expect(html).toContain("앵커를 정하세요");
    expect(html).toContain("앵커 0/6");
    expect(html).toContain('href="/concepts/cot?from=%2Fgraph"');
    expect(html).toContain("Chain of Thought");
    expect(html).toContain(">올리기<");
  });

  it("머리 — '앵커 관리 →' 링크(/anchors, ?from=지도)", () => {
    const html = render({ anchors: [], overlaps: [], proposals: [], residualCount: 96, paperCount: 96 });
    expect(html).toContain('href="/anchors?from=%2Fgraph"');
    expect(html).toContain("앵커 관리 →");
  });

  it("행 = 색견본·이름(엔티티 링크)·편수·애매 · 첫 행 ▲·끝 행 ▼ 비활성 · 재료 없음 · 겹침 경고", () => {
    const html = render({
      anchors: [stat("a", "Reasoning", 0, { ambiguous: 3 }), stat("b", "Agents", 1, { noMaterial: true, count: 0 })],
      overlaps: [{ a: "a", b: "b", sim: 0.9 }], proposals: [], residualCount: 6, paperCount: 96,
    });
    expect(html).toContain('href="/tasks/reasoning?from=%2Fgraph"');
    expect(html).toContain("10편");
    expect(html).toContain("애매 3");
    expect(html).toContain('href="/tasks/agents?from=%2Fgraph"'); // 재료 0이어도 엔티티는 살아 있다 — 링크 유지
    expect(html).toContain("재료 없음");
    expect(html).toContain("Reasoning과 Agents는 거의 같은 주제입니다");
    expect(html).toContain("두 앵커 중심의 닮음 0.90"); // 수는 title로
    expect(html).toContain("색 순서 — ▲▼로 색을 바꿉니다"); // ▲▼ 목록 머리(하늘의 자리 순서와 다르다)
    expect(count(html, /aria-label="위로" disabled/g)).toBe(1);
    expect(count(html, /aria-label="아래로" disabled/g)).toBe(1);
  });

  it("대상이 사라진 앵커(slug '') — 링크·순서 버튼 없이 [삭제된 개념]과 [내리기]만(M21)", () => {
    const html = render({
      anchors: [stat("c", "(삭제된 개념)", 0, { kind: "method", slug: "", noMaterial: true, count: 0 })],
      overlaps: [], proposals: [], residualCount: 96, paperCount: 96,
    });
    expect(html).toContain("[삭제된 개념]");
    expect(html).toContain(">내리기<");
    expect(html.replace(/<a href="\/anchors[^"]*"[^>]*>앵커 관리 →<\/a>/, "")).not.toContain("href="); // 머리의 관리 링크 말고는 링크 없음
    expect(html).not.toContain('aria-label="위로"');
    expect(html).not.toContain("0편");
  });

  it("변경 실패 경로 — 오류 문구(mismatch 한글)와 재조회된 목록이 함께 보인다", () => {
    const state: AnchorsState = { anchors: [stat("a", "Reasoning", 0)], overlaps: [], proposals: [], residualCount: 6, paperCount: 96 };
    const html = renderToStaticMarkup(
      <AnchorLegendView state={state} busy={false} msg={anchorErrorText("mismatch")} onMove={noop} onRemove={noop} onPromote={noop} />,
    );
    expect(html).toContain("앵커 목록이 다른 곳에서 바뀌었습니다 — 새로 읽어 다시 시도하세요");
    expect(html).toContain('href="/tasks/reasoning?from=%2Fgraph"');
    expect(html).not.toContain(">mismatch<");
  });
});

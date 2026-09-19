/**
 * 다음 행동 CTA의 **요소 선택** 정적 렌더(entity-lane-chips-render.test.tsx와 같은 기법).
 *
 * 잡는 계약(리뷰 라운드 2): 노트 단계는 같은 라우트 안의 **탭 전환**이라 링크로는 닿지 않는다 —
 * 다음 행동은 탭 바 위 헤더(모든 탭 공통)에 있고 노트 절은 개요 탭 패널 안에만 렌더되므로,
 * `#note-sec-…` 링크는 개요 밖 탭에서 리마운트도 대상 요소도 없이 조용히 무동작이 된다.
 * 그래서 anchor가 붙은 단계만 <button>(revealNoteSection 브리지 호출)으로 서야 한다.
 * 순수 규칙(paper-next-action.test.ts)만 핀되면 이 분기가 링크로 되돌아가도 전량 초록이다.
 *
 * ⚠ onClick이 브리지를 부르는지는 여기서 못 잡는다 — renderToStaticMarkup은 이벤트를 붙이지도
 * 실행하지도 않고, 저장소에 jsdom 환경이 없다(vitest.config.ts environment: "node").
 * 잡는 것은 "어떤 요소로 서는가"까지다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import PaperNextAction from "@/app/papers/[id]/paper-next-action";
import { getPaperNextAction, type PaperNextActionInput } from "@/insights/paper-next-action";

const base: Omit<PaperNextActionInput, "readingProgress"> = {
  paperId: "paper-1",
  paperStatus: "ready",
  pdfPath: "/papers/paper-1.pdf",
  metaSource: "arxiv_id",
  metaConfirmedAt: null,
  triageConfirmedAt: new Date("2026-09-19T00:00:00Z"),
  highlightCount: 0,
  hasNoteSummary: false,
  pendingSuggestionCount: 0,
  from: "/library",
};

const render = (over: Partial<PaperNextActionInput>) => {
  const input = { ...base, readingProgress: null, ...over };
  return renderToStaticMarkup(<PaperNextAction base={input} initialAction={getPaperNextAction(input)} />);
};

describe("PaperNextAction — CTA 요소", () => {
  it("노트 단계는 링크가 아니라 버튼으로 선다(해시 링크는 탭 밖에서 무동작)", () => {
    const html = render({ hasNoteSummary: true });
    expect(html).toContain("정리 노트 보기");
    expect(html).toContain("<button");
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("note-sec-"); // 해시로 닿으려 하지 않는다
    // 라운드 3: 버튼 리셋이 CTA 타이포를 먹지 않는다 — `font:inherit` 단축 속성은 뒤에 오면
    // font-size·font-weight를 되돌려 노트 CTA만 작아진다. fontFamily로 좁히고 순서도 앞이어야 한다.
    const style = /<button[^>]*style="([^"]*)"/.exec(html)?.[1] ?? "";
    expect(style).toContain("font-size:12px");
    expect(style).toContain("font-weight:700");
    expect(style).not.toMatch(/font:[^;]*inherit/);
    expect(style.indexOf("font-family:inherit")).toBeLessThan(style.indexOf("font-size:12px"));
  });

  it("링크로 닿는 단계는 그대로 <a>다", () => {
    const review = render({ highlightCount: 1 });
    expect(review).toContain("<a ");
    expect(review).not.toContain("<button");
    expect(review).toContain("/review?paper=paper-1");

    const explore = render({});
    expect(explore).toContain("<a ");
    expect(explore).not.toContain("<button");
  });
});

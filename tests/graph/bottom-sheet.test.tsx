/**
 * 폴드 아래 시트(지도 UX 스펙 2026-10-23 §3.3 — src/app/graph/bottom-sheet.tsx) + 계보 카드 sheet variant.
 *   3단 높이(peek = 손잡이 + 표 행 3 · half 50% · full 90%) · 비모달 영역 렌더 · peek 한 줄의 버튼 둘(`이 별로 →`·`논문 열기 →`,
 *   `이 세션 짚기`는 half 이상) · half 관계 상위 5 · side 카드는 sheet 문법을 쓰지 않는다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BottomSheet, sheetHeight } from "@/app/graph/bottom-sheet";
import { LineageCard, shownRelationCount, SHEET_HALF_RELATIONS, type CardEntry } from "@/app/graph/lineage-card";
import { SHEET_FULL_PCT, SHEET_HALF_PCT, SHEET_HANDLE_H, TABLE_ROW_H } from "@/app/home/home-scale";

describe("sheetHeight — 3단", () => {
  it("peek = 손잡이 띠 + 표 행 3줄(지도 높이와 무관)", () => {
    expect(sheetHeight("peek", 1000)).toBe(SHEET_HANDLE_H + TABLE_ROW_H * 3);
    expect(sheetHeight("peek", 400)).toBe(sheetHeight("peek", 1000));
  });
  it("half 50% · full 90%(full도 위 10%는 지도가 보인다) — 폴드 펼침 실측 높이 기준", () => {
    expect([SHEET_HALF_PCT, SHEET_FULL_PCT]).toEqual([50, 90]);
    expect(sheetHeight("half", 1000)).toBe(500);
    expect(sheetHeight("full", 1000)).toBe(900);
    expect(sheetHeight("peek", 1000)).toBeLessThan(sheetHeight("half", 1000));
  });
});

describe("BottomSheet 렌더", () => {
  it("열림: 이름 붙은 비모달 영역(dialog 아님) + 손잡이 + 내용", () => {
    const html = renderToStaticMarkup(
      <BottomSheet open stage="peek" onStage={() => {}} onClose={() => {}} reduced={false} label="논문 카드"><p>내용</p></BottomSheet>,
    );
    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="논문 카드"');
    expect(html).not.toContain("dialog");
    expect(html).toContain("시트 높이 — 끌거나 누르기");
    expect(html).toContain("<p>내용</p>");
  });
  it("닫힘으로 시작하면 아무것도 그리지 않는다", () => {
    expect(renderToStaticMarkup(
      <BottomSheet open={false} stage="peek" onStage={() => {}} onClose={() => {}} reduced label="x"><p>내용</p></BottomSheet>,
    )).toBe("");
  });
});

describe("LineageCard variant=\"sheet\"", () => {
  const node = { id: "p1", title: "Attention Is All You Need", hue: "#6f9dff" };
  const entry: CardEntry = { sessionId: "s3", kind: "chat", label: "트랜스포머의 뿌리", day: "2026-10-22", revisits: 1 };
  const card = (stage: "peek" | "half" | "full") => renderToStaticMarkup(
    <LineageCard
      variant="sheet" sheetStage={stage} node={node} extra={null} onClose={() => {}}
      entry={entry} onPickSession={() => {}} onCenterSelf={() => {}} onCenterItem={() => {}}
    />,
  );

  it("peek: 한 줄 — 들어온 때 + 버튼 둘(`이 별로 →`·`논문 열기 →`), `이 세션 짚기`·관계 절 없음", () => {
    const html = card("peek");
    expect(html).toContain("들어온 때 2026-10-22");
    expect(html).toContain("이 별로 →");
    expect(html).toContain("논문 열기 →");
    expect(html.match(/이 별로 →|논문 열기 →/g)).toHaveLength(2);
    expect(html).not.toContain("이 세션 짚기");
    expect(html).not.toContain("관계");
  });
  it("half: `이 세션 짚기`가 나오고 관계 절이 열린다(목록은 불러오는 중)", () => {
    const html = card("half");
    expect(html).toContain("이 세션 짚기");
    expect(html).toContain("관계");
  });
  it("관계 수 — peek 0 · half 상위 5 고정 · full·side는 점진 확장 수", () => {
    expect(SHEET_HALF_RELATIONS).toBe(5);
    expect(shownRelationCount(12, "peek", 5)).toBe(0);
    expect(shownRelationCount(12, "half", 15)).toBe(5);
    expect(shownRelationCount(3, "half", 5)).toBe(3);
    expect(shownRelationCount(12, "full", 10)).toBe(10);
  });
  it("side(데스크톱)는 `이 별로 →`를 그리지 않는다 — 시트 전용 문법", () => {
    const html = renderToStaticMarkup(<LineageCard node={node} extra={null} onClose={() => {}} entry={entry} onPickSession={() => {}} />);
    expect(html).not.toContain("이 별로 →");
    expect(html).toContain("이 세션 짚기");
  });
});

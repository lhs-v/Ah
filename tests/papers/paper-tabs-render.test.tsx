/**
 * 논문 탭 바로 가기(2026-11-26 — 인용 맥락 쓰임 점검 ③): `/papers/<id>?tab=citedBy`가 첫 그림부터 그 탭을 연다(서버 그림 = 수화 첫 그림 —
 * useState 초기값). 홈 "남들은 어떻게 쓰나" 카드가 이 주소로 온다(collectors/reading.ts paperTabHref).
 * ⚠ 탭을 누를 때 주소를 바꾸는 것(replaceState)과 탭 열람 계수(VisitBeacon tab)는 effect·이벤트라 정적 렌더로는 못 잡는다(저장소에 jsdom이 없다 —
 *   vitest environment node). 잡는 것은 첫 그림과 배선(소스 구조)까지다.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import PaperTabs from "@/app/papers/[id]/paper-tabs";
import type { PaperTab } from "@/papers/tabs";

const render = (initialTab: PaperTab) => renderToStaticMarkup(
  <PaperTabs
    initialTab={initialTab}
    referenceCount={4}
    citedByCount={3}
    highlightCount={0}
    header={<div>HEADER</div>}
    overview={<div>OVERVIEW-PANEL</div>}
    relations={<div>RELATIONS-PANEL</div>}
    references={<div>REFERENCES-PANEL</div>}
    citedBy={<div>CITED-BY-PANEL</div>}
    highlights={<div>HIGHLIGHTS-PANEL</div>}
    exportData={{ paperId: "00000000-0000-4000-8000-000000000001", paperTitle: "P", initialHighlights: [], initialAnswers: [] }}
  />,
);

describe("논문 탭 — ?tab= 첫 그림", () => {
  it("initialTab = citedBy → 피인용 패널 · 그 탭이 선택됨", () => {
    const html = render("citedBy");
    expect(html).toContain("CITED-BY-PANEL");
    expect(html).not.toContain("OVERVIEW-PANEL");
    expect(html).toMatch(/aria-selected="true"[^>]*>피인용 문맥 3</);
    expect(html).toContain("HEADER"); // 탭 바 위 헤더는 어느 탭에서도
  });

  it("initialTab = overview(주소에 tab 없음) → 개요", () => {
    const html = render("overview");
    expect(html).toContain("OVERVIEW-PANEL");
    expect(html).not.toContain("CITED-BY-PANEL");
    expect(html).toMatch(/aria-selected="true"[^>]*>개요</);
  });
});

describe("배선(소스 구조)", () => {
  const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");
  it("page.tsx가 ?tab=을 탭 어휘로 읽어 넘긴다", () => {
    expect(read("src/app/papers/[id]/page.tsx")).toContain("initialTab={parsePaperTab(searchParams.tab)}");
  });
  it("탭 바 — 탭 어휘 한 벌(@/papers/tabs) · 탭을 바꾸면 주소의 tab만 바꾼다(replaceState — 기록을 쌓지 않는다) · 보이는 탭을 2초 비콘으로 센다", () => {
    const src = read("src/app/papers/[id]/paper-tabs.tsx");
    expect(src).toContain('from "@/papers/tabs"');
    expect(src).not.toMatch(/type TabKey =/); // 탭 이름을 따로 두지 않는다
    expect(src).toContain("withPaperTab(");
    expect(src).toContain("window.history.replaceState(");
    expect(src).toContain('<VisitBeacon kind="paper" id={exportData.paperId} tab={active} />');
  });
  it("홈 인용 카드의 목적지는 피인용 탭", () => {
    expect(read("src/spotlight/collectors/reading.ts")).toContain('paperTabHref(r.paperId, "citedBy")');
  });
});

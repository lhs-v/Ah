/** 홈 상태 한 줄(audit A96 · 2026-10-02 홈 재설계 §5 요소 1 · 판정 R21·R31) — "논문 N편 · 이번 주 +M · 운영 상태 →", 13px --muted.
 *  "대기열 N" 합계는 없앴다: 합계는 무엇이 기다리는지 말하지 않는다 — 판단 대기 블록이 이름으로 말한다.
 *  /status 진입로(감사 A96)는 "운영 상태 →" 링크로 항상 남긴다(?from 없음). */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { HomeStatusLine } from "@/app/home/status-line";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (p: { total: number; weekNew: number }) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}><HomeStatusLine {...p} /></AppRouterContext.Provider>);

describe("HomeStatusLine", () => {
  it("논문 수와 이번 주 추가 + 운영 상태 링크 — 대기열 합계는 없다", () => {
    const html = render({ total: 120, weekNew: 3 });
    expect(html).toContain("논문 120편");
    expect(html).toContain("이번 주 +3");
    expect(html).not.toContain("대기열");
    expect(html).toContain('href="/status"');
    expect(html).toContain("운영 상태 →");
  });
  it("0인 항목은 생략한다 — 운영 상태 링크는 항상 남는다(/status 진입로)", () => {
    const html = render({ total: 5, weekNew: 0 });
    expect(html).not.toContain("이번 주");
    expect(html).toContain('href="/status"');
    expect(html).not.toContain("from=");
  });
  it("13px --muted — 정상일 때 조용하게(링크도 같은 색)", () => {
    const html = render({ total: 5, weekNew: 1 });
    expect(html).toContain("font-size:13px");
    expect(html).toContain("color:var(--muted)");
    expect(html).toMatch(/<a [^>]*style="color:inherit"/);
  });
});

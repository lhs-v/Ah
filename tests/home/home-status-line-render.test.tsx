/** 홈 상태 한 줄(audit A96 · B5 항목 3) — "대기열 N"이 /status 진입로다(전엔 클릭할 수 없는 텍스트). */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { HomeStatusLine } from "@/app/home/status-line";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (p: { total: number; weekNew: number; opsQueue: number }) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}><HomeStatusLine {...p} /></AppRouterContext.Provider>);

describe("HomeStatusLine", () => {
  it("대기열이 있으면 /status 링크로 선다", () => {
    const html = render({ total: 120, weekNew: 3, opsQueue: 7 });
    expect(html).toContain("논문 120편");
    expect(html).toContain("이번 주 +3");
    expect(html).toMatch(/<a [^>]*href="\/status"[^>]*>대기열 7<\/a>/);
  });
  it("0인 항목은 생략한다 — 대기열 0이면 링크도 없다", () => {
    const html = render({ total: 5, weekNew: 0, opsQueue: 0 });
    expect(html).not.toContain("이번 주");
    expect(html).not.toContain("대기열");
    expect(html).not.toContain("href=");
  });
});

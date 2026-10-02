/**
 * 스포트라이트 무대(2026-10-02 스펙 §4) — 서버 렌더(첫 화면) 계약만 본다. 타이머·가시성·기록은 effect라 여기서 돌지 않고,
 * 그 규칙은 tests/home/spotlight-rotation.test.ts가 핀한다(배선의 모양은 home-structure.test.ts가 소스로 본다).
 *   ① 첫 장 + 서재 소식이 한 덩어리(카드가 먼저) ② 목록은 첫 장의 행을 '지금'으로 ③ 서버 렌더는 회전 중(aria-live off)
 *   ④ 시각은 마운트 전이라 비어 있다 ⑤ 1장이면 회전 조작이 없다 ⑥ 덱·목록이 다 비면 아무것도 없다, 덱만 비면 목록만
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import SpotlightStage from "@/app/home/spotlight-stage";
import type { CardView } from "@/spotlight/types";
import { cardView } from "../helpers/spotlight-views";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (deck: CardView[], feed: CardView[]) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <SpotlightStage deck={deck} feed={feed} />
    </AppRouterContext.Provider>,
  );
const a = cardView({ id: "a", subject: "Alpha", href: "/papers/a" });
const b = cardView({ id: "b", subject: "Beta", href: "/papers/b" });
const c = cardView({ id: "c", subject: "Gamma", href: "/papers/c" });

describe("SpotlightStage — 첫 화면", () => {
  it("첫 장 + 서재 소식 한 덩어리, 카드가 먼저 · 서버 렌더는 회전 중", () => {
    const html = render([a, b, c], [b, a]);
    expect(html).toContain('aria-label="카드 1 / 3"');
    expect(html).toContain('aria-live="off"');
    expect(html).toContain('aria-label="자동 전환 멈춤"');
    expect(html.indexOf('aria-roledescription="slide"')).toBeLessThan(html.indexOf('<section aria-label="서재 소식"'));
  });

  it("캐러셀 표지는 카드만 감싼다 — region · roledescription carousel · 이름은 terms의 spotlight(리뷰 M12, APG)", () => {
    const html = render([a, b, c], [b, a]);
    // 바깥 래퍼(카드+목록)는 표지가 없다 — 목록 section("서재 소식")이 같은 이름의 영역 안에 겹쳐 들리지 않게.
    expect(html.match(/^<div[^>]*>/)?.[0]).not.toContain("role=");
    // 표지 div 안에는 slide 카드 하나뿐, 닫힌 뒤에 목록이 형제로 온다.
    expect(html).toMatch(
      /<div role="region" aria-roledescription="carousel" aria-label="서재 소식"[^>]*><section role="group" aria-roledescription="slide"[\s\S]*<\/section><\/div><section aria-label="서재 소식"/,
    );
    expect(html.match(/aria-roledescription="carousel"/g)).toHaveLength(1);
    expect(render([], [a])).not.toContain('aria-roledescription="carousel"');
  });

  it("목록은 지금 떠 있는 카드(첫 장)의 행을 표시한다", () => {
    const rows = render([a, b, c], [b, a]).split("<li").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).not.toContain("aria-current"); // Beta
    expect(rows[1]).toContain('aria-current="true"'); // Alpha = 첫 장
  });

  it("시각은 마운트 뒤에 채운다(하이드레이션 불일치 방지)", () => {
    expect(render([a, b], [a])).not.toContain("시간 전");
  });

  it("1장이면 회전 조작·진행 막대가 없다", () => {
    const html = render([a], [a]);
    expect(html).toContain('aria-label="카드 1 / 1"');
    expect(html).not.toContain("이전 카드");
    expect(html).not.toContain("data-spotlight-progress");
  });

  it("덱·목록이 다 비면 아무것도 없다 · 덱만 비면 목록만", () => {
    expect(render([], [])).toBe("");
    const listOnly = render([], [a]);
    expect(listOnly).toContain("서재 소식");
    expect(listOnly).not.toContain('aria-roledescription="slide"');
  });
});

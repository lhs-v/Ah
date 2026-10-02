/**
 * 스포트라이트 무대(2026-10-02 스펙 §4) — 서버 렌더(첫 화면) 계약만 본다. 타이머·가시성·기록은 effect라 여기서 돌지 않고,
 * 그 규칙은 tests/home/spotlight-rotation.test.ts가 핀한다(배선의 모양은 home-structure.test.ts가 소스로 본다).
 *   ① 첫 장 + 서재 소식이 한 덩어리(카드가 먼저) ② 목록 = 지금 덱을 재생 순서대로, 첫 장의 행을 '지금'으로(SP9)
 *   ③ 서버 렌더는 회전 중(aria-live off) · 멈춤/재생 버튼 없음 ④ 시각은 마운트 전이라 비어 있다 ⑤ 1장이면 회전 조작이 없다 ⑥ 덱이 비면 아무것도 없다
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import SpotlightStage from "@/app/home/spotlight-stage";
import type { CardView } from "@/spotlight/types";
import { cardView } from "../helpers/spotlight-views";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (deck: CardView[]) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <SpotlightStage deck={deck} />
    </AppRouterContext.Provider>,
  );
const a = cardView({ id: "a", subject: "Alpha", href: "/papers/a" });
const b = cardView({ id: "b", subject: "Beta", href: "/papers/b" });
const c = cardView({ id: "c", subject: "Gamma", href: "/papers/c" });

describe("SpotlightStage — 첫 화면", () => {
  it("첫 장 + 서재 소식 한 덩어리, 카드가 먼저 · 서버 렌더는 회전 중", () => {
    const html = render([a, b, c]);
    expect(html).toContain('aria-label="카드 1 / 3"');
    expect(html).toContain('aria-live="off"');
    // 조작은 이전 · 다음 · ⋯ — 멈춤/재생 버튼은 없다(hover·포커스로 멈춘다)
    expect(html).toContain('aria-label="이전 카드"');
    expect(html).not.toContain("자동 전환");
    expect(html.indexOf('aria-roledescription="slide"')).toBeLessThan(html.indexOf('<section aria-label="서재 소식"'));
  });

  it("캐러셀 표지는 카드만 감싼다 — region · roledescription carousel · 이름은 terms spotlight의 영문(목록 section과 다른 이름)", () => {
    const html = render([a, b, c]);
    // 바깥 래퍼(카드+목록)는 표지가 없다 — 목록 section("서재 소식")이 같은 이름의 영역 안에 겹쳐 들리지 않게.
    expect(html.match(/^<div[^>]*>/)?.[0]).not.toContain("role=");
    // 표지 div 안에는 slide 카드 하나뿐, 닫힌 뒤에 목록이 형제로 온다.
    expect(html).toMatch(
      /<div role="region" aria-roledescription="carousel" aria-label="Spotlight"[^>]*><section role="group" aria-roledescription="slide"[\s\S]*<\/section><\/div><section aria-label="서재 소식"/,
    );
    // 두 영역의 이름이 같으면 보조기기의 영역 목록에서 둘이 구별되지 않는다
    expect(html.match(/aria-label="서재 소식"/g)).toHaveLength(1);
    expect(html.match(/aria-roledescription="carousel"/g)).toHaveLength(1);
  });

  it("목록 = 지금 덱 전부를 재생 순서대로 · 지금 떠 있는 카드(첫 장)의 행을 표시한다(SP9 — 재생 목록)", () => {
    const html = render([a, b, c]);
    const list = html.slice(html.indexOf('<section aria-label="서재 소식"'));
    const rows = list.split("<li").slice(1);
    expect(rows).toHaveLength(3);
    expect(["Alpha", "Beta", "Gamma"].map((s) => list.indexOf(s))).toEqual(
      ["Alpha", "Beta", "Gamma"].map((s) => list.indexOf(s)).sort((x, y) => x - y),
    );
    expect(rows[0]).toContain('aria-current="true"'); // Alpha = 첫 장
    expect(rows[1]).not.toContain("aria-current");
    expect(rows[2]).not.toContain("aria-current");
  });

  it("시각은 마운트 뒤에 채운다(하이드레이션 불일치 방지)", () => {
    expect(render([a, b])).not.toContain("시간 전");
  });

  it("1장이면 회전 조작이 없다 · 진행 막대는 어느 경우에도 없다", () => {
    const html = render([a]);
    expect(html).toContain('aria-label="카드 1 / 1"');
    expect(html).not.toContain("이전 카드");
    expect(render([a, b, c])).not.toContain("data-spotlight-progress");
  });

  it("덱이 비면 아무것도 없다(목록 = 덱이라 목록만 남는 경로가 없다)", () => {
    expect(render([])).toBe("");
  });
});

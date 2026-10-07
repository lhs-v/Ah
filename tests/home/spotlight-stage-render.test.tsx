/**
 * 스포트라이트 무대(2026-10-02 스펙 §4 · 10-07 시안 C 두 덱) — 서버 렌더(첫 화면) 계약만 본다. 타이머·가시성·기록은 effect라 여기서 돌지 않고,
 * 그 규칙은 tests/home/spotlight-rotation.test.ts가 핀한다(배선의 모양은 home-structure.test.ts가 소스로 본다).
 *   ① 카드(읽을 거리 덱 첫 장) + 서재 소식(변화 덱) 한 덩어리(카드가 먼저) ② 목록 = news 그대로(deck이 아니다) · "지금" 표시 없음 · 첫 줄 강조
 *   ③ 서버 렌더는 회전 중(aria-live off) · 멈춤/재생 버튼 없음 ④ 시각은 마운트 전이라 비어 있다 ⑤ 1장이면 회전 조작이 없다
 *   ⑥ 읽을 거리 0장이면 목록만(표지 없음) · 소식 0장이면 카드만(목록 section 없음) · 둘 다 0이면 아무것도 없다
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import SpotlightStage from "@/app/home/spotlight-stage";
import type { CardView } from "@/spotlight/types";
import { cardView } from "../helpers/spotlight-views";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (deck: CardView[], news: CardView[]) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <SpotlightStage deck={deck} news={news} />
    </AppRouterContext.Provider>,
  );
/** 읽을 거리 카드(문장 본문) — 카드 자리의 덱. */
const reading = (id: string, subject: string) =>
  cardView({ id, subject, href: `/papers/${id}`, kind: "paper_claim", family: "reading", kindLabel: "핵심 주장", glyph: "❝", bodyStyle: "prose", payload: "요약 문장이다.", delta: null, reason: "“인용” · 원문 p.1" });
const r1 = reading("r1", "Reading One");
const r2 = reading("r2", "Reading Two");
const r3 = reading("r3", "Reading Three");
const a = cardView({ id: "a", subject: "Alpha", href: "/papers/a" });
const b = cardView({ id: "b", subject: "Beta", href: "/papers/b" });
const c = cardView({ id: "c", subject: "Gamma", href: "/papers/c" });
const listOf = (html: string) => html.slice(html.indexOf('<section aria-label="서재 소식"'));

describe("SpotlightStage — 첫 화면", () => {
  it("읽을 거리 첫 장 + 서재 소식 한 덩어리, 카드가 먼저 · 서버 렌더는 회전 중", () => {
    const html = render([r1, r2, r3], [a, b, c]);
    expect(html).toContain('aria-label="카드 1 / 3"');
    expect(html).toContain("Reading One");
    expect(html).toContain('aria-live="off"');
    // 조작은 이전 · 다음 · ⋯ — 멈춤/재생 버튼은 없다(hover·포커스로 멈춘다)
    expect(html).toContain('aria-label="이전 카드"');
    expect(html).not.toContain("자동 전환");
    expect(html.indexOf('aria-roledescription="slide"')).toBeLessThan(html.indexOf('<section aria-label="서재 소식"'));
  });

  it("캐러셀 표지는 카드만 감싼다 — region · roledescription carousel · 이름은 terms spotlight의 영문(목록 section과 다른 이름)", () => {
    const html = render([r1, r2, r3], [a, b, c]);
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

  it("목록 = 변화 덱(news) 그대로 — 읽을 거리 카드는 목록에 없고, '지금' 표시(aria-current) 없이 첫 줄만 강조(FS[1]·600)", () => {
    const html = render([r1, r2, r3], [a, b, c]);
    const list = listOf(html);
    const rows = list.split("<li").slice(1);
    expect(rows).toHaveLength(3);
    expect(["Alpha", "Beta", "Gamma"].map((s) => list.indexOf(s))).toEqual(
      ["Alpha", "Beta", "Gamma"].map((s) => list.indexOf(s)).sort((x, y) => x - y),
    );
    for (const s of ["Reading One", "Reading Two", "Reading Three"]) expect(list).not.toContain(s);
    expect(html).not.toContain("aria-current");
    expect(rows[0]).toMatch(/font-size:17px;color:var\(--text\);font-weight:600"[^>]*>Alpha</);
    expect(rows[1]).toMatch(/font-size:13px;color:var\(--text\);font-weight:600"[^>]*>Beta</);
  });

  it("시각은 마운트 뒤에 채운다(하이드레이션 불일치 방지)", () => {
    expect(render([r1, r2], [a, b])).not.toContain("시간 전");
  });

  it("1장이면 회전 조작이 없다 · 진행 막대는 어느 경우에도 없다", () => {
    const html = render([r1], [a]);
    expect(html).toContain('aria-label="카드 1 / 1"');
    expect(html).not.toContain("이전 카드");
    expect(render([r1, r2, r3], [a, b, c])).not.toContain("data-spotlight-progress");
  });

  it("읽을 거리 0장 ∧ 소식 있음 — 카드·표지 없이 목록만(첫 줄 강조는 그대로)", () => {
    const html = render([], [a, b]);
    expect(html).not.toContain('aria-roledescription="carousel"');
    expect(html).not.toContain('aria-roledescription="slide"');
    expect(html).toContain('<section aria-label="서재 소식"');
    expect(listOf(html).split("<li").slice(1)).toHaveLength(2);
    expect(html).toContain("font-size:17px");
  });

  it("소식 0장 ∧ 읽을 거리 있음 — 카드만(목록 section 없음)", () => {
    const html = render([r1, r2], []);
    expect(html).toContain('aria-label="카드 1 / 2"');
    expect(html).not.toContain('aria-label="서재 소식"');
  });

  it("둘 다 비면 아무것도 없다", () => {
    expect(render([], [])).toBe("");
  });
});

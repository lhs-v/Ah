/**
 * 서재 소식 목록(2026-10-02 스펙 §5 요소 11 · 10-07 시안 C) — 변화 덱을 그 순서대로(고정 목록, 첫 줄 강조).
 *   ① 비면 아무것도 그리지 않는다 ② 머리: "서재 소식"(terms 한 벌) + 모두 보기 → /spotlight
 *   ③ 행 48px 두 줄: 윗줄 대상 + 시각(폭 56), 아랫줄 종류 낱말 + 변화 값(증감 색) — /spotlight 표 행과 같은 글자
 *   ④ 첫 행 강조: 대상 FS[1](17)·600 — "지금 떠 있는 행" 표시(aria-current·--surface·막대 1.0)는 없다(카드와 다른 덱) ⑤ 가 본 대상은 --muted 400
 *   ⑥ 순서는 받은 그대로(변화 덱의 순서 — 여기서 다시 정렬하지 않는다) ⑦ 앵커 없음 = 잔여 회색 막대
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import SpotlightList, { LIST_TITLE } from "@/app/home/spotlight-list";
import { tKo } from "@/app/terms";
import { RESIDUAL_HUE } from "@/anchors/palette";
import { anchorBarStyle } from "@/app/anchor-star";
import type { CardView } from "@/spotlight/types";
import { cardView, VIEW_NOW } from "../helpers/spotlight-views";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (cards: CardView[], now: number | null = VIEW_NOW) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <SpotlightList cards={cards} now={now} />
    </AppRouterContext.Provider>,
  );
const feed = [
  cardView({ id: "a", subject: "Alpha", href: "/papers/a" }),
  cardView({ id: "b", subject: "Beta", href: "/papers/b", visited: true, kindLabel: "개념 병합", payload: "TRPO → PPO", delta: null }),
  cardView({ id: "c", subject: "Gamma", href: "/papers/c", delta: { text: "-3", tone: "down" }, anchor: null }),
];
const rows = (html: string) => html.split("<li").slice(1);

describe("SpotlightList", () => {
  it("비면 아무것도 그리지 않는다", () => {
    expect(render([])).toBe("");
  });

  it("머리 — 서재 소식(terms의 spotlight) + 모두 보기 → /spotlight(복귀처 홈)", () => {
    const html = render(feed);
    expect(html).toContain(LIST_TITLE);
    expect(LIST_TITLE).toBe(tKo("spotlight"));
    expect(LIST_TITLE).toBe("서재 소식");
    expect(html).toMatch(/<a [^>]*href="\/spotlight\?from=%2F"[^>]*>모두 보기 →<\/a>/);
  });

  it("받은 순서 그대로 · 행마다 대상 링크 하나(48px)", () => {
    const html = render(feed);
    const r = rows(html);
    expect(r).toHaveLength(3);
    expect(["Alpha", "Beta", "Gamma"].map((s) => html.indexOf(s))).toEqual(
      ["Alpha", "Beta", "Gamma"].map((s) => html.indexOf(s)).sort((x, y) => x - y),
    );
    for (const row of r) {
      expect(row.match(/<a /g) ?? []).toHaveLength(1);
      expect(row).toContain("height:48px");
    }
    expect(r[0]).toContain('href="/papers/a?from=%2F"');
  });

  it("첫 줄 강조(시안 C) — 첫 행 대상만 FS[1](17)·600, 나머지 행은 13 · '지금' 표시(aria-current·--surface·막대 1.0)는 없다 — 막대는 전부 0.6", () => {
    const html = render(feed);
    const r = rows(html);
    expect(r[0]).toMatch(/font-size:17px;color:var\(--text\);font-weight:600"[^>]*>Alpha</);
    expect(r[1]).not.toContain("font-size:17px");
    expect(r[2]).toMatch(/font-size:13px;color:var\(--text\);font-weight:600"[^>]*>Gamma</);
    expect(html).not.toContain("aria-current");
    expect(html).not.toContain("background:var(--surface)");
    expect(html.match(/opacity:0\.6/g)).toHaveLength(3);
    expect(html).not.toContain("opacity:1");
    // 첫 행이 가 본 대상이면 색은 흐리게(--muted), 굵기·크기는 강조 그대로
    const visitedFirst = rows(render([cardView({ id: "v", subject: "Visited", visited: true }), feed[0]]));
    expect(visitedFirst[0]).toMatch(/font-size:17px;color:var\(--muted\);font-weight:600"[^>]*>Visited</);
  });

  it("가 본 대상은 --muted 400, 안 가 본 대상은 --text 600(첫 행 밖)", () => {
    const r = rows(render(feed));
    expect(r[0]).toContain("color:var(--text);font-weight:600");
    expect(r[1]).toContain("color:var(--muted);font-weight:400");
  });

  it("시각 칸은 폭 56 고정 · 아랫줄은 종류 낱말 + 변화 값 + 증감 색", () => {
    const r = rows(render(feed));
    expect(r[0]).toMatch(/width:56px;[^"]*white-space:nowrap[^"]*">3시간 전</); // 줄바꿈 없음(리뷰 M5)
    expect(r[1]).toContain("개념 병합 TRPO → PPO");
    expect(r[2]).toMatch(/color:var\(--err\)"> -3/);
  });

  it("앵커 막대 = 앵커 색, 없으면 잔여 회색('잔여' 낱말은 띄우지 않는다)", () => {
    const html = render(feed);
    const r = rows(html);
    const lit = (h: string) => `background:${anchorBarStyle(h).background};box-shadow:${anchorBarStyle(h).boxShadow}`;
    expect(r[0]).toContain(lit("#5ecb8a")); // 행 막대 = 앵커 빛(11-14 지도 별빛 통일)
    expect(r[2]).toContain(`background:${anchorBarStyle(RESIDUAL_HUE).background};opacity`); // 잔여는 번지지 않는다(빛이 없다 — 11-14)
    expect(html).not.toContain("잔여");
  });

  it("발견 갈래 행은 시각을 비우되 칸 폭(56)은 남긴다 — 시각 세로줄이 흔들리지 않게", () => {
    const r = rows(render([cardView({ id: "g", kind: "weekly_pick", family: "discovery" }), feed[0]]));
    expect(r[0]).not.toContain("3시간 전");
    expect(r[0]).toMatch(/width:56px;[^"]*white-space:nowrap[^"]*"><\/span>/);
    expect(r[1]).toContain("3시간 전");
  });

  it("마운트 전(now null)엔 시각을 비운다", () => {
    expect(render(feed, null)).not.toContain("시간 전");
  });

  it("카드 행동(2026-10-19 대화 포착 [되돌리기]) — action이 있는 행만 링크 옆 글자 버튼 하나(링크 안에 넣지 않는다), 나머지 행은 그대로", () => {
    const capture = cardView({
      id: "cap", kind: "captured_from_chat", family: "mine", kindLabel: "대화에서 들어온 논문", subject: "Captured", payload: "“이유”",
      delta: null, action: { label: "되돌리기", post: "/api/capture/c-1/undo" },
    });
    const r = rows(render([capture, feed[0]]));
    expect(r[0]).toMatch(/^ style="display:flex;align-items:stretch;min-width:0">/);
    expect(r[0].match(/<a /g) ?? []).toHaveLength(1);
    expect(r[0]).toMatch(/<\/a><button type="button"[^>]*>되돌리기<\/button><\/li>/);
    expect(r[0]).toContain("대화에서 들어온 논문 “이유”");
    expect(r[1]).not.toContain("<button");
    expect(r[1]).toMatch(/^>/); // 행동 없는 행의 li는 스타일이 없다
  });
});

/**
 * 서재 소식 목록(2026-10-02 스펙 §5 요소 11 · SP9) — 지금 도는 덱을 재생 순서대로(재생 목록).
 *   ① 비면 아무것도 그리지 않는다 ② 머리: "서재 소식"(terms 한 벌) + 모두 보기 → /spotlight
 *   ③ 행 48px 두 줄: 윗줄 대상 + 시각(폭 56), 아랫줄 종류 낱말 + 변화 값(증감 색) — /spotlight 표 행과 같은 글자
 *   ④ 지금 떠 있는 행: aria-current · --surface 바탕 · 막대 1.0(나머지 0.6) ⑤ 가 본 대상은 --muted 400
 *   ⑥ 순서는 받은 그대로(무대가 쥔 지금 덱의 재생 순서 — 여기서 다시 정렬하지 않는다) ⑦ 앵커 없음 = 잔여 회색 막대
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import SpotlightList, { LIST_TITLE } from "@/app/home/spotlight-list";
import { tKo } from "@/app/terms";
import { RESIDUAL_HUE } from "@/anchors/palette";
import type { CardView } from "@/spotlight/types";
import { cardView, VIEW_NOW } from "../helpers/spotlight-views";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (cards: CardView[], currentId: string | null, now: number | null = VIEW_NOW) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <SpotlightList cards={cards} currentId={currentId} now={now} />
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
    expect(render([], null)).toBe("");
  });

  it("머리 — 서재 소식(terms의 spotlight) + 모두 보기 → /spotlight(복귀처 홈)", () => {
    const html = render(feed, null);
    expect(html).toContain(LIST_TITLE);
    expect(LIST_TITLE).toBe(tKo("spotlight"));
    expect(LIST_TITLE).toBe("서재 소식");
    expect(html).toMatch(/<a [^>]*href="\/spotlight\?from=%2F"[^>]*>모두 보기 →<\/a>/);
  });

  it("받은 순서 그대로 · 행마다 대상 링크 하나(48px)", () => {
    const html = render(feed, null);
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

  it("지금 떠 있는 행만 aria-current · --surface · 막대 1.0, 나머지는 0.6", () => {
    const r = rows(render(feed, "b"));
    expect(r[1]).toContain('aria-current="true"');
    expect(r[1]).toContain("background:var(--surface)");
    expect(r[1]).toContain("opacity:1");
    expect(r[0]).not.toContain("aria-current");
    expect(r[0]).toContain("opacity:0.6");
  });

  it("가 본 대상은 --muted 400, 안 가 본 대상은 --text 600", () => {
    const r = rows(render(feed, null));
    expect(r[0]).toContain("color:var(--text);font-weight:600");
    expect(r[1]).toContain("color:var(--muted);font-weight:400");
  });

  it("시각 칸은 폭 56 고정 · 아랫줄은 종류 낱말 + 변화 값 + 증감 색", () => {
    const r = rows(render(feed, null));
    expect(r[0]).toMatch(/width:56px;[^"]*white-space:nowrap[^"]*">3시간 전</); // 줄바꿈 없음(리뷰 M5)
    expect(r[1]).toContain("개념 병합 TRPO → PPO");
    expect(r[2]).toMatch(/color:var\(--err\)"> -3/);
  });

  it("앵커 막대 = 앵커 색, 없으면 잔여 회색('잔여' 낱말은 띄우지 않는다)", () => {
    const html = render(feed, null);
    const r = rows(html);
    expect(r[0]).toContain("background:#5ecb8a");
    expect(r[2]).toContain(`background:${RESIDUAL_HUE}`);
    expect(html).not.toContain("잔여");
  });

  it("발견 갈래 행은 시각을 비우되 칸 폭(56)은 남긴다 — 시각 세로줄이 흔들리지 않게", () => {
    const r = rows(render([cardView({ id: "g", kind: "gap", family: "discovery" }), feed[0]], null));
    expect(r[0]).not.toContain("3시간 전");
    expect(r[0]).toMatch(/width:56px;[^"]*white-space:nowrap[^"]*"><\/span>/);
    expect(r[1]).toContain("3시간 전");
  });

  it("마운트 전(now null)엔 시각을 비운다", () => {
    expect(render(feed, null, null)).not.toContain("시간 전");
  });
});

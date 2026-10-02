/**
 * 판단 대기(2026-10-02 스펙 §5 요소 12) — 사람이 판단해야 끝나는 덱의 남은 수.
 *   ① 전부 0이면 블록이 없다 ② 0건 행은 없다 ③ 순서 고정: 인용 확인 · 인박스 여정 · 출처 확정 · 개념 제안
 *   ④ 수는 17px 600 --accent-gold, 폭 40 오른쪽 정렬 · 행 40px ⑤ 이름이 목적지(복귀처 실음) ⑥ 제목은 terms 한 벌
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import PendingBlock, { PENDING_ROWS, PENDING_TITLE } from "@/app/home/pending-block";
import { tKo } from "@/app/terms";
import type { OpsQueueCounts } from "@/ops/status-data";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const counts = (o: Partial<OpsQueueCounts>): OpsQueueCounts => ({ citations: 0, inbox: 0, venue: 0, curate: 0, ...o });
const render = (c: OpsQueueCounts) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}><PendingBlock counts={c} /></AppRouterContext.Provider>);

describe("PendingBlock", () => {
  it("전부 0이면 블록이 없다", () => {
    expect(render(counts({}))).toBe("");
  });

  it("제목은 terms의 pending(\"판단 대기\") 한 벌", () => {
    expect(PENDING_TITLE).toBe(tKo("pending"));
    expect(PENDING_TITLE).toBe("판단 대기");
  });

  it("행 순서는 고정 — 값이 큰 순이 아니다(자리 기억)", () => {
    expect(PENDING_ROWS.map((r) => r.key)).toEqual(["citations", "inbox", "venue", "curate"]);
    const html = render(counts({ citations: 1, inbox: 9, venue: 3, curate: 40 }));
    const pos = ["인용 확인", "인박스 여정", "출처 확정", "개념 제안"].map((s) => html.indexOf(s));
    expect(pos.every((p) => p > 0)).toBe(true);
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
  });

  it("0건 행은 그리지 않는다", () => {
    const html = render(counts({ inbox: 2 }));
    expect(html).toContain(PENDING_TITLE);
    expect(html).toContain("인박스 여정");
    for (const gone of ["인용 확인", "출처 확정", "개념 제안"]) expect(html).not.toContain(gone);
    expect(html.match(/<a /g) ?? []).toHaveLength(1);
  });

  it("수는 17px 600 금색, 폭 40 오른쪽 정렬 · 행 40px", () => {
    const html = render(counts({ citations: 12 }));
    expect(html).toContain("width:40px");
    expect(html).toContain("text-align:right");
    expect(html).toContain("font-size:17px");
    expect(html).toContain("color:var(--accent-gold)");
    expect(html).toContain(">12</span>");
    expect(html).toContain("height:40px");
  });

  it("이름이 목적지 — 홈을 복귀처로 싣는다", () => {
    const html = render(counts({ citations: 1, inbox: 1, venue: 1, curate: 1 }));
    for (const href of ["/reconcile", "/inbox", "/venues/confirm", "/concepts/proposals"]) {
      expect(html).toContain(`href="${href}?from=%2F"`);
    }
  });
});

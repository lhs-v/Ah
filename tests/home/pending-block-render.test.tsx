/**
 * 판단 대기(2026-10-02 스펙 §5 요소 12 · 2026-10-04 인박스 스펙 §4) — 사람이 판단해야 끝나는 일의 남은 수.
 *   ① 전부 0이면 블록이 없다 ② 0건 행은 없다 ③ 행 = 인박스 여섯 흐름, 순서 고정 = STREAM_KEYS
 *   ④ 수는 17px 600 --accent-gold, 폭 40 오른쪽 정렬 · 행 40px ⑤ 이름이 목적지(그 흐름의 인박스 + 복귀처) ⑥ 제목은 terms 한 벌
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import PendingBlock, { PENDING_TITLE } from "@/app/home/pending-block";
import { tKo } from "@/app/terms";
import { STREAM_KEYS, STREAM_META } from "@/inbox/streams";
import type { InboxCounts } from "@/inbox/counts";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const counts = (o: Partial<InboxCounts>): InboxCounts => ({ repair: 0, author: 0, alias: 0, citation: 0, venue: 0, concept: 0, ...o });
const render = (c: InboxCounts) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}><PendingBlock counts={c} /></AppRouterContext.Provider>);

describe("PendingBlock", () => {
  it("전부 0이면 블록이 없다", () => {
    expect(render(counts({}))).toBe("");
  });

  it("제목은 terms의 pending(\"판단 대기\") 한 벌", () => {
    expect(PENDING_TITLE).toBe(tKo("pending"));
    expect(PENDING_TITLE).toBe("판단 대기");
  });

  it("행은 여섯 흐름, 순서는 STREAM_KEYS 고정 — 값이 큰 순이 아니다(자리 기억)", () => {
    const html = render(counts({ repair: 1, author: 18, alias: 2, citation: 29, venue: 3, concept: 40 }));
    const pos = STREAM_KEYS.map((k) => html.indexOf(`>${STREAM_META[k].label}<`));
    expect(pos.every((p) => p > 0)).toBe(true);
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
    expect(html.match(/<a /g) ?? []).toHaveLength(6);
  });

  it("0건 행은 그리지 않는다", () => {
    const html = render(counts({ author: 2 }));
    expect(html).toContain(PENDING_TITLE);
    expect(html).toContain(STREAM_META.author.label);
    for (const k of STREAM_KEYS.filter((k) => k !== "author")) expect(html).not.toContain(`>${STREAM_META[k].label}<`);
    expect(html.match(/<a /g) ?? []).toHaveLength(1);
  });

  it("수는 17px 600 금색, 폭 40 오른쪽 정렬 · 행 40px", () => {
    const html = render(counts({ citation: 12 }));
    expect(html).toContain("width:40px");
    expect(html).toContain("text-align:right");
    expect(html).toContain("font-size:17px");
    expect(html).toContain("color:var(--accent-gold)");
    expect(html).toContain(">12</span>");
    expect(html).toContain("height:40px");
  });

  it("이름이 목적지 — 그 흐름의 인박스, 홈을 복귀처로 싣는다", () => {
    const html = render(counts({ repair: 1, author: 1, alias: 1, citation: 1, venue: 1, concept: 1 }));
    for (const k of STREAM_KEYS) {
      expect(html).toContain(`href="/inbox?stream=${k}&amp;from=%2F"`);
    }
  });
});

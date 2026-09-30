/**
 * AnchorToggle(클라 컴포넌트) 정적 렌더 — 상태 3의 버튼·비활성·안내(스펙 §3). useRouter 때문에 AppRouterContext
 * 스텁(author-refresh-button-render와 같은 기법). 클릭 없음 — fetch는 호출되지 않는다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { AnchorToggle, type AnchorToggleProps } from "@/app/anchor-toggle";
import { ANCHOR_FULL_HINT } from "@/app/anchor-ui";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (p: AnchorToggleProps) => renderToStaticMarkup(
  <AppRouterContext.Provider value={routerStub}><AnchorToggle {...p} /></AppRouterContext.Provider>,
);
const id = "00000000-0000-4000-8000-000000000001";

describe("AnchorToggle", () => {
  it("앵커 아님·여유 — 활성 [앵커로 올리기], 안내 없음", () => {
    const html = render({ kind: "task", entityId: id, anchorId: null, full: false });
    expect(html).toContain(">앵커로 올리기<");
    expect(html).not.toContain("disabled");
    expect(html).not.toContain(ANCHOR_FULL_HINT);
  });
  it("앵커임 — [앵커에서 내리기]", () => {
    const html = render({ kind: "method", entityId: id, anchorId: "a1", full: true });
    expect(html).toContain(">앵커에서 내리기<");
    expect(html).not.toContain("disabled");
  });
  it("앵커 아님·full — 비활성 + /anchors 안내 링크", () => {
    const html = render({ kind: "task", entityId: id, anchorId: null, full: true });
    expect(html).toMatch(/<button[^>]*disabled/);
    expect(html).toContain(ANCHOR_FULL_HINT);
    expect(html).toContain('href="/anchors"');
  });
});

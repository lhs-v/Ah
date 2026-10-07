/**
 * 지도 창·버튼 스타일 한 벌(감사 A78 — src/app/graph/panel-style.ts). 값은 두 사본(graph3-client·entity-map-legend)에
 * 있던 리터럴 그대로이고, 논문 지도 컨트롤 창도 엔티티 지도 창의 잘림 방지(maxHeight·스크롤)를 받는다.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { BTN, GROUP_DIVIDER, PANEL, SEG_ON_BG, TOGGLE_ON_BG, seg, toggle } from "@/app/graph/panel-style";

const src = (rel: string) => fs.readFileSync(path.resolve(__dirname, "../../src/app/graph", rel), "utf8");

describe("panel-style", () => {
  it("PANEL은 낮은 뷰포트에서 잘리지 않는다(maxHeight·overflowY·boxSizing)", () => {
    expect(PANEL).toMatchObject({ maxHeight: "calc(100% - 16px)", overflowY: "auto", boxSizing: "border-box", width: 260 });
  });
  it("seg·toggle 활성/비활성 — 옮기기 전 리터럴과 같은 값", () => {
    expect(seg(true)).toMatchObject({ background: SEG_ON_BG, border: "1px solid var(--accent-teal)", color: "var(--accent-teal)", padding: "6px 4px", fontSize: 11 });
    expect(seg(false)).toMatchObject({ background: BTN.background, color: BTN.color });
    expect(toggle(true)).toMatchObject({ background: TOGGLE_ON_BG, flex: 1 });
    expect(toggle(true, SEG_ON_BG).background).toBe(SEG_ON_BG);
    expect([SEG_ON_BG, TOGGLE_ON_BG]).toEqual(["#1e2a52", "#123a38"]);
    expect(GROUP_DIVIDER).toEqual({ borderTop: "1px solid var(--border)", margin: "8px 0" });
  });
  it("순수 모듈(type import + 순수 상수 home-scale만) · 두 지도 창이 같은 PANEL을 쓴다(사본 재발 방지)", () => {
    // 4묶음: 글자 크기는 home-scale 단(FS·FS_BADGE) — 런타임 의존 없는 상수 모듈이라 순수성은 그대로다.
    const valueImports = src("panel-style.ts").match(/^import (?!type ).*$/gm) ?? [];
    expect(valueImports).toEqual(['import { FS, FS_BADGE } from "@/app/home/home-scale";']);
    expect(src("graph3-client.tsx")).toContain("style={PANEL");
    expect(src("entity-map-client.tsx")).toContain("style={PANEL}");
    for (const f of ["graph3-client.tsx", "entity-map-legend.tsx", "entity-map-client.tsx"]) {
      expect(src(f)).not.toMatch(/"#1e2540"|"#123a38"/);
    }
  });
});

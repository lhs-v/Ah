/**
 * 비율 표가 **두 벌**이 되지 않게 하는 핀(리뷰 라운드 1 I3).
 *
 * 홈의 치수는 TS 상수(home-scale.ts)와 CSS 선언(globals.css) 두 곳에 산다 — 그리드 폭·분기점은
 * CSS만 표현할 수 있고 컴포넌트 style은 TS에서 와야 하기 때문이다. 두 벌이 허용되는 대신 조건이
 * 둘 붙는다: ① CSS에 적힌 숫자는 표의 값과 **글자 그대로** 같아야 하고, ② CSS 변수는 선언만 하고
 * 안 쓰는 것이 없어야 한다(안 쓰는 변수는 "값이 여기 있다"고 거짓말하는 세 번째 벌이다).
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { GOLDEN, COL_MIN_W, TWO_COL_MIN_W, GAP, FS } from "@/app/home/home-scale";

const css = fs.readFileSync(path.join(process.cwd(), "src", "app", "globals.css"), "utf8");

describe("globals.css ↔ home-scale 대조", () => {
  it("2단 열 폭은 황금비와 우열 최소폭 그대로", () => {
    expect(css).toContain(`minmax(0, ${GOLDEN}fr)`);
    expect(css).toContain(`minmax(${COL_MIN_W}px, 1fr)`);
  });

  it("2단 분기점은 표의 값", () => {
    expect(css).toContain(`min-width: ${TWO_COL_MIN_W}px`);
  });

  it("열·블록 간격 변수는 표의 값", () => {
    expect(css).toContain(`--home-gap-2: ${GAP.block}px`);
    expect(css).toContain(`--home-gap-3: ${GAP.column}px`);
  });

  it("선언만 하고 안 쓰는 --home-* 변수가 없다", () => {
    const declared = [...css.matchAll(/(--home-[\w-]+)\s*:/g)].map((m) => m[1]);
    const used = new Set([...css.matchAll(/var\((--home-[\w-]+)/g)].map((m) => m[1]));
    expect(declared.length).toBeGreaterThan(0);
    expect(declared.filter((v) => !used.has(v))).toEqual([]);
  });

  it("페이지 제목 h1은 UA 기본 2em(32)이 아니라 표의 FS[3] 31 — 글자 5단 밖 크기를 두지 않는다(2026-10-19)", () => {
    expect(css).toMatch(new RegExp(`^h1 \\{ font-size: ${FS[3]}px; \\}`, "m"));
  });

  it("/status 2열(.status-cols, 2026-10-19 한 화면) — 열 비율·분기·간격이 홈 2단과 같은 표의 값, 분기 아래는 한 열", () => {
    const base = css.match(/^\.status-cols \{([^}]*)\}/m);
    expect(base).not.toBeNull();
    expect(base![1]).toContain("grid-template-columns: minmax(0, 1fr);");
    expect(base![1]).toContain(`gap: var(--home-gap-2, ${GAP.block}px);`);
    const media = css.match(new RegExp(`@media \\(min-width: ${TWO_COL_MIN_W}px\\) \\{\\s*\\.status-cols \\{([^}]*)\\}`));
    expect(media).not.toBeNull();
    expect(media![1]).toContain(`grid-template-columns: minmax(0, ${GOLDEN}fr) minmax(${COL_MIN_W}px, 1fr);`);
    expect(media![1]).toContain(`gap: var(--home-gap-3, ${GAP.column}px);`);
  });

  it("빈 블록은 접는다(.home-block:empty) — null을 돌려준 슬롯이 간격만 벌린 유령 자리로 남지 않게", () => {
    expect(css).toMatch(/\.home-block:empty\s*\{\s*display:\s*none;\s*\}/);
  });

  it("단일 열 order 클래스는 블록 수만큼(1~5) — 2026-10-02 시안 D: 읽기·판단 대기·정리·스포트라이트·업로드", () => {
    const orders = [...css.matchAll(/\.home-o-(\d+)\s*\{\s*order:\s*(\d+);/g)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(orders).toEqual([[1, 1], [2, 2], [3, 3], [4, 4], [5, 5]]);
  });
});

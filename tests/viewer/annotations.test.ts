import { describe, it, expect } from "vitest";
import { buildTextMap, type TextItem } from "@/viewer/textmap";
import { selectionToRects, hitTest, type HighlightRects } from "@/viewer/annotations";

// 합성 헬퍼(textmap.test.ts와 동형): 같은 y=같은 줄, 다른 y=줄바꿈.
function item(str: string, x: number, y: number, w = str.length * 5, h = 10): TextItem {
  return { str, x, y, w, h };
}

// annotations는 참조 구현 features/annotate.js의 시멘틱 포팅:
//  - selectionToRects: textmap.rectsForRange(CSS px)를 페이지 폭·높이로 나눠 % 좌표(0~1)로.
//    참조 구현 paintPage의 (r.x/W)*100 등과 동형이되 값은 0~1 비율(퍼센트는 소비 시 *100).
//  - hitTest: 참조 구현의 페이지 클릭 히트테스트(x/y가 어느 rect에 들어가는지) 동형 —
//    단, 오버레이는 %라 xPct/yPct(0~1)로 받고, "뒤에 그린 것 우선"(마지막 일치) 반환.

describe("selectionToRects — CSS px rects를 % 좌표로", () => {
  // 폭 200, 높이 400 페이지. Hello(0..5) World(60..110 같은 줄) / Bye(0..30 다음 줄).
  const tm = buildTextMap([
    item("Hello", 0, 100, 50),
    item("World", 60, 100, 50),
    item("Bye", 0, 200, 30),
  ]);
  const PW = 200;
  const PH = 400;

  it("한 줄 부분 선택은 rect 하나를 % 비율로 낸다", () => {
    // "He" (0..2) → Hello 앞 40%: x=0, w=50*0.4=20 → x%=0, w%=0.1
    const rects = selectionToRects(tm, 0, 2, PW, PH);
    expect(rects).toHaveLength(1);
    expect(rects[0].x).toBeCloseTo(0);
    expect(rects[0].w).toBeCloseTo(20 / PW); // 0.1
    expect(rects[0].y).toBeCloseTo(100 / PH); // 0.25
    expect(rects[0].h).toBeCloseTo(10 / PH); // 0.025
  });

  it("여러 줄을 걸치면 서로 다른 y%의 rect들이 나온다", () => {
    // "lloWorldBye" (2..13): Hello 일부 + World 전체 + Bye 일부 → 3 rect, 두 y%.
    const rects = selectionToRects(tm, 2, 13, PW, PH);
    expect(rects.length).toBe(3);
    const ys = new Set(rects.map((r) => r.y));
    expect(ys.size).toBe(2);
    // 모든 좌표가 0~1 범위(% 비율)
    for (const r of rects) {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.x).toBeLessThanOrEqual(1);
      expect(r.w).toBeGreaterThan(0);
      expect(r.w).toBeLessThanOrEqual(1);
    }
    // 두번째 줄 rect(Bye) 의 y% = 200/400 = 0.5
    expect(rects.some((r) => Math.abs(r.y - 0.5) < 1e-9)).toBe(true);
  });

  it("빈/역방향 범위는 빈 배열", () => {
    expect(selectionToRects(tm, 5, 5, PW, PH)).toEqual([]);
    expect(selectionToRects(tm, 8, 3, PW, PH)).toEqual([]);
  });

  it("페이지 폭/높이가 0이어도 나눗셈 폭주 없이 빈 배열(방어)", () => {
    expect(selectionToRects(tm, 0, 2, 0, 400)).toEqual([]);
    expect(selectionToRects(tm, 0, 2, 200, 0)).toEqual([]);
  });
});

describe("hitTest — % 좌표 히트/미스/겹침 우선순위", () => {
  // 두 하이라이트. a는 좌상단 사각형, b는 a와 일부 겹치는 사각형(뒤에 그림).
  const a: HighlightRects & { id: string } = {
    id: "a",
    page: 1,
    anchorText: "aaa",
    rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.05 }],
  };
  const b: HighlightRects & { id: string } = {
    id: "b",
    page: 1,
    anchorText: "bbb",
    rects: [{ x: 0.25, y: 0.1, w: 0.2, h: 0.05 }], // x [0.25,0.45] — a와 [0.25,0.30] 겹침
  };
  const other: HighlightRects & { id: string } = {
    id: "c",
    page: 2,
    anchorText: "ccc",
    rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.05 }],
  };
  const annots = [a, b, other];

  it("어느 rect 안이면 그 하이라이트 id를 준다", () => {
    // a만 덮는 지점 (x 0.15, y 0.12)
    expect(hitTest(annots, 1, 0.15, 0.12)).toBe("a");
    // b만 덮는 지점 (x 0.4)
    expect(hitTest(annots, 1, 0.4, 0.12)).toBe("b");
  });

  it("어느 rect에도 없으면 null", () => {
    expect(hitTest(annots, 1, 0.9, 0.9)).toBeNull();
    // y가 벗어난 경우
    expect(hitTest(annots, 1, 0.15, 0.5)).toBeNull();
  });

  it("페이지가 다르면 좌표가 맞아도 히트 아님", () => {
    // (0.15,0.12)는 page 2의 c와 좌표 일치하나, page 1로 물으면 a가, page 3이면 null.
    expect(hitTest(annots, 3, 0.15, 0.12)).toBeNull();
    expect(hitTest(annots, 2, 0.15, 0.12)).toBe("c");
  });

  it("겹치는 구간은 뒤에 그린 것(배열 뒤)이 우선한다", () => {
    // x 0.27 은 a[0.1,0.3]·b[0.25,0.45] 둘 다 안 — 나중 항목 b 우선.
    expect(hitTest(annots, 1, 0.27, 0.12)).toBe("b");
  });

  it("경계 근처는 pad 여유(2px 상당) 안에서 히트로 관용한다", () => {
    // a 왼쪽 경계 x=0.1 바로 밖(0.095) — b[0.25,0.45]와 무관한 구간이라 a의 pad 거동만 검증.
    // pad 안이면 a 히트(참조 구현 pad=2px 동형 — % 환산). pad=0이면 경계 밖은 미스.
    expect(hitTest(annots, 1, 0.095, 0.12, 0.01)).toBe("a");
    expect(hitTest(annots, 1, 0.095, 0.12, 0)).toBeNull();
  });
});

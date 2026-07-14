import { describe, it, expect } from "vitest";
import { visibleWindow, renderQueue } from "@/viewer/pdf-doc";

// 순수 스케줄러만 테스트한다(플랜 §Task2: DOM/pdfjs는 수동 E2E 관행으로 제외).
// visibleWindow: 스크롤 위치·뷰포트 높이·페이지 상단/높이 배열로 가시 페이지 창(±pad, 이진탐색).
// renderQueue: 현재 렌더된 집합과 원하는 창으로 새로 렌더할/해제할 페이지 산출.
//
// 인덱스 관례: 0-베이스(pageTops[i] = i번째 페이지 상단 y, pageHeights[i] = 높이).
// first/last는 포함(inclusive) 인덱스.

// 균일 높이 100px 페이지 10장의 상단 오프셋(0,100,...,900).
const H = 100;
const N = 10;
const tops = Array.from({ length: N }, (_, i) => i * H);
const heights = Array.from({ length: N }, () => H);

describe("visibleWindow — 가시 페이지 창(±pad, 이진탐색)", () => {
  it("최상단: 첫 페이지들 + 뒤로만 pad(앞 클램프 0)", () => {
    // scrollTop 0, 뷰포트 250 → 페이지 0,1,2가 겹친다(2의 상단 200 < 250).
    // pad=2 → first = max(0, 0-2) = 0, last = min(9, 2+2) = 4.
    const w = visibleWindow(0, 250, tops, heights, 2);
    expect(w).toEqual({ first: 0, last: 4 });
  });

  it("중간: 앞뒤 pad가 모두 적용된다", () => {
    // scrollTop 320, 뷰포트 200 → 보이는 구간 [320,520). 페이지 3(300..400),4,5(500..600 상단500<520).
    // 가시 first=3, last=5 → pad2 → first=1, last=7.
    const w = visibleWindow(320, 200, tops, heights, 2);
    expect(w).toEqual({ first: 1, last: 7 });
  });

  it("최하단: 뒤 클램프(last = n-1), 앞으로만 pad", () => {
    // 마지막 페이지 근처. scrollTop 880, 뷰포트 200 → [880,1080). 페이지 8(800..900 하단900>880),9.
    // 가시 first=8,last=9 → pad2 → first=6, last=9(클램프).
    const w = visibleWindow(880, 200, tops, heights, 2);
    expect(w).toEqual({ first: 6, last: 9 });
  });

  it("pad=0이면 가시 페이지만(정확히 겹치는 경계)", () => {
    // scrollTop 100, 뷰포트 100 → [100,200). 페이지 1(100..200)만 온전히. 페이지2 상단200은 미포함(< 아님).
    const w = visibleWindow(100, 100, tops, heights, 0);
    expect(w).toEqual({ first: 1, last: 1 });
  });

  it("불균일 높이에서도 이진탐색이 올바른 창을 낸다", () => {
    // 높이 [50,150,100,200,50], 상단 [0,50,200,300,500], 끝 550.
    const hs = [50, 150, 100, 200, 50];
    const ts = [0, 50, 200, 300, 500];
    // scrollTop 260, 뷰포트 100 → [260,360). 페이지2(200..300 하단300>260),3(300..500 상단300<360).
    // 가시 first=2,last=3 → pad1 → first=1,last=4.
    const w = visibleWindow(260, 100, ts, hs, 1);
    expect(w).toEqual({ first: 1, last: 4 });
  });

  it("페이지가 없으면 빈 창(first=0,last=-1)", () => {
    const w = visibleWindow(0, 500, [], [], 2);
    expect(w).toEqual({ first: 0, last: -1 });
  });
});

describe("renderQueue — 새로 렌더할/해제할 페이지", () => {
  it("빈 상태에서 창 전체를 렌더, 해제 없음", () => {
    const q = renderQueue(new Set<number>(), { first: 2, last: 4 });
    expect(q.render.sort((a, b) => a - b)).toEqual([2, 3, 4]);
    expect(q.release).toEqual([]);
  });

  it("스크롤 이동: 창 밖은 해제, 새 페이지만 렌더", () => {
    // 현재 [1,2,3] 렌더됨, 창이 [3,4,5]로 이동 → 렌더 [4,5], 해제 [1,2].
    const q = renderQueue(new Set([1, 2, 3]), { first: 3, last: 5 });
    expect(q.render.sort((a, b) => a - b)).toEqual([4, 5]);
    expect(q.release.sort((a, b) => a - b)).toEqual([1, 2]);
  });

  it("창이 그대로면 렌더·해제 모두 없음(불변)", () => {
    const q = renderQueue(new Set([2, 3, 4]), { first: 2, last: 4 });
    expect(q.render).toEqual([]);
    expect(q.release).toEqual([]);
  });

  it("전부 창 밖으로 벗어나면 모두 해제·창 전체 신규 렌더", () => {
    const q = renderQueue(new Set([0, 1]), { first: 5, last: 6 });
    expect(q.render.sort((a, b) => a - b)).toEqual([5, 6]);
    expect(q.release.sort((a, b) => a - b)).toEqual([0, 1]);
  });

  it("빈 창(last<first)이면 현재 렌더된 것을 모두 해제", () => {
    const q = renderQueue(new Set([3, 4]), { first: 0, last: -1 });
    expect(q.render).toEqual([]);
    expect(q.release.sort((a, b) => a - b)).toEqual([3, 4]);
  });
});

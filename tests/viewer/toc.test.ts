import { describe, it, expect } from "vitest";
import { outlineToToc, headingHeuristic, type OutlineItem } from "@/viewer/toc";

// toc는 참조 구현 features/toc.js의 시멘틱 포팅:
//  - outlineToToc: pdfjs 아웃라인을 평탄화(walk, level<3 → depth 0..2). dest→위치 해석은
//    소비자(reader-rails)가 주입하는 async resolver(pageIndexOf)에 위임 — pdfjs 무관·테스트 가능.
//  - headingHeuristic: "1 Introduction"·"3.2 Attention" 형태의 번호 제목을 페이지 줄에서 추출.
//    참조 구현은 textmap items+hasEOL로 줄을 재구성했으나, 여기선 소비자가 페이지별 줄 배열을
//    이미 넘긴다({page, lines}[]) — 줄 재구성 책임 분리, 정규식·번호 체계 시멘틱은 동일.

describe("outlineToToc — 아웃라인 평탄화(깊이 ≤2)", () => {
  it("중첩 아웃라인을 depth 0..2로 평탄화하고 위치를 해석한다", async () => {
    const outline: OutlineItem[] = [
      {
        title: "1 Introduction",
        dest: "sec1",
        items: [
          { title: "1.1 Background", dest: "sec11", items: [] },
        ],
      },
      { title: "2 Method", dest: "sec2", items: [] },
    ];
    // resolver: dest 문자열 → 페이지·yRatio(테스트는 결정적 맵).
    const loc: Record<string, { page: number; yRatio: number }> = {
      sec1: { page: 1, yRatio: 0.1 },
      sec11: { page: 2, yRatio: 0.3 },
      sec2: { page: 3, yRatio: 0.0 },
    };
    const toc = await outlineToToc(outline, async (dest) =>
      typeof dest === "string" ? loc[dest] ?? null : null,
    );
    expect(toc).toEqual([
      { title: "1 Introduction", page: 1, yRatio: 0.1, depth: 0 },
      { title: "1.1 Background", page: 2, yRatio: 0.3, depth: 1 },
      { title: "2 Method", page: 3, yRatio: 0.0, depth: 0 },
    ]);
  });

  it("깊이 3 이상은 잘라낸다(참조 level<3 동형)", async () => {
    const outline: OutlineItem[] = [
      {
        title: "L0",
        dest: "d0",
        items: [
          {
            title: "L1",
            dest: "d1",
            items: [
              {
                title: "L2",
                dest: "d2",
                items: [{ title: "L3(잘림)", dest: "d3", items: [] }],
              },
            ],
          },
        ],
      },
    ];
    const toc = await outlineToToc(outline, async () => ({ page: 1, yRatio: 0 }));
    expect(toc.map((t) => t.title)).toEqual(["L0", "L1", "L2"]);
    expect(toc.map((t) => t.depth)).toEqual([0, 1, 2]);
  });

  it("위치 해석 실패(dest null)면 page는 null로 유지하되 항목은 남긴다", async () => {
    const outline: OutlineItem[] = [{ title: "제목 없는 목적지", dest: null, items: [] }];
    const toc = await outlineToToc(outline, async () => null);
    expect(toc).toEqual([{ title: "제목 없는 목적지", page: null, yRatio: 0, depth: 0 }]);
  });

  it("빈 아웃라인은 빈 배열", async () => {
    expect(await outlineToToc([], async () => null)).toEqual([]);
  });
});

describe("headingHeuristic — 번호 제목 추출", () => {
  it("'1 Introduction'·'3.2 Attention' 형태를 뽑고 depth를 점 개수로 준다", () => {
    const toc = headingHeuristic([
      {
        page: 1,
        lines: [
          "1 Introduction",
          "This is normal body text that should be ignored entirely.",
          "3.2 Attention Is All You Need",
        ],
      },
    ]);
    expect(toc).toEqual([
      { title: "1 Introduction", page: 1, depth: 0 },
      { title: "3.2 Attention Is All You Need", page: 1, depth: 1 },
    ]);
  });

  it("문장 조각(끝이 .;:, )·소문자 시작은 제목 아님", () => {
    const toc = headingHeuristic([
      {
        page: 2,
        lines: [
          "1 introduction to the method",  // 소문자 시작 → 배제
          "2 Results,",                    // 끝 콤마 → 배제
          "3 Conclusion.",                 // 끝 마침표 → 배제
        ],
      },
    ]);
    expect(toc).toEqual([]);
  });

  it("번호 없는 줄·매우 긴 줄은 배제", () => {
    const long = "A".repeat(90);
    const toc = headingHeuristic([
      { page: 1, lines: ["Introduction", `4 ${long}`] },
    ]);
    expect(toc).toEqual([]);
  });

  it("여러 페이지의 제목을 페이지 번호와 함께 모은다", () => {
    const toc = headingHeuristic([
      { page: 3, lines: ["1 Overview"] },
      { page: 7, lines: ["2 Experiments"] },
    ]);
    expect(toc.map((t) => [t.title, t.page])).toEqual([
      ["1 Overview", 3],
      ["2 Experiments", 7],
    ]);
  });

  it("빈 입력은 빈 배열", () => {
    expect(headingHeuristic([])).toEqual([]);
  });
});

import { describe, it, expect } from "vitest";
import { buildTextMap, type TextItem } from "@/viewer/textmap";

// 합성 헬퍼: pdfjs getTextContent → TextItem 변환 결과를 흉내.
// 같은 y = 같은 줄, 다른 y = 줄바꿈(참조 구현의 hasEOL을 y 변화로 대체 — 아래 §의도적 차이).
function item(str: string, x: number, y: number, w = str.length * 5, h = 10): TextItem {
  return { str, x, y, w, h };
}

describe("buildTextMap — 오프셋 연속성 (참조 구현 시멘틱)", () => {
  it("각 item의 start/end가 str 길이와 정합하고 flat이 text와 같은 길이다", () => {
    const items = [item("Hello ", 0, 100), item("world", 30, 100), item("Next", 0, 80)];
    const tm = buildTextMap(items);
    // start/end가 str을 정확히 덮는다
    for (const it of tm.items) {
      expect(tm.text.slice(it.start, it.end)).toBe(it.str);
      expect(it.end - it.start).toBe(it.str.length);
    }
    // 연속성: 같은 줄이면 이전 end == 다음 start
    expect(tm.items[0].end).toBe(tm.items[1].start);
    // 다른 y(줄바꿈) 사이엔 삽입된 '\n' 1글자만큼 벌어진다
    expect(tm.items[2].start).toBe(tm.items[1].end + 1);
    // flat은 text와 길이 동일(줄바꿈→공백, 오프셋 보존)
    expect(tm.flat.length).toBe(tm.text.length);
    expect(tm.flat).toBe("Hello world Next");
    expect(tm.text).toBe("Hello world\nNext");
    expect(tm.lower).toBe("hello world next");
  });
});

describe("itemAt — 이진탐색 경계", () => {
  const tm = buildTextMap([item("abc", 0, 100), item("de", 20, 100), item("f", 0, 80)]);
  it("첫/중간/끝 오프셋을 올바른 item으로 매핑한다", () => {
    expect(tm.itemAt(0)?.str).toBe("abc"); // 첫 글자
    expect(tm.itemAt(2)?.str).toBe("abc"); // 첫 item 마지막 글자
    expect(tm.itemAt(3)?.str).toBe("de"); // 두번째 item 시작
    expect(tm.itemAt(tm.text.length - 1)?.str).toBe("f"); // 마지막 글자
  });
  it("범위 밖(음수)은 null, 범위 초과는 null", () => {
    expect(tm.itemAt(-1)).toBeNull();
    expect(tm.itemAt(tm.text.length + 5)).toBeNull();
  });
  it("빈 입력이면 항상 null", () => {
    const empty = buildTextMap([]);
    expect(empty.itemAt(0)).toBeNull();
  });
});

describe("rectsForRange — 다중 아이템·다중 줄", () => {
  const tm = buildTextMap([
    item("Hello", 0, 100, 50), // offsets 0..5
    item("World", 60, 100, 50), // offsets 5..10 (같은 줄)
    item("Bye", 0, 80, 30), // 줄바꿈 후, offsets 11..14
  ]);
  it("한 아이템 내부 부분 범위는 비율만큼의 rect 하나", () => {
    // "He" (0..2) → Hello의 앞 40%
    const rects = tm.rectsForRange(0, 2);
    expect(rects).toHaveLength(1);
    expect(rects[0].x).toBeCloseTo(0);
    expect(rects[0].w).toBeCloseTo(50 * (2 / 5));
    expect(rects[0].y).toBe(tm.items[0].y);
  });
  it("여러 아이템·여러 줄을 걸치면 아이템별 rect가 나온다", () => {
    // "lloWorldBye" 대략: Hello 일부 + World 전체 + Bye 일부
    const rects = tm.rectsForRange(2, 13);
    expect(rects.length).toBe(3);
    // 서로 다른 y(줄) 두 개가 포함된다
    const ys = new Set(rects.map((r) => r.y));
    expect(ys.size).toBe(2);
  });
  it("빈/역방향 범위는 빈 배열", () => {
    expect(tm.rectsForRange(5, 5)).toEqual([]);
    expect(tm.rectsForRange(8, 3)).toEqual([]);
  });
});

describe("sentences — 약어 미분리 + 정상 분리", () => {
  it("'et al.' 'Fig.' 'e.g.'가 문장을 쪼개지 않는다", () => {
    const flat = "See Vaswani et al. for details. Fig. 3 shows the result. We use e.g. dropout here.";
    // 한 줄로 두어 flat == text
    const tm = buildTextMap([item(flat, 0, 100)]);
    const s = tm.sentences();
    // 3문장으로만 분리(약어에서 안 쪼개짐)
    expect(s.length).toBe(3);
    expect(s[0].text).toBe("See Vaswani et al. for details.");
    expect(s[1].text).toBe("Fig. 3 shows the result.");
    expect(s[2].text.startsWith("We use e.g. dropout")).toBe(true);
    // start/end 오프셋이 원문을 가리킨다
    expect(tm.flat.slice(s[1].start, s[1].end)).toBe("Fig. 3 shows the result.");
  });
  it("소수점(3.14)은 문장 경계가 아니다", () => {
    const tm = buildTextMap([item("Pi is about 3.14 in value. Done.", 0, 100)]);
    const s = tm.sentences();
    expect(s.length).toBe(2);
    expect(s[0].text).toBe("Pi is about 3.14 in value.");
  });
});

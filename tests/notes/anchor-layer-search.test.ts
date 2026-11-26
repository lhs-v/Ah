import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { findQuoteOffsets, findNearOffsets, jumpRatioOf, locateAnchor, normalizeKey, underlineBand } from "@/app/papers/[id]/anchor-layer";

// textmap.lower는 flat(개행→공백, 오프셋 보존)의 소문자다. 검색은 여기에 대해 이뤄진다.
describe("anchor-layer/findQuoteOffsets", () => {
  it("정확 인용을 오프셋으로 찾는다", () => {
    const flat = "we study scaling laws for neural language models in depth".toLowerCase();
    const offs = findQuoteOffsets(flat, "scaling laws for neural language models");
    expect(offs).not.toBeNull();
    expect(flat.slice(offs!.start, offs!.end)).toBe("scaling laws for neural language models");
  });

  it("연속 공백·줄바꿈 잔재(다중 공백)를 \\s+로 관용한다", () => {
    // flat은 개행을 공백으로 바꾸지만 이중 공백은 남을 수 있다 → \s+ 유연화가 매칭해야 함.
    const flat = "transformer  architecture   with attention".toLowerCase();
    const offs = findQuoteOffsets(flat, "transformer architecture with attention");
    expect(offs).not.toBeNull();
    expect(flat.slice(offs!.start, offs!.end)).toContain("transformer");
    expect(flat.slice(offs!.start, offs!.end)).toContain("attention");
  });

  it("정규식 메타문자를 이스케이프한다(오탐·throw 없음)", () => {
    const flat = "the loss is l(x) = a*x + b (see eq. 3)".toLowerCase();
    const offs = findQuoteOffsets(flat, "l(x) = a*x + b");
    expect(offs).not.toBeNull();
  });

  it("줄 경계 공백 소실(glue)을 \\s*로 관용한다 — 리더 textmap이 두 줄을 붙여도 매칭", () => {
    // 실사고: 리더 textmap은 hasEOL이 아니라 y겹침(LINE_EPS)으로 줄바꿈을 추정해, 줄 여백이 먹히면
    // "neural"과 "language"를 공백 없이 붙인다("neurallanguage"). \s+(공백 1개 이상 필수)는 여기서
    // 실패했다(밑줄 미표시의 지배 원인 — probe 실측 exact 40% → \s* 100%). \s*는 이 경계를 관용해야 한다.
    const flat = "we study scaling laws for neurallanguage models in depth".toLowerCase();
    const offs = findQuoteOffsets(flat, "scaling laws for neural language models");
    expect(offs).not.toBeNull();
    expect(flat.slice(offs!.start, offs!.end)).toContain("scaling");
    expect(flat.slice(offs!.start, offs!.end)).toContain("models");
  });

  it("없는 인용은 null", () => {
    expect(findQuoteOffsets("hello world", "nonexistent phrase")).toBeNull();
  });

  it("너무 짧은 인용(<3자)은 null", () => {
    expect(findQuoteOffsets("abcdef", "ab")).toBeNull();
  });
});

describe("anchor-layer/findNearOffsets", () => {
  it("표현 변형이라도 도입부(앞 토큰)로 시작 위치를 근사한다", () => {
    // near: 원문은 "we propose a novel framework for efficient retrieval",
    //       인용은 "we propose a novel framework that retrieves efficiently"(뒷부분 변형).
    const flat = "in this paper we propose a novel framework for efficient retrieval of documents".toLowerCase();
    const offs = findNearOffsets(flat, "we propose a novel framework that retrieves efficiently");
    expect(offs).not.toBeNull();
    expect(flat.slice(offs!.start).startsWith("we propose a novel framework")).toBe(true);
  });

  it("도입부가 glue(공백 소실)여도 \\s*로 시작 위치를 잡는다", () => {
    // near 앵커도 리더 textmap glue를 겪는다 — 도입부 "we propose a"가 "weproposea"로 붙어도 잡아야.
    const flat = "in this paper weproposea novel framework for efficient retrieval".toLowerCase();
    const offs = findNearOffsets(flat, "we propose a novel framework that retrieves efficiently");
    expect(offs).not.toBeNull();
  });

  it("도입부도 없으면 null", () => {
    expect(findNearOffsets("unrelated content entirely here", "we propose a novel framework")).toBeNull();
  });

  it("토큰이 3개 미만이면 null(우연 매칭 방지)", () => {
    expect(findNearOffsets("some text", "two words")).toBeNull();
  });
});

describe("anchor-layer/normalizeKey", () => {
  it("공백 정규화 + 소문자(펄스 매칭 키 안정)", () => {
    expect(normalizeKey("  Scaling   Laws\nFor Models ")).toBe("scaling laws for models");
    // buildForPage와 펄스가 같은 규칙을 써야 data-anchor-key가 일치한다.
    expect(normalizeKey("A B")).toBe(normalizeKey("a  b"));
  });
});

// 2026-11-26(사용자 "눌러도 밑줄이 안 보이는 것 · 위치가 애매 · 밑줄이 글을 살짝 가린다") — 40편 3,644 인용 실측(리더 탐색 재현):
//   밑줄 못 그림 40개(1.1%) 중 14개는 쪽을 넘는 인용(서버는 뒤 쪽에 배정 · 시작은 앞 쪽) · 점프 위치(글자 위치 ÷ 쪽 글자 수)는 실제 밑줄과
//   쪽 높이의 14%(중앙값) 어긋나고 4번 중 1번은 1/4쪽 넘게 어긋났다 · 밑줄 밴드가 글자 rect 하단(= 기준선) 위 22%를 덮어 글자 아래쪽을 가렸다.
describe("anchor-layer/locateAnchor — 저장된 쪽 → 앞 쪽 → 뒤 쪽, 쪽마다 exact → near(도입부)", () => {
  const Q = "first, autoregressive prediction suffers from error accumulation over long horizons";
  const pagesOf = (m: Record<number, string>) => (p: number) => m[p] ?? null;
  it("저장된 쪽에 있으면 그 쪽 · exact면 실선(근사 아님)", () => {
    const spot = locateAnchor(pagesOf({ 4: "intro. " + Q + ". next" }), 4, Q, false);
    expect(spot).toMatchObject({ page: 4, approx: false });
  });
  it("저장 match가 near(표현 변형)면 exact로 찾아도 근사(파선)", () => {
    expect(locateAnchor(pagesOf({ 4: Q }), 4, Q, true)).toMatchObject({ page: 4, approx: true });
  });
  it("쪽을 넘는 인용 — 저장된 쪽(뒤 쪽)에 도입부가 없으면 앞 쪽에서 도입부로 찾는다(근사)", () => {
    const spot = locateAnchor(pagesOf({ 14: "... we discuss limits. first, autoregressive prediction suffers from error", 15: "accumulation over long horizons. other text" }), 15, Q, true);
    expect(spot).toMatchObject({ page: 14, approx: true });
  });
  it("앞 쪽에도 없으면 뒤 쪽", () => {
    expect(locateAnchor(pagesOf({ 3: "nothing", 4: "other words", 5: Q }), 4, Q, false)).toMatchObject({ page: 5 });
  });
  it("저장된 쪽을 먼저 — 앞뒤 쪽에도 같은 글이 있어도 저장된 쪽", () => {
    expect(locateAnchor(pagesOf({ 3: Q, 4: Q, 5: Q }), 4, Q, false)).toMatchObject({ page: 4 });
  });
  it("어느 쪽에도 없으면 null · 문서 밖 쪽(null)은 건너뛴다", () => {
    expect(locateAnchor(pagesOf({ 1: "unrelated text here" }), 1, Q, false)).toBeNull();
    expect(locateAnchor(pagesOf({ 1: Q }), 2, Q, false)).toMatchObject({ page: 1 });
  });
});

describe("anchor-layer/underlineBand — 밑줄 밴드는 글자 아래(기준선 밑)", () => {
  it("밴드 윗변이 글자 rect 아랫변(기준선)보다 아래 · 두께는 옛 그대로(rect 높이 22%, 최소 3) · 띄움은 작다", () => {
    for (const r of [{ x: 0, y: 100, w: 200, h: 10 }, { x: 0, y: 40, w: 80, h: 24 }]) {
      const b = underlineBand(r);
      expect(b.top).toBeGreaterThan(r.y + r.h);
      expect(b.top - (r.y + r.h)).toBeLessThan(r.h * 0.1);
      expect(b.height).toBe(Math.max(3, r.h * 0.22));
    }
  });
});

describe("anchor-layer/jumpRatioOf — 점프 높이 = 실제 밑줄의 첫 줄", () => {
  it("rect들 중 가장 위 y ÷ 쪽 높이에서 조금 위(맥락 한 줄) · 0 밑으로 내려가지 않는다", () => {
    expect(jumpRatioOf([{ x: 0, y: 500, w: 10, h: 10 }, { x: 0, y: 400, w: 10, h: 10 }], 1000)).toBeCloseTo(0.38, 5);
    expect(jumpRatioOf([{ x: 0, y: 5, w: 10, h: 10 }], 1000)).toBe(0);
  });
});

describe("배선(소스 구조) — 칩 클릭은 실제 자리로", () => {
  const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");
  it("칩은 revealAnchor 하나를 부른다(저장 높이 점프 + 펄스 두 호출이 아니다)", () => {
    const chips = read("src/app/papers/[id]/note-anchor-chips.tsx");
    expect(chips).toContain("bridge?.revealAnchor?.(");
    expect(chips).not.toContain("highlightAnchor");
  });
  it("셸의 revealAnchor는 리더 탐색(locateAnchorInReader)으로 찾은 쪽·높이로 스크롤하고 그 쪽에서 펄스 — 못 찾으면 저장된 쪽·높이", () => {
    const shell = read("src/app/papers/[id]/reader-shell.tsx");
    expect(shell).toContain("locateAnchorInReader(");
    expect(shell).toContain("jumpRatioOf(");
    expect(shell).not.toContain("highlightAnchor");
  });
  it("밑줄 도색도 같은 탐색 — 앞뒤 쪽 앵커까지 보고 찾은 쪽에만 그린다", () => {
    const layer = read("src/app/papers/[id]/anchor-layer.tsx");
    expect(layer).toContain("Math.abs(a.page - pageNum) <= 1");
    expect(layer).toContain("locateAnchorInReader(");
  });
});

describe("좁은 폭(세로 스택 — 960 미만)의 리더(2026-11-26 실측: 원문 칸이 166px · 스크롤 칸 130px로 쪼그라들어 칩을 눌러도 안 보였다)", () => {
  const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");
  const shell = read("src/app/papers/[id]/reader-shell.tsx");
  it("펼친 원문 칸은 70vh로 고정한다 — 안쪽 섹션의 height:100%가 기댈 높이(최소 높이만으론 내용 높이로 접혔다) · 접힌 칸은 빼고", () => {
    expect(shell).toContain('.reader-split-left:not([data-collapsed="1"])');
    expect(shell).toMatch(/height: 70vh !important;\s*min-height: 70vh !important;/);
    expect(shell).toContain('data-collapsed={collapsed ? "1" : "0"}');
  });
  it("칩·하이라이트 점프는 리더가 화면 밖이면 먼저 리더를 화면에 들인다(두 단에선 리더가 늘 화면에 있어 그대로)", () => {
    expect(shell).toContain("function bringReaderIntoView(");
    expect(shell.match(/bringReaderIntoView\(\)/g)?.length ?? 0).toBeGreaterThanOrEqual(2); // jumpTo · revealAnchor
  });
});

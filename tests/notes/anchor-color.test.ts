import { describe, it, expect } from "vitest";
import { NOTE_SECTIONS, SUMMARY_KEY, type NoteSections, type NoteSection } from "@/notes/types";
import { ANCHOR_SECTION_COLOR, anchorSectionColor, flattenNoteAnchors } from "@/notes/anchor-color";
import { HIGHLIGHT_COLOR_CSS } from "@/app/papers/[id]/annotation-layer";

// 빈 NoteSections(전 섹션 na) 조립 헬퍼 — 테스트가 관심 섹션만 채운다.
function emptySections(): NoteSections {
  const s = {} as NoteSections;
  for (const { key } of NOTE_SECTIONS) s[key] = { md: "", anchors: [], status: "na" } as NoteSection;
  return s;
}

// hex 문자열을 소문자로 정규화(비교 안정).
const norm = (h: string) => h.trim().toLowerCase();

describe("notes/anchor-color", () => {
  it("NOTE_SECTIONS 11키를 전부 커버한다(누락 없음)", () => {
    for (const { key } of NOTE_SECTIONS) {
      expect(ANCHOR_SECTION_COLOR[key], `섹션 ${key} 색 누락`).toMatch(/^#[0-9a-fA-F]{6}$/);
    }
    // 정확히 11키(사어 키 없음)
    expect(Object.keys(ANCHOR_SECTION_COLOR)).toHaveLength(NOTE_SECTIONS.length);
  });

  it("섹션색은 서로 구별된다(전 키 유일 — 같은 색 재사용 금지)", () => {
    const colors = NOTE_SECTIONS.map((s) => norm(ANCHOR_SECTION_COLOR[s.key]));
    expect(new Set(colors).size).toBe(colors.length);
  });

  it("사용자 하이라이트 4색과 충돌하지 않는다(형광펜 vs 앵커 구별)", () => {
    const hl = new Set(Object.values(HIGHLIGHT_COLOR_CSS).map(norm));
    for (const { key } of NOTE_SECTIONS) {
      expect(hl.has(norm(ANCHOR_SECTION_COLOR[key])), `${key} 색이 하이라이트색과 동일`).toBe(false);
    }
  });

  it("anchorSectionColor: 매핑된 키는 그 색, 미지 키는 중립 폴백", () => {
    expect(anchorSectionColor("framework")).toBe(ANCHOR_SECTION_COLOR.framework);
    expect(anchorSectionColor("nonexistent")).toBe("#8a94b8");
  });

  it("결정론적 — 같은 key는 항상 같은 색", () => {
    expect(anchorSectionColor("background")).toBe(anchorSectionColor("background"));
  });
});

// 12키(11섹션+_summary) 색은 hue가 최소 MIN_HUE_GAP 이상 벌어져야 한다 — 밑줄은 알파 0.24로
// 흰 배경(PDF 페이지)에 합성돼 색차가 크게 줄기 때문(실측: hue 4.9°면 합성 후 식별 불가). 문자열
// 유일성만으로는 불충분(현재 _summary↔principles 4.98° · background↔use_cases 4.60° · framework↔flow
// 5.02° 등 3쌍이 이 계약 미달).
const MIN_HUE_GAP = 22;

/** hex(#rrggbb) → HSL hue(0~360). 표준 변환식을 테스트 내부에 순수 구현(구현 코드와 독립적으로 검증). */
function hueOf(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`hueOf: 잘못된 hex — ${hex}`);
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d === 0) h = 0;
  else if (max === r) h = 60 * (((g - b) / d) % 6);
  else if (max === g) h = 60 * ((b - r) / d + 2);
  else h = 60 * ((r - g) / d + 4);
  if (h < 0) h += 360;
  return h;
}

describe("notes/anchor-color 색차 계약(hue 최소 간격)", () => {
  it("앵커 12색은 hue가 22° 이상 벌어진다(밑줄 알파 합성 후에도 식별 가능)", () => {
    const keys = [...NOTE_SECTIONS.map((s) => s.key as string), SUMMARY_KEY as string];
    const hues = keys.map((k) => ({ k, h: hueOf(anchorSectionColor(k)) })).sort((a, b) => a.h - b.h);
    for (let i = 1; i < hues.length; i++) {
      const gap = hues[i].h - hues[i - 1].h;
      expect(gap, `${hues[i - 1].k} ↔ ${hues[i].k} hue gap`).toBeGreaterThanOrEqual(MIN_HUE_GAP);
    }
    // 원형 경계(마지막↔첫)도 확인
    expect(360 - hues[hues.length - 1].h + hues[0].h).toBeGreaterThanOrEqual(MIN_HUE_GAP);
  });
});

describe("notes/flattenNoteAnchors", () => {
  it("exact·near 앵커를 섹션 key·색과 함께 평탄화한다", () => {
    const s = emptySections();
    s.background = {
      md: "x",
      status: "ok",
      anchors: [
        { quote: "scaling laws", page: 3, verified: true, match: "exact", yRatio: 0.4 },
        { quote: "emergent ability", page: 5, verified: true, match: "near" },
      ],
    };
    const out = flattenNoteAnchors(s);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ quote: "scaling laws", page: 3, yRatio: 0.4, match: "exact", sectionKey: "background" });
    expect(out[0].color).toBe(ANCHOR_SECTION_COLOR.background);
    expect(out[1]).toMatchObject({ match: "near", yRatio: 0 }); // yRatio 없으면 0
  });

  it("match none·page null 앵커는 제외한다(원문 무위치 — 그릴 수 없음)", () => {
    const s = emptySections();
    s.framework = {
      md: "x",
      status: "ok",
      anchors: [
        { quote: "no match", page: null, verified: false, match: "none" },
        { quote: "page missing but exact", page: null, verified: true, match: "exact" }, // page null → 제외
        { quote: "kept", page: 2, verified: true, match: "exact" },
      ],
    };
    const out = flattenNoteAnchors(s);
    expect(out).toHaveLength(1);
    expect(out[0].quote).toBe("kept");
  });

  it("섹션 순서는 NOTE_SECTIONS를 따른다(다른 섹션끼리 다른 색)", () => {
    const s = emptySections();
    s.limitations = { md: "x", status: "ok", anchors: [{ quote: "b", page: 9, verified: true, match: "exact" }] };
    s.background = { md: "x", status: "ok", anchors: [{ quote: "a", page: 1, verified: true, match: "exact" }] };
    const out = flattenNoteAnchors(s);
    // background가 NOTE_SECTIONS에서 먼저
    expect(out.map((a) => a.sectionKey)).toEqual(["background", "limitations"]);
    expect(out[0].color).not.toBe(out[1].color);
  });

  it("_summary 앵커도 평탄화에 포함된다(PDF 밑줄 배선·요약 밑줄 누락 실사고)", () => {
    const s = emptySections();
    (s as Record<string, unknown>)[SUMMARY_KEY] = { md: "요약문", anchors: [{ quote: "sum quote", page: 1, verified: true, match: "exact", yRatio: 0.12 }] };
    s.principles = { md: "p", status: "ok", anchors: [{ quote: "prin quote", page: 2, verified: true, match: "exact", yRatio: 0.5 }] };
    const out = flattenNoteAnchors(s);
    expect(out).toHaveLength(2);
    const sum = out.find((a) => a.sectionKey === SUMMARY_KEY);
    expect(sum).toBeDefined();
    expect(sum!.color).toBe(anchorSectionColor(SUMMARY_KEY)); // 요약색
  });

  it("md가 빈 구 노트의 _summary는 포함하지 않는다(하위호환·note-view가 안 그리는 것과 일치)", () => {
    const s = emptySections();
    (s as Record<string, unknown>)[SUMMARY_KEY] = { md: "", anchors: [{ quote: "q", page: 1, verified: true, match: "exact" }] };
    expect(flattenNoteAnchors(s)).toHaveLength(0);
  });
});

import { hexWithAlpha } from "@/notes/anchor-color";
describe("hexWithAlpha", () => {
  it("#rrggbb + 알파를 rgba로 변환", () => {
    expect(hexWithAlpha("#5b8cff", 0.24)).toBe("rgba(91, 140, 255, 0.24)");
    expect(hexWithAlpha("5b8cff", 0.5)).toBe("rgba(91, 140, 255, 0.5)");
  });
  it("잘못된 형식은 원본 반환", () => {
    expect(hexWithAlpha("var(--x)", 0.2)).toBe("var(--x)");
  });
});

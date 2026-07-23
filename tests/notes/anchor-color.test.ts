import { describe, it, expect } from "vitest";
import { NOTE_SECTIONS } from "@/notes/types";
import { ANCHOR_SECTION_COLOR, anchorSectionColor } from "@/notes/anchor-color";
import { HIGHLIGHT_COLOR_CSS } from "@/app/papers/[id]/annotation-layer";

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

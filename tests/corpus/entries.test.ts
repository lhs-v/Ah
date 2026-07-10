import { describe, it, expect } from "vitest";
import { CORPUS } from "@/corpus/entries";

describe("CORPUS 데이터 무결성", () => {
  it("모든 항목에 arxivId가 있고 arxivId·제목 중복이 없다", () => {
    const ids = CORPUS.map((c) => c.arxivId);
    expect(ids.every((id) => /^\d{4}\.\d{4,5}$/.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    const titles = CORPUS.map((c) => c.title);
    expect(new Set(titles).size).toBe(titles.length);
  });

  it("출판일은 YYYY-MM 형식이고 2013-01~2026-12 범위다", () => {
    for (const c of CORPUS) {
      expect(c.publicationDate).toMatch(/^\d{4}-\d{2}$/);
      expect(c.publicationDate >= "2013-01" && c.publicationDate <= "2026-12").toBe(true);
    }
  });

  it("fields는 비어있지 않고 reason은 10자 이상이다", () => {
    for (const c of CORPUS) {
      expect(c.fields.length).toBeGreaterThan(0);
      expect(c.reason.length).toBeGreaterThanOrEqual(10);
      expect(c.title).toBeTruthy();
      expect(c.venue).toBeTruthy();
      expect(c.authors).toBeTruthy();
    }
  });

  it("axis는 4개 축 중 하나다", () => {
    for (const c of CORPUS) {
      expect(["award", "impact", "direction", "trend"]).toContain(c.axis);
    }
  });

  // 큐레이션 완료(Task 8) 전 골격 단계의 하한. Task 8에서 90~120으로 강화한다.
  it("최소 11편(재수록 구 이정표)을 담는다", () => {
    expect(CORPUS.length).toBeGreaterThanOrEqual(11);
  });
});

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

  it("direction 논문은 org가 필수다 (스펙 §3.1 — 방향성 추적)", () => {
    for (const c of CORPUS.filter((c) => c.axis === "direction")) {
      expect(c.org, `${c.title}에 org 누락`).toBeTruthy();
    }
  });

  // 2026-12-03 사용자 "50편으로 하자" — 96편(옛 큐레이션 스펙 §2 "~100±15")을 갈래마다 대표 몇 편 + 2026년 7편 + A3C로 줄였다.
  // 새 설치본이 처음 받는 서재라 작게 둔다(정리 노트 시간당 20편 — 약 2시간 반). 편수를 바꾸려면 이 줄과 docs/INSTALL.md 2.2의 날짜 문구를 같이 고친다.
  it("기본 코퍼스는 50편이다", () => {
    expect(CORPUS.length).toBe(50);
  });
});

import { describe, it, expect } from "vitest";
import { searchInMaps, type SearchMap } from "@/viewer/search";

// search는 참조 구현 features/search.js의 시멘틱 포팅:
//  - tm.lower.indexOf(needle, idx) 반복으로 페이지별 매치(대소문자 무시).
//  - 페이지당 최대 200건(참조 while(found.length<200)), 스니펫은 매치 앞뒤 ±40자(flat 슬라이스).
//  - 전 페이지 매치를 하나의 평탄 목록으로(참조는 Map<page,[...]>이나 여기선 {page,start,end,snippet}[]).

function mapOf(page: number, flat: string): SearchMap {
  return { page, flat, lower: flat.toLowerCase() };
}

describe("searchInMaps — 대소문자 무시·오프셋·스니펫", () => {
  it("한 페이지에서 여러 매치의 start/end 오프셋을 찾는다", () => {
    const maps = [mapOf(1, "the cat sat on the mat")];
    const hits = searchInMaps(maps, "the");
    expect(hits).toHaveLength(2);
    expect(hits[0]).toMatchObject({ page: 1, start: 0, end: 3 });
    expect(hits[1]).toMatchObject({ page: 1, start: 15, end: 18 });
  });

  it("대소문자를 무시하고 매치한다", () => {
    const maps = [mapOf(1, "Attention ATTENTION attention")];
    const hits = searchInMaps(maps, "attention");
    expect(hits.map((h) => h.start)).toEqual([0, 10, 20]);
  });

  it("스니펫은 매치 앞뒤 ±40자를 담고 잘림 표시(…)를 붙인다", () => {
    const before = "x".repeat(60);
    const after = "y".repeat(60);
    const flat = `${before}NEEDLE${after}`;
    const hits = searchInMaps([mapOf(1, flat)], "needle");
    expect(hits).toHaveLength(1);
    const s = hits[0].snippet;
    // 매치 원문(대소문자 보존)이 스니펫에 들어간다.
    expect(s).toContain("NEEDLE");
    // 앞뒤 40자만(60자 전부 아님) + 양쪽 잘림 말줄임.
    expect(s.startsWith("…")).toBe(true);
    expect(s.endsWith("…")).toBe(true);
    expect(s).toContain("x".repeat(40));
    expect(s).not.toContain("x".repeat(41));
  });

  it("문서 경계에서는 말줄임을 붙이지 않는다", () => {
    const hits = searchInMaps([mapOf(1, "NEEDLE tail")], "needle");
    expect(hits[0].snippet.startsWith("…")).toBe(false);
  });

  it("여러 페이지의 매치를 페이지 순서대로 모은다", () => {
    const maps = [mapOf(1, "alpha beta"), mapOf(2, "beta gamma beta")];
    const hits = searchInMaps(maps, "beta");
    expect(hits.map((h) => h.page)).toEqual([1, 2, 2]);
    expect(hits).toHaveLength(3);
  });

  it("빈/한 글자 질의는 빈 배열(참조: 두 글자 이상)", () => {
    const maps = [mapOf(1, "aaa")];
    expect(searchInMaps(maps, "")).toEqual([]);
    expect(searchInMaps(maps, "a")).toEqual([]);
    expect(searchInMaps(maps, "  ")).toEqual([]);
  });

  it("매치가 없으면 빈 배열", () => {
    expect(searchInMaps([mapOf(1, "hello world")], "zzz")).toEqual([]);
  });

  it("페이지당 200건 상한을 지킨다", () => {
    // "ab" 300회 → "ab" 매치 300개지만 페이지당 200으로 자른다.
    const flat = "ab".repeat(300);
    const hits = searchInMaps([mapOf(1, flat)], "ab");
    expect(hits).toHaveLength(200);
  });
});

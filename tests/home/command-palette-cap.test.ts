// ⌘K 결과 상한(audit A27) — 논문이 소스 앞쪽을 채워도 태스크·개념이 잘리지 않는다.
import { describe, expect, it } from "vitest";
import { capPerType, mergeAuthorHits } from "@/app/command-palette";
import type { PaletteItem } from "@/app/api/palette/route";

const item = (type: PaletteItem["type"], i: number): PaletteItem => ({
  id: `${type}:${i}`, type, label: `${type} ${i}`, sub: null, href: `/${type}/${i}`, title: `${type} ${i}`, alias: "",
});

describe("capPerType", () => {
  it("논문 50편 + 태스크 1 + 개념 2가 매칭되면 상한 40 안에 태스크·개념이 전부 남는다(순서 유지)", () => {
    const matched = [
      ...Array.from({ length: 50 }, (_, i) => item("paper", i)),
      item("task", 0),
      item("concept", 0),
      item("concept", 1),
    ];
    const got = capPerType(matched, 40);
    expect(got).toHaveLength(40);
    expect(got.filter((i) => i.type === "task").map((i) => i.id)).toEqual(["task:0"]);
    expect(got.filter((i) => i.type === "concept").map((i) => i.id)).toEqual(["concept:0", "concept:1"]);
    expect(got.filter((i) => i.type === "paper")).toHaveLength(37);
    expect(got[0].id).toBe("paper:0"); // 종류 묶음 순서는 원래대로
    expect(got.at(-1)?.id).toBe("concept:1");
  });

  it("상한 이하면 그대로", () => {
    const matched = [item("paper", 0), item("task", 0)];
    expect(capPerType(matched, 40)).toBe(matched);
  });
});

describe("mergeAuthorHits(감사 B5 A111)", () => {
  it("저자 서버 검색 결과를 논문 묶음 바로 뒤에 끼우고 중복 id는 뺀다", () => {
    const matched = [item("paper", 0), item("paper", 1), item("task", 0), item("page", 0)];
    const hits = [item("author", 0), item("author", 1)];
    expect(mergeAuthorHits(matched, hits).map((i) => i.id)).toEqual(["paper:0", "paper:1", "author:0", "author:1", "task:0", "page:0"]);
    expect(mergeAuthorHits(matched, [])).toBe(matched);
    expect(mergeAuthorHits([...matched, item("author", 0)], hits).filter((i) => i.id === "author:0")).toHaveLength(1);
  });
});

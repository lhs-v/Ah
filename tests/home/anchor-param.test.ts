/**
 * 앵커 필터 파라미터 통일(감사 B5 A101 — 판정 ?anchor=). 옛 이름(서재 ?lane= · 태스크 ?area=)은 한 사이클 읽기만 호환.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { ANCHOR_PARAM, readAnchorParam } from "@/app/anchor-param";
import { libraryPath } from "@/app/library/library-view";

describe("readAnchorParam", () => {
  it("?anchor= 를 읽는다(공백·빈 값은 null)", () => {
    expect(ANCHOR_PARAM).toBe("anchor");
    expect(readAnchorParam({ anchor: "a1" })).toBe("a1");
    expect(readAnchorParam({ anchor: "  residual " })).toBe("residual");
    expect(readAnchorParam({ anchor: " " })).toBeNull();
    expect(readAnchorParam({})).toBeNull();
    expect(readAnchorParam({ anchor: ["a1", "a2"] })).toBe("a1");
  });
  it("옛 이름 lane·area도 anchor로 해석한다(리다이렉트 없음) — anchor가 있으면 anchor 우선", () => {
    expect(readAnchorParam({ lane: "a1" })).toBe("a1");
    expect(readAnchorParam({ area: "residual" })).toBe("residual");
    expect(readAnchorParam({ anchor: "new", lane: "old", area: "older" })).toBe("new");
  });
});

describe("서재 주소 — 질의에서 다시 짓는다(2026-11-26: 옛 anchorPatch 대신)", () => {
  it("anchor로만 싣고 옛 이름(lane·area)은 싣지 않는다 — 옛 링크로 들어온 뒤 칩을 바꿔도 옛 필터가 되살아나지 않는다", () => {
    expect(libraryPath({ sort: "added", q: "", anchor: "a1", venue: null })).toBe("/library?anchor=a1");
    expect(libraryPath({ sort: "added", q: "", anchor: null, venue: null })).toBe("/library");
  });
});

describe("발신·수신 전부 ?anchor=", () => {
  const read = (p: string) => fs.readFileSync(path.join(process.cwd(), "src", "app", p), "utf8");
  it("수신: 서재·태스크 목록이 readAnchorParam으로 받고, 서재 복귀 쿼리도 anchor로 싣는다", () => {
    expect(read("library/page.tsx")).toContain("readAnchorParam(sp)");
    expect(read("library/library-view.ts")).toContain("[ANCHOR_PARAM, q.anchor]"); // 서재 복귀(from)·주소 동기화 한 벌
    // 태스크·개념 목록은 앵커 절 공용 부품의 readSectionView로 받는다(그 안이 readAnchorParam — 옛 이름 호환 포함).
    expect(read("tasks/page.tsx")).toContain("readSectionView(");
    expect(read("anchor-sections.tsx")).toContain("readAnchorParam(sp)");
  });
  it("발신: 태스크 상세 '앵커 절 →'와 서재 필터 칩이 anchor를 쓴다 — 화면 코드에 ?lane=·?area= 발신이 없다", () => {
    expect(read("tasks/[slug]/page.tsx")).toContain('anchorSectionLink("/tasks"'); // → /tasks?anchor=<id>&all=1
    expect(read("library-filters.tsx")).toContain("onChange({ anchor: "); // 칩은 질의의 anchor만 바꾼다 — 주소는 library-view가 짓는다
    const files = (function walk(dir: string): string[] {
      return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const p = path.join(dir, e.name);
        return e.isDirectory() ? walk(p) : /\.tsx?$/.test(e.name) ? [p] : [];
      });
    })(path.join(process.cwd(), "src", "app"));
    const bad = files.filter((f) => fs.readFileSync(f, "utf8").split("\n").some((l) => {
      const c = l.trim();
      return !(c.startsWith("//") || c.startsWith("*")) && /[?&](lane|area)=/.test(c);
    }));
    expect(bad.map((f) => path.relative(process.cwd(), f))).toEqual([]);
  });
});

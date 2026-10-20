// 전역 nav 탭 단일 원천(G-3 C) — 5칸 구성·Explore 활성 판정.
import { describe, expect, it } from "vitest";
import { NAV_TABS, isNavTabActive } from "@/app/nav-tabs";

const tab = (term: string) => NAV_TABS.find((t) => t.term === term)!;

describe("NAV_TABS", () => {
  it("5칸: Home·Library·Graph·Explore·Inbox — Explore 목적지는 /concepts(2026-10-20, 전엔 /tasks)", () => {
    expect(NAV_TABS.map((t) => t.term)).toEqual(["home", "library", "graph", "explore", "inbox"]);
    expect(tab("explore").href).toBe("/concepts");
  });
});

describe("isNavTabActive", () => {
  it("Explore는 렌즈 7곳 어디서든 active(감사 B5 A112 — /benchmarks 추가 · 2026-10-20 /anchors 추가)", () => {
    for (const p of ["/anchors", "/tasks", "/tasks/nlp", "/concepts", "/concepts/moe", "/venues", "/venues/confirm", "/authors", "/benchmarks", "/benchmarks/aime", "/institutions", "/institutions/mit"]) {
      expect(isNavTabActive(p, tab("explore")), p).toBe(true);
    }
    expect(isNavTabActive("/library", tab("explore"))).toBe(false);
  });
  it("홈은 정확히 '/'만, 나머지는 세그먼트 경계 prefix", () => {
    expect(isNavTabActive("/", tab("home"))).toBe(true);
    expect(isNavTabActive("/library", tab("home"))).toBe(false);
    expect(isNavTabActive("/library?q=a".split("?")[0], tab("library"))).toBe(true);
    expect(isNavTabActive("/graph", tab("graph"))).toBe(true);
  });
});

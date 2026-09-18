// parent·merged_into 가드(기관 스펙 §3.1·§5.5) — 깊이 ≤ INSTITUTION_MAX_DEPTH(2)·순환 금지·미지 강등. 순수(Map 입력).
// demoted는 구조체 {field, reason}(D2) — apply는 demotionLabel로 사유 문구를 원장 reason에 잇고, T5 API는 length>0이면 409.
import { describe, it, expect } from "vitest";
import { INSTITUTION_MAX_DEPTH } from "@/db/schema";
import { chainDepth, demotionLabel, resolveHierarchy, type HierarchyNode } from "@/institutions/hierarchy-guards";

const nodes = new Map<string, HierarchyNode>([
  ["google", { parentId: null, mergedIntoId: null }],
  ["deepmind", { parentId: "google", mergedIntoId: null }],       // 깊이 2(자기+상위)
  ["brain", { parentId: null, mergedIntoId: "deepmind" }],         // 흡수됨
  ["meta", { parentId: null, mergedIntoId: null }],
]);

describe("chainDepth", () => {
  it("자기 포함 노드 수 · 순환은 Infinity", () => {
    expect(INSTITUTION_MAX_DEPTH).toBe(2);
    expect(chainDepth(nodes, "google")).toBe(1);
    expect(chainDepth(nodes, "deepmind")).toBe(2);
    const cyc = new Map<string, HierarchyNode>([["a", { parentId: "b", mergedIntoId: null }], ["b", { parentId: "a", mergedIntoId: null }]]);
    expect(chainDepth(cyc, "a")).toBe(Infinity);
  });
});
describe("resolveHierarchy — 새 기관(selfId null)", () => {
  it("존재하는 1단 상위·미흡수 흡수처는 통과", () => {
    expect(resolveHierarchy(nodes, null, { parentId: "google", mergedIntoId: null })).toEqual({ parentId: "google", mergedIntoId: null, demoted: [] });
    expect(resolveHierarchy(nodes, null, { parentId: null, mergedIntoId: "meta" })).toEqual({ parentId: null, mergedIntoId: "meta", demoted: [] });
  });
  it("미지 parent → null + unknown · 상위가 이미 2단(deepmind)이면 depth → null", () => {
    expect(resolveHierarchy(nodes, null, { parentId: "nope", mergedIntoId: null })).toEqual({ parentId: null, mergedIntoId: null, demoted: [{ field: "parent", reason: "unknown" }] });
    expect(resolveHierarchy(nodes, null, { parentId: "deepmind", mergedIntoId: null })).toEqual({ parentId: null, mergedIntoId: null, demoted: [{ field: "parent", reason: "depth" }] });
  });
  it("흡수처가 이미 흡수된 기관(brain)이면 체인 금지(depth) → null · 미지 흡수처(unknown) → null · 둘 다 틀리면 demoted 2건(parent 먼저)", () => {
    expect(resolveHierarchy(nodes, null, { parentId: null, mergedIntoId: "brain" })).toEqual({ parentId: null, mergedIntoId: null, demoted: [{ field: "mergedInto", reason: "depth" }] });
    expect(resolveHierarchy(nodes, null, { parentId: null, mergedIntoId: "nope" })).toEqual({ parentId: null, mergedIntoId: null, demoted: [{ field: "mergedInto", reason: "unknown" }] });
    expect(resolveHierarchy(nodes, null, { parentId: "nope", mergedIntoId: "nada" }).demoted).toEqual([{ field: "parent", reason: "unknown" }, { field: "mergedInto", reason: "unknown" }]);
  });
});
describe("resolveHierarchy — 기존 기관(selfId 있음 — T5 재지정 가드용)", () => {
  it("자기 자신(cycle)·순환(상위의 상위가 나 — cycle)·하위 조직 보유 상태의 상위 지정(depth)은 거부(null)", () => {
    expect(resolveHierarchy(nodes, "google", { parentId: "google", mergedIntoId: null })).toMatchObject({ parentId: null, demoted: [{ field: "parent", reason: "cycle" }] });
    expect(resolveHierarchy(nodes, "google", { parentId: "deepmind", mergedIntoId: null })).toMatchObject({ parentId: null, demoted: [{ field: "parent", reason: "cycle" }] });
    // google은 deepmind의 상위 — 여기에 meta를 상위로 붙이면 deepmind 체인이 3 → 거부.
    expect(resolveHierarchy(nodes, "google", { parentId: "meta", mergedIntoId: null })).toMatchObject({ parentId: null, demoted: [{ field: "parent", reason: "depth" }] });
    expect(resolveHierarchy(nodes, "meta", { parentId: null, mergedIntoId: "meta" })).toMatchObject({ mergedIntoId: null, demoted: [{ field: "mergedInto", reason: "cycle" }] });
  });
});
describe("demotionLabel — 사람 문구 1벌(apply 원장 reason·T5 409 detail)", () => {
  it("field·reason별 고정 문구 + names의 slug/id", () => {
    const names = { parentId: "deepmind", mergedIntoId: "brain" };
    expect(demotionLabel({ field: "parent", reason: "unknown" }, names)).toBe("parent 미지 slug 강등: deepmind");
    expect(demotionLabel({ field: "parent", reason: "depth" }, names)).toBe("parent 깊이 초과(deepmind)");
    expect(demotionLabel({ field: "parent", reason: "cycle" }, names)).toBe("parent 순환(deepmind)");
    expect(demotionLabel({ field: "mergedInto", reason: "unknown" }, names)).toBe("mergedInto 미지 slug 강등: brain");
    expect(demotionLabel({ field: "mergedInto", reason: "depth" }, names)).toBe("mergedInto 체인(brain은 이미 흡수됨)");
    expect(demotionLabel({ field: "mergedInto", reason: "cycle" }, names)).toBe("mergedInto 순환(brain)");
  });
});

import { describe, it, expect } from "vitest";
import { buildVenueLanes, NAMED_LANE_MIN } from "@/graph/venue-lanes";

type P = { id: string; venueSlug: string | null; venueShort: string | null };
const mk = (slug: string | null, short: string | null, n: number, base = 0): P[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${slug ?? "none"}-${base + i}`, venueSlug: slug, venueShort: short }));

describe("buildVenueLanes", () => {
  it("편수 임계 3+ 는 명명 레인(각 자기 레인), 편수순", () => {
    const lanes = buildVenueLanes([...mk("neurips", "NeurIPS", 5), ...mk("iclr", "ICLR", 3)]);
    const named = lanes.filter((l) => l.kind === "named");
    expect(named.map((l) => l.slug)).toEqual(["neurips", "iclr"]);
    expect(named[0].count).toBe(5);
  });
  it("1~2편은 소수 기타 한 레인으로 묶고 개별 출처 보존", () => {
    const lanes = buildVenueLanes([...mk("cvpr", "CVPR", 2), ...mk("emnlp", "EMNLP", 1)]);
    const minor = lanes.find((l) => l.kind === "minor")!;
    expect(minor.count).toBe(3);
    expect(minor.members.map((m) => m.slug).sort()).toEqual(["cvpr", "emnlp"]);
    expect(lanes.some((l) => l.kind === "named")).toBe(false);
  });
  it("미게재(null)는 항상 맨 아래 레인", () => {
    const lanes = buildVenueLanes([...mk("neurips", "NeurIPS", 4), ...mk(null, null, 6)]);
    expect(lanes[lanes.length - 1].kind).toBe("unpublished");
    expect(lanes[lanes.length - 1].count).toBe(6);
  });
  it("동적 승격/강등: 2편이면 minor, 3편이면 named로 이동", () => {
    expect(buildVenueLanes(mk("x", "X", 2)).find((l) => l.kind === "named" && l.slug === "x")).toBeUndefined();
    expect(buildVenueLanes(mk("x", "X", 2)).find((l) => l.kind === "minor")!.members[0].slug).toBe("x");
    expect(buildVenueLanes(mk("x", "X", 3)).find((l) => l.kind === "named")!.slug).toBe("x");
  });
  it("빈 입력·전부 미게재도 안전", () => {
    expect(buildVenueLanes([])).toEqual([]);
    const all = buildVenueLanes(mk(null, null, 3));
    expect(all).toHaveLength(1);
    expect(all[0].kind).toBe("unpublished");
  });
  it("NAMED_LANE_MIN 은 3(임계 단일 원천)", () => {
    expect(NAMED_LANE_MIN).toBe(3);
  });
  it("같은 편수 출처는 slug 오름차순", () => {
    const lanes = buildVenueLanes([...mk("zebra", "Z", 3), ...mk("alpha", "A", 3)]);
    const named = lanes.filter((l) => l.kind === "named");
    expect(named.map((l) => l.slug)).toEqual(["alpha", "zebra"]);
  });
});

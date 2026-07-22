/** venue 렌즈 목록(§9 소비자) — 순수 빌더: 행 구성·미게재 동등 행·비고 분해·하중 점유율. */
import { describe, it, expect } from "vitest";
import { buildVenueLens, NONE_SLUG, type VenueLensVenue, type VenueLensPaper } from "@/insights/venue-lens";
// (G-3 G: venue-shift 파이프 삭제 — UNPUBLISHED의 원천은 venue-constants.)
import { UNPUBLISHED } from "@/insights/venue-constants";

const VENUES: VenueLensVenue[] = [
  { slug: "neurips", shortName: "NeurIPS", fullName: "Neural Information Processing Systems", kind: "conference" },
  { slug: "iclr", shortName: "ICLR", fullName: "International Conference on Learning Representations", kind: "conference" },
  { slug: "nature", shortName: "Nature", fullName: "Nature", kind: "journal" },
];

function papers(): VenueLensPaper[] {
  const out: VenueLensPaper[] = [];
  const push = (slug: string | null, note: string | null, n: number) => {
    for (let i = 0; i < n; i++) out.push({ venueSlug: slug, venueNote: note });
  };
  push("neurips", null, 5);
  push("neurips", "oral", 2);
  push("neurips", "spotlight", 1);
  push("iclr", null, 3);
  push(null, null, 6); // 미게재
  return out;
}

describe("buildVenueLens", () => {
  it("편수순 정렬 + 미게재는 같은 규칙의 나란한 행(동등 비교)", () => {
    const rows = buildVenueLens(VENUES, papers(), []);
    expect(rows.map((r) => r.slug)).toEqual(["neurips", NONE_SLUG, "iclr"]);
    const none = rows.find((r) => r.slug === NONE_SLUG)!;
    expect(none.shortName).toBe(UNPUBLISHED);
    expect(none.paperCount).toBe(6);
    expect(none.kind).toBeNull();
  });
  it("편수 0 정본은 숨긴다(라벨 재조정 잔행 노이즈)", () => {
    const rows = buildVenueLens(VENUES, papers(), []);
    expect(rows.find((r) => r.slug === "nature")).toBeUndefined();
  });
  it("비고 라벨 분해 — 빈도순(oral 2 > spotlight 1)", () => {
    const rows = buildVenueLens(VENUES, papers(), []);
    const neurips = rows.find((r) => r.slug === "neurips")!;
    expect(neurips.paperCount).toBe(8);
    expect(neurips.noteCounts).toEqual([
      { note: "oral", n: 2 },
      { note: "spotlight", n: 1 },
    ]);
  });
  it("하중 점유율 — 편수가 아니라 load 공급 기준·미게재도 계상", () => {
    const rows = buildVenueLens(VENUES, papers(), [
      { venueSlug: "iclr", n: 60 },
      { venueSlug: null, n: 30 },
      { venueSlug: "neurips", n: 10 },
    ]);
    expect(rows.find((r) => r.slug === "iclr")!.loadPct).toBe(60);
    expect(rows.find((r) => r.slug === NONE_SLUG)!.loadPct).toBe(30);
    expect(rows.find((r) => r.slug === "neurips")!.loadPct).toBe(10);
  });
  it("load 0 전체면 pct 0(0 나눗셈 방어)", () => {
    const rows = buildVenueLens(VENUES, papers(), []);
    expect(rows.every((r) => r.loadPct === 0)).toBe(true);
  });
});

/** 출처 이동 카드(§9 소비자) — 순수 빌더: 동등 버킷·헤드라인·하중 점유율. */
import { describe, it, expect } from "vitest";
import { buildVenueShift, UNPUBLISHED, type VenueShiftRow } from "@/insights/venue-shift";

const NOW = new Date("2026-07-18T00:00:00Z");

function rows(): VenueShiftRow[] {
  const out: VenueShiftRow[] = [];
  // ym = 6월 고정 — NOW(2026-07) 기준 2025-06은 24개월 창 안, 2022-06은 밖(월 단위 창 검증).
  const push = (year: number, v: string | null, n: number) => {
    for (let i = 0; i < n; i++) out.push({ year, ym: year * 12 + 5, venueShort: v });
  };
  push(2020, "NeurIPS", 4); push(2020, "ICLR", 3); push(2020, null, 1);
  push(2022, "NeurIPS", 3); push(2022, "ICML", 2); push(2022, null, 2);
  push(2025, null, 7); push(2025, "NeurIPS", 2); push(2025, "EMNLP", 1);
  return out;
}

describe("buildVenueShift", () => {
  it("버킷 = 상위 학회 + 미게재 + 기타(동등 비교 — 이항 대비 아님)", () => {
    const r = buildVenueShift(rows(), [], NOW);
    expect(r.bucketLabels).toContain(UNPUBLISHED);
    expect(r.bucketLabels).toContain("기타");
    expect(r.bucketLabels[0]).toBe("NeurIPS"); // 빈도 1위 학회가 첫 버킷
    const y2025 = r.years.find((y) => y.year === 2025)!;
    expect(y2025.total).toBe(10);
    expect(y2025.buckets.find((b) => b.label === UNPUBLISHED)?.n).toBe(7);
  });
  it("헤드라인 — 최근 24개월 최다 출처 서술형·학회 최다 병기", () => {
    const r = buildVenueShift(rows(), [], NOW);
    expect(r.headline).toContain("미게재");
    expect(r.headline).toContain("학회 최다: NeurIPS");
  });
  it("표본 5편 미만이면 헤드라인 유보", () => {
    const r = buildVenueShift([{ year: 2025, ym: 2025 * 12 + 5, venueShort: null }], [], NOW);
    expect(r.headline).toContain("표본");
  });
  it("top 버킷은 최근 우선(07-18 리뷰) — 전기간 소수여도 최근 부상 학회가 든다", () => {
    const r = buildVenueShift(rows(), [], NOW);
    // EMNLP는 전기간 1편(ICLR 3·ICML 2보다 적음)이지만 최근 24개월 유일 등장 학회 2위
    expect(r.bucketLabels.indexOf("EMNLP")).toBeLessThan(r.bucketLabels.indexOf("ICLR"));
  });
  it("하중 점유율 — 편수가 아니라 load 간선 공급원 기준 정렬", () => {
    const r = buildVenueShift(rows(), [
      { venueShort: "NeurIPS", n: 50 },
      { venueShort: null, n: 30 },
      { venueShort: "ICLR", n: 20 },
    ], NOW);
    expect(r.loadShares[0]).toEqual({ label: "NeurIPS", pct: 50 });
    expect(r.loadShares[1].label).toBe(UNPUBLISHED);
  });
});

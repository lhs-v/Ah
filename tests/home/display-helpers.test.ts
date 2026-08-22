/**
 * 화면 공용 표시 헬퍼(src/app/display-helpers) — S-Task C3에서 ingest로부터 이동한 순수 함수.
 * parseLeaderboard 케이스는 tests/ingest/cwc.test.ts에서 그대로 따라왔다(동작 불변 핀).
 * venueLabel은 이동 전 무테스트였다 — 이동을 계기로 계약(정본 우선·연도 조건부·폴백)을 핀.
 */
import { describe, it, expect } from "vitest";
import { venueLabel, parseLeaderboard } from "@/app/display-helpers";

describe("venueLabel — 표시 라벨(§9)", () => {
  it("정본 우선: 약칭 + 연도(있을 때만) + note", () => {
    expect(venueLabel({ shortName: "NeurIPS", venueYear: 2025, venueNote: "oral" })).toBe("NeurIPS 2025 · oral");
    expect(venueLabel({ shortName: "NeurIPS", venueYear: 2025 })).toBe("NeurIPS 2025");
    // 연도 미확정(conferences 채널만 확정)이면 무연도 — arXiv 연도 폴백은 07-18 리뷰로 금지.
    expect(venueLabel({ shortName: "ICLR", fallbackVenue: "iclr 2024 poster" })).toBe("ICLR");
  });
  it("정본 없으면 원문 venue 문자열 폴백, 그것도 없으면 null", () => {
    expect(venueLabel({ fallbackVenue: "Journal of Foo" })).toBe("Journal of Foo");
    expect(venueLabel({})).toBeNull();
  });
});

describe("parseLeaderboard — leaderboard_ranks 표시용 파싱 (07-17)", () => {
  it("데이터셋별 순위를 rank 오름차순으로 뽑는다(실측 구조: best_rank·best_metric·dataset_name)", () => {
    const rows = parseLeaderboard([
      { best_rank: 2, best_metric: "Accuracy", dataset_name: "CIFAR-100", dataset_slug: "cifar-100" },
      { best_rank: 1, best_metric: "Accuracy", dataset_name: "CIFAR-10", dataset_slug: "cifar-10" },
    ]);
    expect(rows).toEqual([
      { dataset: "CIFAR-10", rank: 1, metric: "Accuracy" },
      { dataset: "CIFAR-100", rank: 2, metric: "Accuracy" },
    ]);
  });
  it("비배열·결손 항목은 조용히 생략(원문 jsonb 방어)", () => {
    expect(parseLeaderboard(null)).toEqual([]);
    expect(parseLeaderboard("junk")).toEqual([]);
    expect(parseLeaderboard([{ dataset_name: "X" }, { best_rank: 3, dataset_name: null, best_metric: null }]))
      .toEqual([{ dataset: null, rank: 3, metric: null }]);
  });
});

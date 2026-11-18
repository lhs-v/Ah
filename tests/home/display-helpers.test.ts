/**
 * 화면 공용 표시 헬퍼(src/app/display-helpers) — S-Task C3에서 ingest로부터 이동한 순수 함수.
 * parseLeaderboard 케이스는 tests/ingest/cwc.test.ts에서 그대로 따라왔다(동작 불변 핀).
 * venueLabel은 이동 전 무테스트였다 — 이동을 계기로 계약(정본 우선·연도 조건부·폴백)을 핀.
 */
import { describe, it, expect } from "vitest";
import { venueLabel, parseLeaderboard, metaSourceBadge, primarySourceBadge } from "@/app/display-helpers";
import { META_SOURCES } from "@/db/schema";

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

/**
 * 메타 폴백 사슬(2026-09-20)의 **유일한 표시 규칙** — 논문 페이지 헤더와 서재 행이 같은 말을 쓴다.
 * 사람에게 버튼을 주지 않기로 한 대신(확인 카드 없음), 어디서 온 서지인지는 배지로 밝힌다.
 */
describe("metaSourceBadge — S2 밖 경로만 배지", () => {
  it("arxiv_api = arXiv 서지(S2 미색인)", () => {
    expect(metaSourceBadge("arxiv_api")).toEqual({ label: "서지는 arXiv에서(Semantic Scholar에 없음)", tone: "muted" });
  });

  it("pdf_only = 서지 미확인(S2·arXiv 없음) — 눈에 띄는 톤", () => {
    expect(metaSourceBadge("pdf_only")).toEqual({ label: "서지 미확인(Semantic Scholar·arXiv에 없음)", tone: "gold" });
  });

  it("S2 경로 3종과 null은 배지 없음(평시 화면에 군더더기를 늘리지 않는다)", () => {
    expect(metaSourceBadge("arxiv_id")).toBeNull();
    expect(metaSourceBadge("title_match")).toBeNull();
    expect(metaSourceBadge("manual")).toBeNull();
    expect(metaSourceBadge(null)).toBeNull();
  });

  it("META_SOURCES 전량을 받아도 터지지 않는다(값이 늘면 여기서 문구를 정한다)", () => {
    for (const s of META_SOURCES) expect(() => metaSourceBadge(s)).not.toThrow();
  });
});

/**
 * 주 태스크 근거 배지(2026-09-20 자동 분류) — metaSourceBadge와 같은 규율: 설명이 필요한 경로만
 * 말하고 평시(사람이 직접 고른 배치)는 침묵한다.
 */
describe("primarySourceBadge", () => {
  it("note_auto는 정리 노트를 보고 자동으로 골랐다고 말한다(쉬운 말 — 2026-11-18 · 태스크 고치기 접힘 안)", () => {
    expect(primarySourceBadge("note_auto")).toEqual({ label: "정리 노트를 보고 자동으로 고름" });
  });

  it("cwc는 가져온 곳의 이름을 줄이지 않고 말한다", () => {
    expect(primarySourceBadge("cwc")).toEqual({ label: "Papers with Code에서 가져옴" });
  });

  it("manual·어휘 밖 값·null은 배지 없음(사람이 고른 배치는 설명이 필요 없다)", () => {
    expect(primarySourceBadge("manual")).toBeNull();
    // paper_tasks.source 어휘는 3종뿐 — "note"(개념·벤치마크 링크)는 태스크 칩에 오지 않는다.
    expect(primarySourceBadge("note")).toBeNull();
    expect(primarySourceBadge(null)).toBeNull();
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

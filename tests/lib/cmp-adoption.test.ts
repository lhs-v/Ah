// 감사 B6(이월 2) — src의 로케일 문자열 비교를 전부 cmpStr(UTF-16 코드유닛)로 바꿨다. 동률 가르기가 대소문자·한글이
// 섞인 텍스트를 만나면 순서가 바뀐다 — 그 행위 변경을 대표 소비처 셋으로 기록한다(이름 드롭다운·리더보드·범례).
import { describe, it, expect } from "vitest";
import { aliasReassignOptions, NEW_INSTITUTION_VALUE } from "@/app/institutions/institution-labels";
import { parseLeaderboard } from "@/app/display-helpers";
import { topAreaLabels } from "@/graph/area-legend";

describe("cmpStr 합류 — 행위 변경 기록(전엔 로케일 순: 소문자가 대문자 앞, 대소문자 무시)", () => {
  it("기관 재지정 드롭다운 — 이름 코드유닛 오름(대문자 이름이 소문자 이름 앞) + 센티넬 맨 끝", () => {
    const opts = aliasReassignOptions([
      { institutionId: "1", name: "mila" }, { institutionId: "2", name: "Meta" }, { institutionId: "3", name: "카이스트" }, { institutionId: "4", name: "MIT" },
    ]);
    // 로케일 순이었다면 Meta · mila · MIT · 카이스트.
    expect(opts.map((o) => o.label)).toEqual(["MIT", "Meta", "mila", "카이스트", "새 기관…"]);
    expect(opts.at(-1)!.value).toBe(NEW_INSTITUTION_VALUE);
  });

  it("리더보드 — 같은 순위는 데이터셋 코드유닛 오름", () => {
    const rows = parseLeaderboard([
      { best_rank: 1, dataset_name: "imagenet" }, { best_rank: 1, dataset_name: "COCO" }, { best_rank: 1, dataset_name: "ade20k" },
    ]);
    // 로케일 순이었다면 ade20k · COCO · imagenet.
    expect(rows.map((r) => r.dataset)).toEqual(["COCO", "ade20k", "imagenet"]);
  });

  it("Area 범례 — 같은 편수는 이름 코드유닛 오름(전엔 \"ko\" 로케일)", () => {
    const { rows } = topAreaLabels([
      { key: "a", name: "vision", hue: "", count: 2 }, { key: "b", name: "NLP", hue: "", count: 2 }, { key: "c", name: "강화학습", hue: "", count: 2 },
    ], 3);
    // "ko" 로케일이었다면 한글이 라틴 앞: 강화학습 · NLP · vision.
    expect(rows.map((r) => r.name)).toEqual(["NLP", "vision", "강화학습"]);
  });
});

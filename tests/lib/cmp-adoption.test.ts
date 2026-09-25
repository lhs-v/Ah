// 감사 B6(이월 2) — src의 로케일 문자열 비교를 전부 cmpStr(UTF-16 코드유닛)로 바꿨다. 동률 가르기가 대소문자·한글이
// 섞인 텍스트를 만나면 순서가 바뀐다 — 그 행위 변경을 대표 소비처 셋으로 기록한다(이름 드롭다운·리더보드·범례).
import { describe, it, expect } from "vitest";
import { aliasReassignOptions, NEW_INSTITUTION_VALUE } from "@/app/institutions/institution-labels";
import { parseLeaderboard } from "@/app/display-helpers";
import { topAreaLabels } from "@/graph/area-legend";
import { eq } from "drizzle-orm";
import { authors } from "@/db/schema";
import { topAuthors } from "@/graph/top-authors";
import { createTestDb } from "../helpers/db";
import { linkAuthor, seedAuthorRow, seedPaper } from "../institutions/fixture";

describe("cmpStr 합류 — 행위 변경 기록(전엔 실행 환경 로케일에 따라 달랐던 순서)", () => {
  it("기관 재지정 드롭다운 — 이름 코드유닛 오름(대문자 이름이 소문자 이름 앞) + 센티넬 맨 끝", () => {
    const opts = aliasReassignOptions([
      { institutionId: "1", name: "mila" }, { institutionId: "2", name: "Meta" }, { institutionId: "3", name: "카이스트" }, { institutionId: "4", name: "MIT" },
    ]);
    // 로케일에 따라 달랐던 순서(예: en에서는 Meta · mila · MIT · 카이스트).
    expect(opts.map((o) => o.label)).toEqual(["MIT", "Meta", "mila", "카이스트", "새 기관…"]);
    expect(opts.at(-1)!.value).toBe(NEW_INSTITUTION_VALUE);
  });

  it("리더보드 — 같은 순위는 데이터셋 코드유닛 오름", () => {
    const rows = parseLeaderboard([
      { best_rank: 1, dataset_name: "imagenet" }, { best_rank: 1, dataset_name: "COCO" }, { best_rank: 1, dataset_name: "ade20k" },
    ]);
    // 로케일에 따라 달랐던 순서(예: en에서는 ade20k · COCO · imagenet).
    expect(rows.map((r) => r.dataset)).toEqual(["COCO", "ade20k", "imagenet"]);
  });

  it("Area 범례 — 같은 편수는 이름 코드유닛 오름(전엔 \"ko\" 로케일)", () => {
    const { rows } = topAreaLabels([
      { key: "a", name: "vision", hue: "", count: 2 }, { key: "b", name: "NLP", hue: "", count: 2 }, { key: "c", name: "강화학습", hue: "", count: 2 },
    ], 3);
    // 전엔 "ko" 로케일을 명시했다 — ICU ko 규칙에서는 한글이 라틴 앞(강화학습 · NLP · vision).
    expect(rows.map((r) => r.name)).toEqual(["NLP", "vision", "강화학습"]);
  });

  it("저자 Top-N(수확 대상) — 편수·인용수 동률이면 이름 코드유닛이 절단을 정한다", async () => {
    const db = await createTestDb();
    const p1 = await seedPaper(db, { title: "P1" });
    const p2 = await seedPaper(db, { title: "P2" });
    const ids: Record<string, string> = {};
    for (const n of ["zoe", "Yan", "adam"]) ids[n] = await seedAuthorRow(db, n.toLowerCase(), { name: n });
    for (const id of Object.values(ids)) await db.update(authors).set({ citationCount: 50 }).where(eq(authors.id, id));
    await linkAuthor(db, p1, ids.zoe, 0, null);
    await linkAuthor(db, p1, ids.Yan, 1, null);
    await linkAuthor(db, p2, ids.adam, 0, null);
    // 셋 다 1편·인용 50 — 코드유닛 순 Yan · adam · zoe에서 상위 2 절단(en 로케일이었다면 adam · Yan).
    expect((await topAuthors(db, 2)).global.map((r) => r.name)).toEqual(["Yan", "adam"]);
  });
});

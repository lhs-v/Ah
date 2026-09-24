// tests/institutions/trajectory.test.ts
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { paperTasks } from "@/db/schema";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import { institutionTrajectory } from "@/institutions/trajectory";
import { loadPaperAnchors } from "@/anchors/load";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "./fixture";

describe("institutionTrajectory — 연도 × 앵커(anchorId · 잔여 = residual 꼬리) (§7)", () => {
  it("키 = anchorId · 비primary 링크도 소속 재료 · 벡터 없음·문턱 미달 = residual · 연도 asc → 앵커 position asc(residual 꼬리) · view 주입 = 자체 로드", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    await seedAlias(db, "Google", g);
    const a = await seedAuthorRow(db, "a");
    const mk = async (title: string, date: string | null) => { const p = await seedPaper(db, { title, date }); await linkAuthor(db, p, a, 0, "Google"); return p; };
    const p1 = await mk("P1", "2023-01-01"); const p2 = await mk("P2", "2023-05-01"); const p3 = await mk("P3", "2023-06-01");
    const p4 = await mk("P4", "2024-01-01"); const p5 = await mk("P5", "2024-02-01");
    await mk("P6", "2024-03-01");     // 벡터 없음 → residual(R3)
    await mk("P-nodate", null);        // 연도 없음 → 궤적 제외
    for (const p of [p1, p2, p5]) await seedPaperVector(db, p, axis(0, 3));
    await seedPaperVector(db, p3, axis(1, 3));
    await seedPaperVector(db, p4, axis(2, 3));  // 어느 앵커와도 문턱 미달 → residual
    const lm = await seedTaskAnchor(db, { slug: "language-modeling", paperIds: [p1, p2] });    // position 0
    await db.insert(paperTasks).values({ paperId: p5, taskId: lm.taskId, isPrimary: false });  // 비primary도 링크 재료
    const ic = await seedTaskAnchor(db, { slug: "image-classification", paperIds: [p3] });     // position 1
    await rebuildPaperInstitutions(db);
    const expected = [
      { year: "2023", area: lm.anchorId, count: 2 },
      { year: "2023", area: ic.anchorId, count: 1 },
      { year: "2024", area: lm.anchorId, count: 1 },
      { year: "2024", area: RESIDUAL_ANCHOR.key, count: 2 },
    ];
    expect(await institutionTrajectory(db, g)).toEqual(expected);
    expect(await institutionTrajectory(db, g, await loadPaperAnchors(db))).toEqual(expected);
  });

  it("흡수된 기관 id로 물으면 흡수처의 궤적(합산) · 앵커 0이면 전부 residual · 링크 없는 기관은 []", async () => {
    const db = await createTestDb();
    const meta = await seedInstitution(db, "meta");
    const fair = await seedInstitution(db, "fair", { mergedIntoId: meta });
    await seedAlias(db, "FAIR", fair);
    const a = await seedAuthorRow(db, "a");
    await linkAuthor(db, await seedPaper(db, { title: "P", date: "2022-01-01" }), a, 0, "FAIR");
    await rebuildPaperInstitutions(db);
    expect(await institutionTrajectory(db, fair)).toEqual([{ year: "2022", area: RESIDUAL_ANCHOR.key, count: 1 }]);
    expect(await institutionTrajectory(db, meta)).toEqual([{ year: "2022", area: RESIDUAL_ANCHOR.key, count: 1 }]);
    expect(await institutionTrajectory(db, await seedInstitution(db, "empty"))).toEqual([]);
  });
});

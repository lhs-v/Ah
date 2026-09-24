/** 서재 칩·행 라벨·빈 상태(앵커 묶음 §3 — 서재 칩 = 앵커, 앵커 0이면 안내 한 줄: M15). 서버 페이지 대신 순수 조립을 검사한다. */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { loadPaperAnchors } from "@/anchors/load";
import { RESIDUAL_ANCHOR, hueForPosition } from "@/anchors/palette";
import { libraryAnchors, LIBRARY_NO_ANCHOR_HINT } from "@/app/library-anchors";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";

const RESIDUAL_CHIP = { key: RESIDUAL_ANCHOR.key, name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue };

describe("libraryAnchors", () => {
  it("앵커 0 → 칩은 잔여 하나 · 모든 행 잔여 · 안내 한 줄(논문 0편이면 안내 없음 — 업로드 안내가 먼저)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    const view = await loadPaperAnchors(db);
    const lib = libraryAnchors(view, [p.id]);
    expect(lib.chips).toEqual([RESIDUAL_CHIP]);
    expect(lib.labelOf(p.id)).toEqual(RESIDUAL_CHIP);
    expect(lib.emptyHint).toBe(LIBRARY_NO_ANCHOR_HINT);
    expect(libraryAnchors(view, []).emptyHint).toBeNull();
  });

  it("칩 키 = anchorId · 순서 = 앵커 position · 서재에 소속 논문이 있는 앵커만 · 잔여 꼬리 · 안내 없음", async () => {
    const db = await createTestDb();
    const mk = async (t: string) => (await db.insert(papers).values({ title: t }).returning())[0];
    const a1 = await mk("A1"); const b1 = await mk("B1"); const r1 = await mk("R1");
    await seedPaperVector(db, a1.id, axis(0, 3)); await seedPaperVector(db, b1.id, axis(1, 3)); await seedPaperVector(db, r1.id, axis(2, 3));
    const a = await seedTaskAnchor(db, { slug: "alpha", name: "Alpha", paperIds: [a1.id] });
    const b = await seedTaskAnchor(db, { slug: "beta", name: "Beta", paperIds: [b1.id] });
    await seedTaskAnchor(db, { slug: "gamma", name: "Gamma", paperIds: [] });   // 재료 0 → 소속 논문 없음 → 칩 없음
    const lib = libraryAnchors(await loadPaperAnchors(db), [a1.id, b1.id, r1.id]);
    expect(lib.chips.map((c) => c.key)).toEqual([a.anchorId, b.anchorId, RESIDUAL_ANCHOR.key]);
    expect(lib.labelOf(b1.id)).toEqual({ key: b.anchorId, name: "Beta", hue: hueForPosition(1) });
    expect(lib.labelOf(r1.id)).toEqual(RESIDUAL_CHIP);
    expect(lib.emptyHint).toBeNull();
  });
});

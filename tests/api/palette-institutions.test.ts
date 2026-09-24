/**
 * ⌘K 팔레트 기관 항목(기관 후속 ②) — institutionPaletteItems(db). 흡수된 기관(merged_into)은 자기 항목이 없고
 * 그 slug·name·별칭 raw가 흡수처 alias로 접힌다(사슬 끝까지 — 리뷰 m1). pending 제외 — "기관 아님"은 institution_id null이라 빠진다.
 * sub = "기관 · N편"(paper_institutions 편수). 정렬 편수 desc → name asc.
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { paperInstitutions } from "@/db/schema";
import { institutionPaletteItems } from "@/app/api/palette/institutions";
import { seedAlias, seedInstitution, seedPaper } from "../institutions/fixture";

describe("institutionPaletteItems", () => {
  it("흡수된 기관은 항목 없음 · 그 slug·name·별칭은 흡수처 alias로(사슬 끝까지) · sub 편수 · href /institutions/<slug>", async () => {
    const db = await createTestDb();
    const meta = await seedInstitution(db, "meta", { name: "Meta" });
    const fair = await seedInstitution(db, "fair", { name: "FAIR", mergedIntoId: meta });
    await seedAlias(db, "Meta AI", meta, { source: "rule" });
    await seedAlias(db, "Facebook AI Research", meta, { source: "llm" });
    const old = await seedInstitution(db, "facebook-ai", { name: "Facebook AI", mergedIntoId: fair }); // old → fair → meta
    await seedAlias(db, "FAIR Paris", fair, { source: "manual" }); // 흡수된 기관의 별칭 → 흡수처(meta)로 접힌다
    await seedAlias(db, "FB AI", old, { source: "rule" });
    await seedAlias(db, "Unknown Lab", null, { source: "pending" });
    const p1 = await seedPaper(db, { title: "P1" });
    const p2 = await seedPaper(db, { title: "P2" });
    await db.insert(paperInstitutions).values([
      { paperId: p1, institutionId: meta, via: "author_affiliation", authorCount: 2 },
      { paperId: p2, institutionId: meta, via: "paper_org", authorCount: 0 },
    ]);
    const items = await institutionPaletteItems(db);
    expect(items).toHaveLength(1);
    const [it0] = items;
    expect(it0).toMatchObject({
      id: "institution:meta", type: "institution", label: "Meta", title: "Meta",
      sub: "기관 · 2편", href: "/institutions/meta",
    });
    // slug + 흡수된 기관 slug·name(slug 오름) + 별칭 raw(코드유닛 오름) — pending 별칭은 없다.
    expect(it0.alias).toBe("meta facebook-ai Facebook AI fair FAIR FAIR Paris FB AI Facebook AI Research Meta AI");
  });

  it("편수 desc → name asc · 링크 없는 기관은 0편 · pending 원장 행은 alias에 없다", async () => {
    const db = await createTestDb();
    await seedInstitution(db, "b", { name: "Beta" });
    await seedInstitution(db, "a", { name: "Alpha" });
    const z = await seedInstitution(db, "z", { name: "Zeta" });
    await seedAlias(db, "Zeta Pending", z, { source: "pending" }); // 방어: pending이 기관을 가리켜도 싣지 않는다
    const p = await seedPaper(db, { title: "P" });
    await db.insert(paperInstitutions).values({ paperId: p, institutionId: z, via: "author_affiliation", authorCount: 1 });
    const items = await institutionPaletteItems(db);
    expect(items.map((i) => [i.label, i.sub])).toEqual([["Zeta", "기관 · 1편"], ["Alpha", "기관 · 0편"], ["Beta", "기관 · 0편"]]);
    expect(items[0].alias).toBe("z");
  });
});

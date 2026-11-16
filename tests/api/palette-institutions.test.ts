/**
 * ⌘K 팔레트 기관 항목(기관 후속 ②) — institutionPaletteItems(db). 흡수된 기관(merged_into)은 자기 항목이 없고
 * 그 slug·name·별칭 raw가 흡수처 alias로 접힌다(사슬 끝까지 — 리뷰 m1). pending 제외 — "기관 아님"은 institution_id null이라 빠진다.
 * 지금 어디에도 없는 표기(occurrences.ts — S2 프로필 시절 옛 표기)도 alias에 없다(§15.6). sub = "기관 · N편"(paper_institutions 편수) —
 * 산하를 둔 기관은 "기관 · 계열 전체 N편 · 직접 M편"(family.ts). 정렬 첫 수 desc → name asc.
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { paperInstitutions } from "@/db/schema";
import { institutionPaletteItems } from "@/app/api/palette/institutions";
import { seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "../institutions/fixture";

/** 표기가 지금 쓰이게 — 저자 현재 소속으로 한 번(등장 한 벌이 센다 · 논문·링크는 건드리지 않는다). */
let occ = 0;
const occur = async (db: TestDb, ...raws: string[]) => {
  for (const raw of raws) await seedAuthorRow(db, `occ-${occ++}`, { currentAffiliation: raw });
};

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
    await occur(db, "Meta AI", "Facebook AI Research", "FAIR Paris", "FB AI");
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

  // 11-16 행위 변경: 전엔 "기관 · 직접 링크 수"뿐이라 Google이 팔레트에서 16편(사람 보기 50편과 갈렸다).
  it("산하를 둔 기관은 계열 전체(두 자식에 걸린 논문 1편)·직접 두 수 · 정렬은 계열 전체 · 잎은 그대로", async () => {
    const db = await createTestDb();
    const google = await seedInstitution(db, "google", { name: "Google" });
    const gdm = await seedInstitution(db, "google-deepmind", { name: "Google DeepMind", parentId: google });
    const gr = await seedInstitution(db, "google-research", { name: "Google Research", parentId: google });
    const mit = await seedInstitution(db, "mit", { name: "MIT" });
    const [p1, p2, p3, p4, p5] = await Promise.all(["P1", "P2", "P3", "P4", "P5"].map((title) => seedPaper(db, { title })));
    await db.insert(paperInstitutions).values([
      { paperId: p1, institutionId: gdm, via: "author_affiliation", authorCount: 1 },
      { paperId: p1, institutionId: gr, via: "author_affiliation", authorCount: 1 }, // 두 자식에 함께
      { paperId: p2, institutionId: gdm, via: "author_affiliation", authorCount: 1 },
      { paperId: p3, institutionId: google, via: "paper_org", authorCount: 0 },
      { paperId: p4, institutionId: mit, via: "author_affiliation", authorCount: 1 },
      { paperId: p5, institutionId: mit, via: "author_affiliation", authorCount: 1 },
    ]);
    const items = await institutionPaletteItems(db);
    expect(items.map((i) => [i.label, i.sub])).toEqual([
      ["Google", "기관 · 계열 전체 3편 · 직접 1편"], // 더하면 1 + 2 + 1 = 4
      ["Google DeepMind", "기관 · 2편"],
      ["MIT", "기관 · 2편"],
      ["Google Research", "기관 · 1편"],
    ]);
  });

  it("지금 어디에도 없는 표기(S2 시절 옛 표기)는 alias에 없다 — 행은 남는다", async () => {
    const db = await createTestDb();
    const anthropic = await seedInstitution(db, "anthropic", { name: "Anthropic" });
    await seedAlias(db, "Anthropic PBC", anthropic, { source: "llm" });
    await seedAlias(db, "Stanford University", anthropic, { source: "llm" }); // 옛 S2 값이 잘못 접힌 채 남은 행 — 등장 0
    await occur(db, "Anthropic PBC");
    const [item] = await institutionPaletteItems(db);
    expect(item.alias).toBe("anthropic Anthropic PBC");
  });
});

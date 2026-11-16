/**
 * 같은 이름 중복 기관 합치기(duplicate-merge.ts — 한 번, 사용자 2026-11-16 "합치기" 승인) — PGlite 실DB.
 *   무리 = 흡수되지 않은 기관의 비교 키(same-name.ts) · 정본 = 서재 링크 → 프로필 → 별칭 → slug 충돌 접미 · 흡수는 relations.ts(merged_into · source
 *   user · 근거 = 사유·무리) · 끝에 재구축(같은 논문이 두 행에 걸렸으면 한 링크) · 보수: 산하·흡수된 기관이 있거나 상위가 다른 행은 남기고 알린다 ·
 *   괄호 속만 다른 쌍은 무리가 아니라 보고만 · 셈만은 되감는다(쓰기 0) · 다시 돌리면 쓰기 0.
 */
import { describe, it, expect } from "vitest";
import { asc, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { entityRelations, institutions, paperInstitutions } from "@/db/schema";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import { DUPLICATE_MERGE_REASON, compareCanonical, runDuplicateMerge, type DuplicateMember } from "@/institutions/duplicate-merge";
import { loadInstitutionRelations } from "@/institutions/relations";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "./fixture";

async function seed(db: TestDb) {
  const princeton = await seedInstitution(db, "princeton-university", { name: "Princeton University" });
  const princeton2 = await seedInstitution(db, "princeton-university-2", { name: "Princeton University" });
  await seedInstitution(db, "princeton-old", { name: "Princeton University", mergedIntoId: princeton }); // 이미 흡수된 같은 이름 — 무리에 들지 않는다
  const theChicago = await seedInstitution(db, "the-university-of-chicago", { name: "The University of Chicago" });
  const chicago = await seedInstitution(db, "university-of-chicago", { name: "University of Chicago" });
  await db.update(institutions).set({ profileCheckedAt: new Date("2026-11-01T00:00:00Z") }).where(eq(institutions.id, chicago));
  const ucsd = await seedInstitution(db, "university-of-california-san-diego", { name: "University of California San Diego" });
  const ucsd2 = await seedInstitution(db, "university-of-california-san-diego-2", { name: "University of California, San Diego" });
  const meta = await seedInstitution(db, "meta", { name: "Meta" });
  const google = await seedInstitution(db, "google", { name: "Google" });
  await seedInstitution(db, "reality-labs", { name: "Reality Labs", parentId: meta });
  await seedInstitution(db, "reality-labs-2", { name: "Reality Labs", parentId: google }); // 상위가 다르다 — 남긴다
  const acme = await seedInstitution(db, "acme", { name: "Acme" });
  const acme2 = await seedInstitution(db, "acme-2", { name: "ACME" });
  await seedInstitution(db, "acme-lab", { name: "Acme Lab", parentId: acme2 }); // 흡수될 행에 산하 — 남긴다
  await seedInstitution(db, "the-hong-kong-university-of-science-and-technology", { name: "The Hong Kong University of Science and Technology" });
  await seedInstitution(db, "the-hong-kong-university-of-science-and-technology-guangzhou", { name: "The Hong Kong University of Science and Technology (Guangzhou)" });

  for (const [raw, id] of [
    ["Princeton University", princeton], ["Princeton", princeton2], ["UChicago", theChicago], ["University of Chicago", chicago],
    ["UCSD", ucsd], ["UC San Diego", ucsd], ["University of California, San Diego", ucsd2], ["Acme", acme],
  ] as const) await seedAlias(db, raw, id, { source: "llm" });
  // 논문 — P2는 두 쌍둥이에 걸린다(합친 뒤 한 링크 · 저자 2명)
  const paper = async (title: string, affs: string[]) => {
    const p = await seedPaper(db, { title, date: "2024-01-01" });
    for (const [i, a] of affs.entries()) await linkAuthor(db, p, await seedAuthorRow(db, `${title}-${i}`), i, a);
    return p;
  };
  await paper("p1", ["Princeton University"]);
  const p2 = await paper("p2", ["Princeton University", "Princeton"]);
  await paper("p3", ["UChicago"]);
  await paper("p4", ["University of Chicago"]);
  await paper("p5", ["Acme"]);
  await rebuildPaperInstitutions(db);
  return { princeton, princeton2, theChicago, chicago, ucsd, ucsd2, acme, acme2, p2 };
}

const linkSet = async (db: TestDb) =>
  (await db.select().from(paperInstitutions).orderBy(asc(paperInstitutions.paperId), asc(paperInstitutions.institutionId)))
    .map((l) => `${l.paperId}:${l.institutionId}:${l.via}:${l.authorCount}`);

describe("compareCanonical — 정본 고르기", () => {
  const m = (slug: string, over: Partial<DuplicateMember> = {}): DuplicateMember => ({
    id: slug, slug, name: "University of California, Los Angeles", parentId: null, links: 0, profiled: false, aliases: 0, children: 0, absorbed: 0, ...over,
  });
  it("서재 링크 많은 순 → 프로필 있음 → 별칭 많은 순 → slug 충돌 접미 작은 순", () => {
    const sort = (list: DuplicateMember[]) => [...list].sort(compareCanonical).map((x) => x.slug);
    expect(sort([m("university-of-california-los-angeles", { links: 1 }), m("university-of-california-los-angeles-2", { links: 2 })]))
      .toEqual(["university-of-california-los-angeles-2", "university-of-california-los-angeles"]);
    expect(sort([m("a-x", { links: 1 }), m("a-y", { links: 1, profiled: true })])[0]).toBe("a-y");
    expect(sort([m("a-x", { aliases: 1 }), m("a-y", { aliases: 2 })])[0]).toBe("a-y");
    expect(sort([m("university-of-california-los-angeles-3"), m("university-of-california-los-angeles"), m("university-of-california-los-angeles-2")]))
      .toEqual(["university-of-california-los-angeles", "university-of-california-los-angeles-2", "university-of-california-los-angeles-3"]);
  });
});

describe("runDuplicateMerge", () => {
  it("셈만 — 무리·정본·흡수·남김·닮은 쌍·링크 앞뒤를 내고 되감는다(쓰기 0)", async () => {
    const db = await createTestDb();
    await seed(db);
    const before = { insts: await db.select().from(institutions).orderBy(asc(institutions.slug)), links: await linkSet(db), rel: await db.select().from(entityRelations) };
    const r = await runDuplicateMerge(db, { apply: false });
    expect(r.groups.map((g) => [g.key, g.canonical.slug, g.merged.map((x) => x.slug), g.kept.map((k) => [k.member.slug, k.reason]), g.linksAfter])).toEqual([
      ["acme", "acme", [], [["acme-2", "산하 기관 1·흡수된 기관 0이 있다"]], 1],
      ["princeton university", "princeton-university", ["princeton-university-2"], [], 2],
      ["reality labs", "reality-labs", [], [["reality-labs-2", "상위 기관이 정본과 다르다"]], 0],
      ["university of california san diego", "university-of-california-san-diego", ["university-of-california-san-diego-2"], [], 0],
      ["university of chicago", "university-of-chicago", ["the-university-of-chicago"], [], 2], // 링크 1:1 → 프로필이 정본
    ]);
    expect(r.mergedRows).toBe(3);
    expect(r.links).toEqual({ before: 6, after: 5 }); // P2의 두 링크가 하나로
    expect(r.profiledCanonicalsChanged).toEqual(["university-of-chicago"]);
    expect(r.borderline).toEqual([{
      a: { slug: "the-hong-kong-university-of-science-and-technology", name: "The Hong Kong University of Science and Technology" },
      b: { slug: "the-hong-kong-university-of-science-and-technology-guangzhou", name: "The Hong Kong University of Science and Technology (Guangzhou)" },
      why: "paren",
    }]);
    // 되감김 — 기관 행·링크·관계 그대로
    expect(await db.select().from(institutions).orderBy(asc(institutions.slug))).toEqual(before.insts);
    expect(await linkSet(db)).toEqual(before.links);
    expect(await db.select().from(entityRelations)).toEqual(before.rel);
  });

  it("적용 — relations.ts로 흡수(merged_into · source user · 근거 사유·무리) · 캐시 merged_into_id · 재구축이 정본으로 접는다 · 다시 돌리면 쓰기 0", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    const r = await runDuplicateMerge(db, { apply: true });
    expect(r.mergedRows).toBe(3);
    const byId = new Map((await db.select().from(institutions)).map((i) => [i.id, i] as const));
    expect(byId.get(s.princeton2)?.mergedIntoId).toBe(s.princeton);
    expect(byId.get(s.theChicago)?.mergedIntoId).toBe(s.chicago);
    expect(byId.get(s.ucsd2)?.mergedIntoId).toBe(s.ucsd);
    expect(byId.get(s.acme2)?.mergedIntoId).toBeNull();
    const rel = (await loadInstitutionRelations(db)).filter((x) => x.kind === "merged_into" && x.source === "user");
    expect(rel.map((x) => [byId.get(x.subjectId)?.slug, byId.get(x.objectId)?.slug]).sort()).toEqual([
      ["princeton-university-2", "princeton-university"],
      ["the-university-of-chicago", "university-of-chicago"],
      ["university-of-california-san-diego-2", "university-of-california-san-diego"],
    ]);
    const pr = rel.find((x) => x.subjectId === s.princeton2)!;
    expect(pr.evidence).toEqual({ reason: DUPLICATE_MERGE_REASON, group: "princeton university", members: ["princeton-university", "princeton-university-2"] });
    expect(pr.validFrom).toBeNull();
    // 링크 — 흡수된 행엔 없고, P2는 정본 한 링크(저자 2명)
    const links = await db.select().from(paperInstitutions);
    expect(links.filter((l) => [s.princeton2, s.theChicago, s.ucsd2].includes(l.institutionId))).toEqual([]);
    expect(links.filter((l) => l.paperId === s.p2)).toEqual([expect.objectContaining({ institutionId: s.princeton, authorCount: 2 })]);
    expect(links.filter((l) => l.institutionId === s.chicago)).toHaveLength(2);
    // 다시 — 흡수된 행은 무리에 들지 않는다(남긴 무리만 다시 보고)
    const again = await runDuplicateMerge(db, { apply: true });
    expect(again.mergedRows).toBe(0);
    expect(again.groups.map((g) => g.key)).toEqual(["acme", "reality labs"]);
    expect(again.links).toEqual({ before: 5, after: 5 });
  });
});

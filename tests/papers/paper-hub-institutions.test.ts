/**
 * 논문 허브 "기관" 레인(기관 후속 ①) — paper_institutions ⋈ institutions. 흡수된 기관은 재구축이 이미 흡수처로
 * 적으므로(rebuild.ts resolveMerged — 병합 경로인 승격 apply가 같은 트랜잭션에서 재구축) 허브는 링크를 그대로 읽는다.
 * 정렬 authorCount desc → name asc. via paper_org 링크도 포함(authorCount 0 · title "· 논문 소속(org)").
 * 칩마다 authors = 그 기관으로 접힌 이 논문 저자(11-15 — 칩을 누르면 누구인지 펼친다) · note = 그 칩을 세운 원문 · now = 다른 기관의 현 소속.
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { loadPaperHubData } from "@/app/papers/[id]/paper-hub-data";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "../institutions/fixture";

describe("loadPaperHubData — 기관 칩", () => {
  it("authorCount desc → name asc · 흡수된 기관은 흡수처로 접혀 한 칩 · title에 소속 저자 수", async () => {
    const db = await createTestDb();
    const zeta = await seedInstitution(db, "zeta", { name: "Zeta Institute" });
    const oldZeta = await seedInstitution(db, "old-zeta", { name: "Old Zeta", mergedIntoId: zeta });
    const alpha = await seedInstitution(db, "alpha", { name: "Alpha Lab" });
    await seedAlias(db, "Zeta", zeta);
    await seedAlias(db, "Old Zeta", oldZeta);
    await seedAlias(db, "Alpha", alpha);
    const p = await seedPaper(db, { title: "P", date: "2023-01-01" });
    const a1 = await seedAuthorRow(db, "a1"); const a2 = await seedAuthorRow(db, "a2");
    const a3 = await seedAuthorRow(db, "a3"); const a4 = await seedAuthorRow(db, "a4");
    await linkAuthor(db, p, a1, 0, "Alpha");
    await linkAuthor(db, p, a2, 1, "Zeta");
    await linkAuthor(db, p, a3, 2, "Old Zeta"); // 흡수 → Zeta로 합산
    await linkAuthor(db, p, a4, 3, "Zeta");
    await rebuildPaperInstitutions(db);
    const hub = await loadPaperHubData(db, p);
    expect(hub.institutions).toEqual([
      {
        key: zeta, slug: "zeta", name: "Zeta Institute", title: "Zeta Institute · 소속 저자 3명", authorCount: 3, emptyNote: null,
        authors: [
          { id: a2, slug: "a2", name: "a2", source: "s2_profile", note: "Zeta", now: null },
          { id: a3, slug: "a3", name: "a3", source: "s2_profile", note: "Old Zeta", now: null }, // 흡수된 표기도 흡수처 칩의 저자
          { id: a4, slug: "a4", name: "a4", source: "s2_profile", note: "Zeta", now: null },
        ],
      },
      {
        key: alpha, slug: "alpha", name: "Alpha Lab", title: "Alpha Lab · 소속 저자 1명", authorCount: 1, emptyNote: null,
        authors: [{ id: a1, slug: "a1", name: "a1", source: "s2_profile", note: "Alpha", now: null }],
      },
    ]);
  });

  it("같은 authorCount는 name asc · via paper_org 링크(authorCount 0)도 칩이 된다", async () => {
    const db = await createTestDb();
    const b = await seedInstitution(db, "b", { name: "Beta" });
    const a = await seedInstitution(db, "a", { name: "Aleph" });
    await seedAlias(db, "Beta", b);
    await seedAlias(db, "Aleph", a);
    const p = await seedPaper(db, { title: "P", date: "2023-01-01" });
    const x = await seedAuthorRow(db, "x"); const y = await seedAuthorRow(db, "y");
    await linkAuthor(db, p, x, 0, "Beta");
    await linkAuthor(db, p, y, 1, "Aleph");
    const q = await seedPaper(db, { title: "Q", date: "2023-01-01", org: "Beta" });
    await rebuildPaperInstitutions(db);
    expect((await loadPaperHubData(db, p)).institutions.map((i) => i.name)).toEqual(["Aleph", "Beta"]);
    expect((await loadPaperHubData(db, q)).institutions).toEqual([
      { key: b, slug: "b", name: "Beta", title: "Beta · 논문 소속(org)", authorCount: 0, authors: [], emptyNote: "저자 줄이 아니라 서재에 적어 둔 기관 값으로 붙었습니다" }, // via paper_org — 링크 근거를 말한다
    ]);
  });

  it("칩의 저자 줄 — 겸직은 두 칩에 각각 · 현 소속이 다른 기관이면 now · 같은 모기업으로 접히면 말하지 않는다", async () => {
    const db = await createTestDb();
    const gamma = await seedInstitution(db, "gamma", { name: "Gamma" });
    const gammaR = await seedInstitution(db, "gamma-research", { name: "Gamma Research", parentId: gamma });
    const beta = await seedInstitution(db, "beta", { name: "Beta" });
    await seedAlias(db, "Gamma", gamma);
    await seedAlias(db, "Gamma Research", gammaR);
    await seedAlias(db, "Beta", beta);
    const p = await seedPaper(db, { title: "P", date: "2016-01-01" });
    const x = await seedAuthorRow(db, "x", { currentAffiliation: "Gamma" });
    await linkAuthor(db, p, x, 0, "Gamma Research", ["Gamma Research", "Beta"]);
    await rebuildPaperInstitutions(db);
    const chips = (await loadPaperHubData(db, p)).institutions;
    expect(chips.map((c) => [c.name, c.authors.map((a) => [a.name, a.note, a.now])])).toEqual([
      ["Beta", [["x", "Beta", "지금 Gamma"]]], // 확인 날짜가 없으면 달 없이
      ["Gamma Research", [["x", "Gamma Research", null]]],
    ]);
  });

  it("링크 0이면 빈 배열(빈 레인 생략 규칙으로 레인이 숨는다)", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, { title: "P" });
    expect((await loadPaperHubData(db, p)).institutions).toEqual([]);
  });
});

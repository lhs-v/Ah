// tests/institutions/movement.test.ts
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { collapseToParent, institutionMovements, type InstitutionMove } from "@/institutions/movement";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "./fixture";

describe("institutionMovements — 저자별 (year, inst) 열의 인접 서로 다른 기관 쌍(§7)", () => {
  it("연도 asc 정렬 · 같은 기관 연속은 이동 아님 · 동년은 title asc · current_affiliation은 year null 꼬리", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    const m = await seedInstitution(db, "meta");
    const o = await seedInstitution(db, "openai");
    await seedAlias(db, "Google", g); await seedAlias(db, "Meta", m); await seedAlias(db, "OpenAI", o);
    const a = await seedAuthorRow(db, "alice", { name: "Alice", currentAffiliation: "OpenAI" });
    // 삽입 순서를 일부러 뒤섞는다 — 정렬이 연도·title로만 결정되는지
    await linkAuthor(db, await seedPaper(db, { title: "B-2023", date: "2023-06-01" }), a, 0, "Meta");
    await linkAuthor(db, await seedPaper(db, { title: "P-2021", date: "2021-01-01" }), a, 0, "Google");
    await linkAuthor(db, await seedPaper(db, { title: "A-2023", date: "2023-01-01" }), a, 0, "Google");
    await linkAuthor(db, await seedPaper(db, { title: "P-2022", date: "2022-01-01" }), a, 0, "Google");
    const moves = await institutionMovements(db);
    expect(moves).toEqual<InstitutionMove[]>([
      { authorId: a, authorSlug: "alice", authorName: "Alice", fromId: g, toId: m, year: "2023", source: "paper" },   // 2023: A(Google) → B(Meta)
      { authorId: a, authorSlug: "alice", authorName: "Alice", fromId: m, toId: o, year: null, source: "current" },
    ]);
  });

  it("current가 마지막 논문과 같은 기관이면 꼬리 이동 없음 · 논문 열이 비고 current만 있으면 이동 없음", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    await seedAlias(db, "Google", g);
    const a = await seedAuthorRow(db, "a", { currentAffiliation: "Google" });
    await linkAuthor(db, await seedPaper(db, { title: "P", date: "2022-01-01" }), a, 0, "Google");
    await seedAuthorRow(db, "b", { currentAffiliation: "Google" });
    expect(await institutionMovements(db)).toEqual([]);
  });

  it("미접힘 소속·연도 없는 논문은 열에서 빠지고, 흡수된 기관은 흡수처로 해소돼 이동으로 세지 않는다(D3)", async () => {
    const db = await createTestDb();
    const meta = await seedInstitution(db, "meta");
    const fair = await seedInstitution(db, "fair", { mergedIntoId: meta });
    const g = await seedInstitution(db, "google");
    await seedAlias(db, "FAIR", fair); await seedAlias(db, "Meta AI", meta); await seedAlias(db, "Google", g);
    const a = await seedAuthorRow(db, "a");
    await linkAuthor(db, await seedPaper(db, { title: "P1", date: "2020-01-01" }), a, 0, "FAIR");
    await linkAuthor(db, await seedPaper(db, { title: "P2", date: "2021-01-01" }), a, 0, "Meta AI");   // FAIR→Meta: 합병, 이동 아님
    await linkAuthor(db, await seedPaper(db, { title: "P-nodate", date: null }), a, 0, "Google");      // 연도 없음 → 제외
    await linkAuthor(db, await seedPaper(db, { title: "P-unknown", date: "2022-01-01" }), a, 0, "Nowhere"); // 미접힘 → 제외
    await linkAuthor(db, await seedPaper(db, { title: "P3", date: "2023-01-01" }), a, 0, "Google");
    const moves = await institutionMovements(db);
    expect(moves.map((x) => [x.fromId, x.toId, x.year])).toEqual([[meta, g, "2023"]]);
  });

  it("저자 여럿 — slug asc 순서로 결정론", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google"); const m = await seedInstitution(db, "meta");
    await seedAlias(db, "Google", g); await seedAlias(db, "Meta", m);
    for (const slug of ["zed", "amy"]) {
      const a = await seedAuthorRow(db, slug);
      await linkAuthor(db, await seedPaper(db, { title: `${slug}-1`, date: "2020-01-01" }), a, 0, "Google");
      await linkAuthor(db, await seedPaper(db, { title: `${slug}-2`, date: "2021-01-01" }), a, 0, "Meta");
    }
    expect((await institutionMovements(db)).map((x) => x.authorSlug)).toEqual(["amy", "zed"]);
  });
});

describe("collapseToParent — 상위로 접기(같은 상위면 이동 아님 → 제거)", () => {
  const mv = (fromId: string, toId: string): InstitutionMove =>
    ({ authorId: "a", authorSlug: "a", authorName: "a", fromId, toId, year: "2023", source: "paper" });
  const parentOf = new Map<string, string | null>([["dm", "google"], ["brain", "google"], ["google", null], ["fair", "meta"], ["meta", null]]);
  it("자식 → 상위 id로 치환하고, 치환 뒤 같은 기관이면 제거한다", () => {
    expect(collapseToParent([mv("dm", "brain"), mv("brain", "fair"), mv("google", "dm")], parentOf)).toEqual([
      { ...mv("google", "meta") },
    ]);
  });
  it("parentOf에 없는 id는 자기 자신(상위 없음)", () => {
    expect(collapseToParent([mv("x", "dm")], parentOf)).toEqual([mv("x", "google")]);
  });
});

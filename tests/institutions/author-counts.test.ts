// tests/institutions/author-counts.test.ts
// 기관 소속 저자·편수 집계 한 벌(감사 이월 B6-1) — 순수 함수 단위 + 두 소비처(기관 상세 저자 표·기관 스냅샷)가
// 같은 값을 내는지 PGlite로 단언한다.
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import { computeInstitutionSnapshot } from "@/institutions/snapshot";
import { institutionDetail, institutionList } from "@/classify/lens-queries";
import { foldsInto, institutionAuthorCounts, institutionAuthorTotals } from "@/institutions/author-counts";
import { paperInstitutions } from "@/db/schema";
import { eq } from "drizzle-orm";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "./fixture";

const alias = new Map([["Google", "g"], ["Google Brain", "g"], ["MIT", "m"]]);

describe("institutionAuthorCounts — 순수", () => {
  it("행(논문·저자)의 affiliations 중 하나라도 이 기관으로 접히면 1편 · 같은 기관 표기 둘도 1편 · 편수 desc → name 코드유닛 asc", () => {
    const rows = [
      { authorId: "b", name: "bob", affiliations: ["Google"] },
      { authorId: "a", name: "Amy", affiliations: ["Google", "Google Brain"] }, // 같은 기관 둘 → 1편
      { authorId: "b", name: "bob", affiliations: [" Google Brain "] },        // aliasKey(trim)
      { authorId: "a", name: "Amy", affiliations: ["MIT", "Google"] },         // 겸직
      { authorId: "z", name: "Zed", affiliations: ["MIT"] },                   // 이 기관 아님
      { authorId: "c", name: "Cat", affiliations: [] },
    ];
    const out = institutionAuthorCounts(rows, alias, "g");
    // "Amy" < "bob"(코드유닛: 대문자가 소문자 앞) — 로케일 정렬이면 순서가 같아도 근거가 다르다.
    expect(out.map((r) => [r.row.authorId, r.papers])).toEqual([["a", 2], ["b", 2]]);
    expect(out[0].row).toBe(rows[1]); // 첫 등장 행을 대표로 보존
    expect(institutionAuthorCounts(rows, alias, "m").map((r) => [r.row.name, r.papers])).toEqual([["Amy", 1], ["Zed", 1]]);
    expect(institutionAuthorCounts([], alias, "g")).toEqual([]);
  });

  it("동명·동편수는 authorId 코드유닛이 마지막 열쇠(입력 순서와 무관 — 상위 10 절단이 뒤집히지 않는다)", () => {
    const rows = [
      { authorId: "id-b", name: "Eve", affiliations: ["Google"] },
      { authorId: "id-a", name: "Eve", affiliations: ["Google"] },
    ];
    expect(institutionAuthorCounts(rows, alias, "g").map((r) => r.row.authorId)).toEqual(["id-a", "id-b"]);
    expect(institutionAuthorCounts([...rows].reverse(), alias, "g").map((r) => r.row.authorId)).toEqual(["id-a", "id-b"]);
  });

  it("foldsInto — 접히지 않은 raw·빈 배열은 false", () => {
    expect(foldsInto(["Nowhere", "MIT"], alias, "m")).toBe(true);
    expect(foldsInto(["Nowhere"], alias, "m")).toBe(false);
    expect(foldsInto([], alias, "m")).toBe(false);
  });
});

describe("institutionAuthorTotals — 전 기관 한 번에(목록용, 정의는 institutionAuthorCounts 한 벌)", () => {
  const rows = [
    { paperId: "p1", authorId: "a", name: "Amy", affiliations: ["Google", "MIT"] }, // 겸직 — 두 기관 각 1명
    { paperId: "p1", authorId: "b", name: "bob", affiliations: ["Google Brain", "Google"] }, // 같은 기관 둘 → 1명
    { paperId: "p2", authorId: "a", name: "Amy", affiliations: ["Google"] },
    { paperId: "p2", authorId: "z", name: "Zed", affiliations: ["Nowhere"] },
    { paperId: "p3", authorId: "c", name: "Cat", affiliations: ["MIT"] }, // p3는 m에 링크되지 않았다
  ];
  const linked = new Map([["g", new Set(["p1", "p2"])], ["m", new Set(["p1"])]]);

  it("기관마다 = institutionAuthorCounts(그 기관에 링크된 논문의 행).length — 링크 밖 논문의 소속은 세지 않는다", () => {
    const totals = institutionAuthorTotals(rows, alias, linked);
    for (const [inst, papers] of linked) {
      const own = rows.filter((r) => papers.has(r.paperId));
      expect(totals.get(inst) ?? 0).toBe(institutionAuthorCounts(own, alias, inst).length);
    }
    expect(Object.fromEntries(totals)).toEqual({ g: 2, m: 1 }); // m: Amy만(Cat의 p3는 m 링크 밖)
  });

  it("빈 입력·링크 없는 기관은 맵에 없다(호출자가 0으로)", () => {
    expect(institutionAuthorTotals([], alias, linked).size).toBe(0);
    expect(institutionAuthorTotals(rows, alias, new Map()).size).toBe(0);
  });
});

describe("두 화면 값이 같다 — 기관 상세 저자 표 ≡ 기관 스냅샷(PGlite)", () => {
  it("authorCount·저자별 편수·순서가 일치(상위 10 절단 전 전량 비교)", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google", { name: "Google" });
    const mit = await seedInstitution(db, "mit", { name: "MIT" });
    await seedAlias(db, "Google", g);
    await seedAlias(db, "Google Brain", g);
    await seedAlias(db, "MIT", mit);
    const names = ["amy", "Bob", "cat", "Dan", "eve"];
    const ids: string[] = [];
    for (const n of names) ids.push(await seedAuthorRow(db, n.toLowerCase(), { name: n }));
    // 동명·동편수 둘(Dan) — 마지막 열쇠 authorId가 두 화면 순서를 같게 한다.
    const dan2 = await seedAuthorRow(db, "dan-2", { name: "Dan" });
    const p1 = await seedPaper(db, { title: "P1", date: "2023-01-01" });
    const p2 = await seedPaper(db, { title: "P2", date: "2024-01-01" });
    const p3 = await seedPaper(db, { title: "P3", date: null });
    await linkAuthor(db, p1, ids[0], 0, "Google");
    await linkAuthor(db, p1, ids[1], 1, "Google Brain", ["Google Brain", "Google"]);
    await linkAuthor(db, p1, ids[4], 2, "MIT");
    await linkAuthor(db, p2, ids[1], 0, "Google");
    await linkAuthor(db, p2, ids[2], 1, "MIT", ["MIT", "Google"]);
    await linkAuthor(db, p3, ids[3], 0, "Google");
    await linkAuthor(db, p3, ids[0], 1, "Google Brain");
    await linkAuthor(db, p2, dan2, 2, "Google");
    await rebuildPaperInstitutions(db);

    const d = (await institutionDetail(db, "google"))!;
    const s = await computeInstitutionSnapshot(db, g);
    expect(d.authorCount).toBe(s.authorCount);
    expect(d.authorRows.map((r) => ({ slug: r.slug, name: r.name, papers: r.papers }))).toEqual(s.topAuthors);
    const dans = [{ id: ids[3], slug: "dan" }, { id: dan2, slug: "dan-2" }].sort((x, y) => (x.id < y.id ? -1 : 1));
    expect(s.topAuthors).toEqual([
      { slug: "bob", name: "Bob", papers: 2 }, { slug: "amy", name: "amy", papers: 2 },
      ...dans.map((d) => ({ slug: d.slug, name: "Dan", papers: 1 })), { slug: "cat", name: "cat", papers: 1 },
    ]);
  });
});

describe("목록 저자 수 ≡ 상세 ≡ 스냅샷(감사 잔여 — 목록이 따로 세던 것을 한 벌로)", () => {
  it("모든 기관에서 같다 · 링크(paper_institutions)가 아직 따라오지 않은 소속은 셋 다 세지 않는다", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google", { name: "Google" });
    const mit = await seedInstitution(db, "mit", { name: "MIT" });
    await seedAlias(db, "Google", g);
    await seedAlias(db, "MIT", mit);
    const amy = await seedAuthorRow(db, "amy", { name: "Amy" });
    const bob = await seedAuthorRow(db, "bob", { name: "Bob" });
    const p1 = await seedPaper(db, { title: "P1", date: "2023-01-01" });
    const p2 = await seedPaper(db, { title: "P2", date: "2024-01-01" });
    await linkAuthor(db, p1, amy, 0, "Google", ["Google", "MIT"]);
    await linkAuthor(db, p2, bob, 0, "MIT");
    await rebuildPaperInstitutions(db);
    // 재구축 뒤 링크 한 줄이 빠진 상태(재구축 전 창) — p2는 MIT 링크가 없다. 옛 목록은 bob을 MIT 저자로 셌다.
    await db.delete(paperInstitutions).where(eq(paperInstitutions.paperId, p2));

    const list = await institutionList(db);
    for (const item of list) {
      const d = (await institutionDetail(db, item.slug))!;
      const s = await computeInstitutionSnapshot(db, item.institutionId);
      expect([item.slug, item.authorCount]).toEqual([item.slug, d.authorCount]);
      expect([item.slug, item.authorCount]).toEqual([item.slug, s.authorCount]);
    }
    expect(list.find((i) => i.slug === "mit")!.authorCount).toBe(1); // amy만 — bob(p2)은 링크 밖
  });
});

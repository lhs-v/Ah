// tests/institutions/occurrences.test.ts
// 표기의 지금 등장 한 벌(occurrences.ts · 기관 스펙 §15.6) — 승격 프롬프트·인박스 카드·"쓰이지 않는 옛 표기" 판정이 같은 셈을 읽는다.
// 논문(affiliations 배열·첫 쪽 바이라인·papers.org — distinct) + 현재 소속 저자 수. S2 프로필(authors.s2_affiliations)은 세지 않는다.
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { authors } from "@/db/schema";
import { aliasOccurrences, isUnused } from "@/institutions/occurrences";
import { linkAuthor, seedAuthorRow, seedPaper } from "./fixture";
import { printed, seedPrintedRead } from "./printed-fixture";

describe("aliasOccurrences", () => {
  it("논문은 층을 가로질러 distinct(저자 층·바이라인·papers.org가 같은 논문이면 1편) · 현재 소속은 저자 수 · trim 키", async () => {
    const db = await createTestDb();
    const p1 = await seedPaper(db, { title: "P1", date: "2024-01-01", org: " Lab A " });
    const p2 = await seedPaper(db, { title: "P2", date: "2024-02-01" });
    const a = await seedAuthorRow(db, "a", { currentAffiliation: "Lab A" });
    await seedAuthorRow(db, "b", { currentAffiliation: "  Lab A" });
    await linkAuthor(db, p1, a, 0, "Lab A");
    await seedPrintedRead(db, p1, [printed("Lab A")]); // 같은 논문의 바이라인
    await seedPrintedRead(db, p2, [printed(" Lab A ", [], "team")]);
    const occ = await aliasOccurrences(db, ["Lab A", "Nowhere"]);
    expect([...occ.get("Lab A")!.paperIds].sort()).toEqual([p1, p2].sort());
    expect(occ.get("Lab A")!.authors).toBe(2);
    expect(occ.get("Nowhere")).toEqual({ paperIds: new Set(), authors: 0 }); // 넘긴 raw는 항목이 선다
    expect(isUnused(occ.get("Nowhere"))).toBe(true);
    expect(isUnused(occ.get("Lab A"))).toBe(false);
    expect(isUnused(undefined)).toBe(true);
  });

  // S2 시절에 들어온 표기(11-16 실DB 89행 — llm 78·rule 11)는 authors.s2_affiliations에만 남아 있다 — 등장으로 세지 않는다.
  it("S2 프로필 값만 있는 표기는 0 · 현재 소속 하나만 있어도 쓰이는 표기", async () => {
    const db = await createTestDb();
    const s2Only = await seedAuthorRow(db, "s2-only");
    await db.update(authors).set({ s2Affiliations: ["Stanford University"] }).where(eq(authors.id, s2Only));
    await seedAuthorRow(db, "cur", { currentAffiliation: "Anthropic" });
    const occ = await aliasOccurrences(db, ["Stanford University", "Anthropic"]);
    expect(isUnused(occ.get("Stanford University"))).toBe(true);
    expect(occ.get("Anthropic")).toEqual({ paperIds: new Set(), authors: 1 });
    expect(isUnused(occ.get("Anthropic"))).toBe(false);
  });

  it("raws 없이 부르면 원천의 모든 표기 · 빈 목록이면 읽지 않고 빈 맵", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, { title: "P", date: "2024-01-01", org: "Org X" });
    const a = await seedAuthorRow(db, "a");
    await linkAuthor(db, p, a, 0, "Lab B", ["Lab B", "Lab C"]);
    const all = await aliasOccurrences(db);
    expect([...all.keys()].sort()).toEqual(["Lab B", "Lab C", "Org X"]);
    expect((await aliasOccurrences(db, [])).size).toBe(0);
  });
});

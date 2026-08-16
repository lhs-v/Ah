import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { papers, benchmarks, paperBenchmarks } from "@/db/schema";
import { seedCwcBenchmarks } from "@/ingest/harvest-cwc";

/** benchmark_dataset만 다른 최소 논문 — 시드의 유일한 입력 컬럼. */
async function seedPaper(db: TestDb, dataset: string | null): Promise<string> {
  const [p] = await db.insert(papers)
    .values({ title: `P(${dataset ?? "null"})`, benchmarkDataset: dataset })
    .returning({ id: papers.id });
  return p.id;
}

describe("seedCwcBenchmarks — papers.benchmark_dataset → 엔티티+링크 (§4-1)", () => {
  it("papers.benchmark_dataset 문자열이 벤치마크 엔티티 + 링크가 된다 — slug 정규화·원 표기 보존", async () => {
    const db = await createTestDb();
    const p1 = await seedPaper(db, "AIME 2024");
    const p2 = await seedPaper(db, "AG News");
    const res = await seedCwcBenchmarks(db);
    expect(res).toEqual({ benchmarks: 2, links: 2 });

    const bs = await db.select().from(benchmarks).orderBy(benchmarks.slug);
    expect(bs.map((b) => ({ slug: b.slug, name: b.name, origin: b.origin, status: b.status }))).toEqual([
      { slug: "ag-news", name: "AG News", origin: "cwc", status: "active" },
      { slug: "aime-2024", name: "AIME 2024", origin: "cwc", status: "active" },
    ]);
    const ls = await db.select().from(paperBenchmarks);
    expect(ls).toHaveLength(2);
    expect(ls.every((l) => l.source === "cwc" && l.quotes == null)).toBe(true);
    const byPaper = new Map(ls.map((l) => [l.paperId, l.benchmarkId]));
    const idOf = new Map(bs.map((b) => [b.slug, b.id]));
    expect(byPaper.get(p1)).toBe(idOf.get("aime-2024"));
    expect(byPaper.get(p2)).toBe(idOf.get("ag-news"));
  });

  it("idempotent — 두 번 돌려도 같고, 같은 벤치마크를 쓰는 두 논문은 엔티티 1종·링크 2행", async () => {
    const db = await createTestDb();
    await seedPaper(db, "AIME 2024");
    await seedPaper(db, "AIME 2024");
    const first = await seedCwcBenchmarks(db);
    const second = await seedCwcBenchmarks(db);
    expect(first).toEqual({ benchmarks: 1, links: 2 });
    expect(second).toEqual(first); // 재실행 수렴 — 보장 총량이라 값도 같다
    expect(await db.select().from(benchmarks)).toHaveLength(1);
    expect(await db.select().from(paperBenchmarks)).toHaveLength(2);
  });

  it("promoted 벤치마크는 불가침 — 같은 slug가 이미 promoted면 origin·name을 덮지 않는다(seedCwcMethods 동형)", async () => {
    const db = await createTestDb();
    // 사람 승인 출신(다른 원 표기) — 시드가 이 행을 발견하면 그대로 두고 링크만 붙여야 한다.
    const [promoted] = await db.insert(benchmarks)
      .values({ name: "AIME '24", slug: "aime-2024", origin: "promoted" })
      .returning({ id: benchmarks.id });
    const p1 = await seedPaper(db, "AIME 2024");
    await seedCwcBenchmarks(db);

    const [b] = await db.select().from(benchmarks).where(eq(benchmarks.slug, "aime-2024"));
    expect(b.origin).toBe("promoted");
    expect(b.name).toBe("AIME '24");
    expect(await db.select().from(benchmarks)).toHaveLength(1); // 중복 행 없음
    const ls = await db.select().from(paperBenchmarks);
    expect(ls).toEqual([
      expect.objectContaining({ paperId: p1, benchmarkId: promoted.id, source: "cwc" }),
    ]);
  });

  it("benchmark_dataset null·빈 문자열·공백뿐 문자열은 건너뛴다", async () => {
    const db = await createTestDb();
    await seedPaper(db, null);
    await seedPaper(db, "");
    await seedPaper(db, "   ");
    const res = await seedCwcBenchmarks(db);
    expect(res).toEqual({ benchmarks: 0, links: 0 });
    expect(await db.select().from(benchmarks)).toHaveLength(0);
    expect(await db.select().from(paperBenchmarks)).toHaveLength(0);
  });

  it('연속 비영숫자는 대시 하나로 접힌다 — "MNLI (GLUE dev)" → mnli-glue-dev', async () => {
    // 리뷰 생존 변이 회수: 실데이터 31종 중 6종이 " ("처럼 비영숫자 연쇄를 품는데,
    // 위 케이스들은 단일 공백뿐이라 접기(+)를 빼도 초록이었다.
    const db = await createTestDb();
    await seedPaper(db, "MNLI (GLUE dev)");
    await seedCwcBenchmarks(db);
    const bs = await db.select().from(benchmarks);
    expect(bs.map((b) => ({ slug: b.slug, name: b.name }))).toEqual([
      { slug: "mnli-glue-dev", name: "MNLI (GLUE dev)" },
    ]);
  });

  it("정규화 결과가 빈 slug가 되는 이름(특수문자뿐)은 건너뛰고 집계에도 안 잡힌다", async () => {
    const db = await createTestDb();
    await seedPaper(db, "###"); // trim은 통과하지만 slug가 ""가 되는 경계
    await seedPaper(db, "AG News"); // 옆 논문은 정상 처리돼야 한다(루프가 죽지 않음)
    const res = await seedCwcBenchmarks(db);
    expect(res).toEqual({ benchmarks: 1, links: 1 });
    const bs = await db.select().from(benchmarks);
    expect(bs.map((b) => b.slug)).toEqual(["ag-news"]);
  });
});

import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { benchmarks, entitySections, entityRevisions, paperBenchmarks, papers } from "@/db/schema";
import { loadEntitySections } from "@/classify/entity-description";
import { createTestDb } from "../helpers/db";

describe("entity_sections / entity_revisions", () => {
  it("같은 엔티티의 두 절이 공존한다(PK는 kind+id+sectionKey)", async () => {
    const db = await createTestDb();
    const id = crypto.randomUUID();
    await db.insert(entitySections).values([
      { entityKind: "method", entityId: id, sectionKey: "definition", text: "정의", actor: "llm" },
      { entityKind: "method", entityId: id, sectionKey: "usage", text: "쓰임", actor: "llm" },
    ]);
    const rows = await db.select().from(entitySections);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.sectionKey).sort()).toEqual(["definition", "usage"]);
  });

  it("lockedAt은 기본 null(잠기지 않음)", async () => {
    const db = await createTestDb();
    await db.insert(entitySections).values({
      entityKind: "task", entityId: crypto.randomUUID(), sectionKey: "definition", text: "t", actor: "llm",
    });
    const [row] = await db.select().from(entitySections);
    expect(row.lockedAt).toBeNull();
  });

  it("reviewedPaperIds는 기본 빈 배열", async () => {
    const db = await createTestDb();
    await db.insert(entityRevisions).values({
      entityKind: "method", entityId: crypto.randomUUID(), sectionKey: "definition",
      action: "no_change", actor: "llm",
    });
    const [row] = await db.select().from(entityRevisions);
    expect(row.reviewedPaperIds).toEqual([]);
  });

  // 08-05 리뷰 Important 4 — 첫 테스트는 다른 sectionKey 두 행만 넣어 "PK가 좁아지면"만 잡고
  // "PK가 아예 없어지면"은 못 잡는다. 같은 키로 재삽입을 시도해 PK 제약이 실제로 DB에 있는지 확인한다.
  it("같은 (entityKind, entityId, sectionKey) 재삽입은 거부된다(PK 제약)", async () => {
    const db = await createTestDb();
    const id = crypto.randomUUID();
    await db.insert(entitySections).values({
      entityKind: "method", entityId: id, sectionKey: "definition", text: "정의", actor: "llm",
    });
    await expect(
      db.insert(entitySections).values({
        entityKind: "method", entityId: id, sectionKey: "definition", text: "다른 텍스트", actor: "llm",
      }),
    ).rejects.toThrow();
  });

  // 08-05 리뷰 Important 4 — sourcePaperId의 onDelete:'set null'이 실제로 그렇게 동작하는지.
  // 이 리포 관례(tests/db/schema.test.ts:66-72, tests/db/references-schema.test.ts:19-20)를 따라
  // cascade를 실제로 실행해 본다 — 누가 나중에 'set null'을 'cascade'로 바꾸면 이 테스트가 잡는다.
  it("논문 삭제 시 entity_revisions 행은 남고 sourcePaperId만 null이 된다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ title: "T" }).returning();
    await db.insert(entityRevisions).values({
      entityKind: "method", entityId: crypto.randomUUID(), sectionKey: "definition",
      action: "create", actor: "llm", sourcePaperId: paper.id,
    });
    await db.delete(papers).where(eq(papers.id, paper.id));
    const rows = await db.select().from(entityRevisions);
    expect(rows).toHaveLength(1);
    expect(rows[0].sourcePaperId).toBeNull();
  });

  // 08-05 리뷰 Important 2 — passDVersion이 actor='llm' 이력에서 라운드트립되는지(no_change 포함).
  it("entity_revisions.passDVersion은 no_change 이력에서도 라운드트립된다", async () => {
    const db = await createTestDb();
    await db.insert(entityRevisions).values({
      entityKind: "task", entityId: crypto.randomUUID(), sectionKey: "usage",
      action: "no_change", actor: "llm", passDVersion: "pass-d-v1",
    });
    const [row] = await db.select().from(entityRevisions);
    expect(row.passDVersion).toBe("pass-d-v1");
  });
});

// ── 벤치마크 엔티티(2026-08-12 설계 §3) — 세 번째 kind + 자기 테이블 계약 ──────
describe("benchmarks / paper_benchmarks", () => {
  it("benchmark kind의 절이 저장·로드된다 — 다형 저장소의 세 번째 kind", async () => {
    const db = await createTestDb();
    const [b] = await db.insert(benchmarks).values({
      name: "AIME 2024", slug: "aime-2024", origin: "cwc",
    }).returning();
    expect(b.aliases).toEqual([]); // notNull·[] 기본(methods.aliases 동형) — null 상태가 아예 없다
    expect(b.links).toBeNull(); // 반면 links의 null은 뜻이 있다(미탐색) — 기본이 null이어야 한다
    // 같은 uuid에 method 절도 심어 kind 격리를 함께 확인한다
    // (entity-description.test.ts "kind가 다르면 섞이지 않는다" 동형 — 다형 저장소의 무결성은 kind 필터다).
    await db.insert(entitySections).values([
      { entityKind: "benchmark", entityId: b.id, sectionKey: "definition", text: "벤치마크 정의", actor: "llm" },
      { entityKind: "method", entityId: b.id, sectionKey: "definition", text: "개념 정의", actor: "llm" },
    ]);
    const loaded = await loadEntitySections(db, "benchmark", [b.id]);
    expect(loaded.get(b.id)?.definition?.text).toBe("벤치마크 정의");
    expect((await loadEntitySections(db, "method", [b.id])).get(b.id)?.definition?.text).toBe("개념 정의");
    expect((await loadEntitySections(db, "task", [b.id])).size).toBe(0);
  });

  it("slug는 유일하다(같은 slug 재삽입 거부)", async () => {
    const db = await createTestDb();
    await db.insert(benchmarks).values({ name: "AIME 2024", slug: "aime-2024", origin: "cwc" });
    await expect(
      db.insert(benchmarks).values({ name: "AIME24", slug: "aime-2024", origin: "cwc" }),
    ).rejects.toThrow();
  });

  it("hfId는 유일하되 null은 여럿 공존한다(authors.s2AuthorId 동형)", async () => {
    const db = await createTestDb();
    await db.insert(benchmarks).values({ name: "GSM8K", slug: "gsm8k", origin: "cwc", hfId: "openai/gsm8k" });
    await expect(
      db.insert(benchmarks).values({ name: "GSM-8K", slug: "gsm-8k", origin: "cwc", hfId: "openai/gsm8k" }),
    ).rejects.toThrow();
    // null hfId(미탐색)는 unique에 걸리지 않아야 시드 32건이 전부 들어간다.
    await db.insert(benchmarks).values({ name: "A", slug: "a", origin: "cwc" });
    await db.insert(benchmarks).values({ name: "B", slug: "b", origin: "promoted" });
  });

  it("paper_benchmarks 같은 (paperId, benchmarkId) 재삽입은 거부되고 quotes는 라운드트립된다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    const [b] = await db.insert(benchmarks).values({ name: "MMLU", slug: "mmlu", origin: "cwc" }).returning();
    await db.insert(paperBenchmarks).values({
      paperId: p.id, benchmarkId: b.id, source: "note", quotes: ["we evaluate on MMLU"],
    });
    const [row] = await db.select().from(paperBenchmarks);
    expect(row.quotes).toEqual(["we evaluate on MMLU"]);
    await expect(
      db.insert(paperBenchmarks).values({ paperId: p.id, benchmarkId: b.id, source: "manual" }),
    ).rejects.toThrow();
  });

  it("논문·벤치마크 어느 쪽을 지워도 링크 행이 cascade로 사라진다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    const [b1] = await db.insert(benchmarks).values({ name: "X", slug: "x", origin: "cwc" }).returning();
    const [b2] = await db.insert(benchmarks).values({ name: "Y", slug: "y", origin: "cwc" }).returning();
    await db.insert(paperBenchmarks).values([
      { paperId: p.id, benchmarkId: b1.id, source: "cwc" },
      { paperId: p.id, benchmarkId: b2.id, source: "cwc" },
    ]);
    await db.delete(benchmarks).where(eq(benchmarks.id, b1.id));
    expect(await db.select().from(paperBenchmarks)).toHaveLength(1);
    await db.delete(papers).where(eq(papers.id, p.id));
    expect(await db.select().from(paperBenchmarks)).toHaveLength(0);
  });
});

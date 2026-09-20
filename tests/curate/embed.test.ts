import { describe, it, expect, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { entitySections, methodEmbeddings, methods } from "@/db/schema";
import { cosine, embeddingTextFor, refreshMethodEmbedding } from "@/curate/embed";

describe("embeddingTextFor", () => {
  it("정의 절이 있으면 이름 + 정의 절", () => {
    expect(
      embeddingTextFor({ name: "Multi-latent Attention", description: "CWC 한 줄", definition: "KV 캐시를 잠재 벡터로 압축하는 어텐션." }),
    ).toBe("Multi-latent Attention\n\nKV 캐시를 잠재 벡터로 압축하는 어텐션.");
  });

  it("정의 절이 없으면 이름 + CWC description", () => {
    expect(embeddingTextFor({ name: "MLA", description: "CWC 한 줄", definition: null })).toBe("MLA\n\nCWC 한 줄");
  });

  it("본문이 공백뿐이면 없는 것으로 보고 이름만", () => {
    expect(embeddingTextFor({ name: "MLA", description: "   ", definition: "\n" })).toBe("MLA");
  });
});

describe("cosine", () => {
  it("논문 임베딩의 cosineSimilarity를 그대로 쓴다 — 같은 벡터 1·직교 0·반대 -1", () => {
    expect(cosine([1, 2, 3], [1, 2, 3])).toBeCloseTo(1, 6);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0, 6);
    expect(cosine([1, 0], [-1, 0])).toBeCloseTo(-1, 6);
  });

  it("영벡터는 0(0 나누기 없음)", () => {
    expect(cosine([0, 0], [1, 1])).toBe(0);
  });
});

describe("refreshMethodEmbedding", () => {
  // 결정적 목 — 텍스트 길이로 벡터를 만든다(같은 텍스트 → 같은 벡터). 실 Ollama는 러너만 부른다.
  const makeEmbed = () => vi.fn(async (t: string) => [t.length, 1, 0]);

  it("개념이 없으면 missing — embed를 부르지 않는다", async () => {
    const db = await createTestDb();
    const embed = makeEmbed();
    expect(await refreshMethodEmbedding(db, "00000000-0000-0000-0000-000000000000", { embed })).toBe("missing");
    expect(embed).not.toHaveBeenCalled();
  });

  it("임베딩 행이 없으면 updated — 이름 + 정의 절을 임베딩해 upsert한다", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "MLA", slug: "mla", description: "CWC 한 줄" }).returning();
    await db.insert(entitySections).values({
      entityKind: "method", entityId: m.id, sectionKey: "definition",
      text: "KV 캐시를 잠재 벡터로 압축한다.", actor: "llm",
    });
    const embed = makeEmbed();

    expect(await refreshMethodEmbedding(db, m.id, { embed })).toBe("updated");

    const expectedText = embeddingTextFor({ name: "MLA", description: "CWC 한 줄", definition: "KV 캐시를 잠재 벡터로 압축한다." });
    expect(embed).toHaveBeenCalledWith(expectedText); // 정의 절이 CWC description을 이긴다
    const [row] = await db.select().from(methodEmbeddings).where(eq(methodEmbeddings.methodId, m.id));
    expect(row.vector).toEqual([expectedText.length, 1, 0]);
    expect(row.model).toBe("mxbai-embed-large");
    expect(row.textHash).toHaveLength(64); // sha256 hex
    expect(row.updatedAt).toBeInstanceOf(Date);
  });

  it("텍스트가 그대로면 unchanged — embed 재호출 없음(해시 비교)", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "MLA", slug: "mla", description: "CWC 한 줄" }).returning();
    const embed = makeEmbed();
    expect(await refreshMethodEmbedding(db, m.id, { embed })).toBe("updated");
    expect(await refreshMethodEmbedding(db, m.id, { embed })).toBe("unchanged");
    expect(embed).toHaveBeenCalledTimes(1);
  });

  it("정의 절이 바뀌면 해시가 달라져 updated — 벡터를 덮어쓴다", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "MLA", slug: "mla", description: null }).returning();
    const embed = makeEmbed();
    expect(await refreshMethodEmbedding(db, m.id, { embed })).toBe("updated");
    const [before] = await db.select().from(methodEmbeddings).where(eq(methodEmbeddings.methodId, m.id));

    await db.insert(entitySections).values({
      entityKind: "method", entityId: m.id, sectionKey: "definition",
      text: "나중에 붙은 정의 절.", actor: "llm",
    });
    expect(await refreshMethodEmbedding(db, m.id, { embed })).toBe("updated");

    const [after] = await db.select().from(methodEmbeddings).where(eq(methodEmbeddings.methodId, m.id));
    expect(after.textHash).not.toBe(before.textHash);
    expect(after.vector).not.toEqual(before.vector);
    expect(embed).toHaveBeenCalledTimes(2);
    // 행은 하나만 남는다(upsert — method_id가 pk)
    expect(await db.select().from(methodEmbeddings).where(eq(methodEmbeddings.methodId, m.id))).toHaveLength(1);
  });

  it("다른 kind의 definition 절은 섞이지 않는다(entity_sections는 다형·FK 없음)", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "MLA", slug: "mla", description: null }).returning();
    await db.insert(entitySections).values({
      entityKind: "task", entityId: m.id, sectionKey: "definition", text: "분야 쪽 정의", actor: "llm",
    });
    const embed = makeEmbed();
    expect(await refreshMethodEmbedding(db, m.id, { embed })).toBe("updated");
    expect(embed).toHaveBeenCalledWith("MLA");
    expect(
      await db.select().from(entitySections).where(and(eq(entitySections.entityKind, "task"), eq(entitySections.entityId, m.id))),
    ).toHaveLength(1); // 남의 절은 건드리지 않는다
  });
});

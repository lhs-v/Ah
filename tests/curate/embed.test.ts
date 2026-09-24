import { describe, it, expect, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { anchors, entitySections, methodEmbeddings, methods, tasks } from "@/db/schema";
import { cosine, embeddingTextFor, refreshMethodEmbedding, refreshTaskAnchorDefs, taskEmbeddingText } from "@/curate/embed";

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
  // 모델 이름은 주입이다 — embed.ts는 process.env를 읽지 않는다(그 판단은 호출자 T7의 몫).
  const MODEL = "mxbai-embed-large";

  it("개념이 없으면 missing — embed를 부르지 않는다", async () => {
    const db = await createTestDb();
    const embed = makeEmbed();
    expect(await refreshMethodEmbedding(db, "00000000-0000-0000-0000-000000000000", { embed, model: MODEL })).toBe("missing");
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

    expect(await refreshMethodEmbedding(db, m.id, { embed, model: MODEL })).toBe("updated");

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
    expect(await refreshMethodEmbedding(db, m.id, { embed, model: MODEL })).toBe("updated");
    expect(await refreshMethodEmbedding(db, m.id, { embed, model: MODEL })).toBe("unchanged");
    expect(embed).toHaveBeenCalledTimes(1);
  });

  it("정의 절이 바뀌면 해시가 달라져 updated — 벡터를 덮어쓴다", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "MLA", slug: "mla", description: null }).returning();
    const embed = makeEmbed();
    expect(await refreshMethodEmbedding(db, m.id, { embed, model: MODEL })).toBe("updated");
    const [before] = await db.select().from(methodEmbeddings).where(eq(methodEmbeddings.methodId, m.id));

    await db.insert(entitySections).values({
      entityKind: "method", entityId: m.id, sectionKey: "definition",
      text: "나중에 붙은 정의 절.", actor: "llm",
    });
    expect(await refreshMethodEmbedding(db, m.id, { embed, model: MODEL })).toBe("updated");

    const [after] = await db.select().from(methodEmbeddings).where(eq(methodEmbeddings.methodId, m.id));
    expect(after.textHash).not.toBe(before.textHash);
    expect(after.vector).not.toEqual(before.vector);
    // updatedAt이 **전진**해야 한다 — defaultNow()는 insert 전용이라 upsert의 update 쪽을 손으로
    // 채우지 않으면 벡터만 바뀌고 시각은 첫 삽입에 얼어붙는다(이 리포의 알려진 함정).
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
    expect(embed).toHaveBeenCalledTimes(2);
    // 행은 하나만 남는다(upsert — method_id가 pk)
    expect(await db.select().from(methodEmbeddings).where(eq(methodEmbeddings.methodId, m.id))).toHaveLength(1);
  });

  it("모델이 바뀌면 해시가 같아도 updated — 다른 모델의 벡터는 비교할 수 없다", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "MLA", slug: "mla", description: null }).returning();
    const embed = makeEmbed();
    expect(await refreshMethodEmbedding(db, m.id, { embed, model: MODEL })).toBe("updated");
    // 텍스트는 그대로다 — 해시만 봤다면 unchanged로 영원히 옛 모델의 벡터가 남는다.
    expect(await refreshMethodEmbedding(db, m.id, { embed, model: "other-embed" })).toBe("updated");
    expect(embed).toHaveBeenCalledTimes(2);

    const [row] = await db.select().from(methodEmbeddings).where(eq(methodEmbeddings.methodId, m.id));
    expect(row.model).toBe("other-embed");
    // 같은 모델로 다시 부르면 그때는 건너뛴다(게이트가 모델 **와** 해시 둘 다를 본다)
    expect(await refreshMethodEmbedding(db, m.id, { embed, model: "other-embed" })).toBe("unchanged");
    expect(embed).toHaveBeenCalledTimes(2);
  });

  it("다른 kind의 definition 절은 섞이지 않는다(entity_sections는 다형·FK 없음)", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "MLA", slug: "mla", description: null }).returning();
    await db.insert(entitySections).values({
      entityKind: "task", entityId: m.id, sectionKey: "definition", text: "분야 쪽 정의", actor: "llm",
    });
    const embed = makeEmbed();
    expect(await refreshMethodEmbedding(db, m.id, { embed, model: MODEL })).toBe("updated");
    expect(embed).toHaveBeenCalledWith("MLA");
    expect(
      await db.select().from(entitySections).where(and(eq(entitySections.entityKind, "task"), eq(entitySections.entityId, m.id))),
    ).toHaveLength(1); // 남의 절은 건드리지 않는다
  });
});

describe("태스크 앵커 정의 임베딩(앵커 묶음 §2)", () => {
  const MODEL = "mxbai-embed-large";

  it("taskEmbeddingText = embeddingTextFor(정의 절 없이) — 이름 + CWC description, 공백 설명이면 이름만", () => {
    expect(taskEmbeddingText({ name: "Reasoning", description: "다단계 추론" })).toBe("Reasoning\n\n다단계 추론");
    expect(taskEmbeddingText({ name: "Agents", description: "  " })).toBe("Agents");
  });

  it("빈 def·다른 모델만 다시 임베딩 · 개념 앵커·사라진 태스크는 건너뛴다", async () => {
    const db = await createTestDb();
    const [t1] = await db.insert(tasks).values({ name: "Reasoning", slug: "reasoning", description: "다단계 추론" }).returning();
    const [t2] = await db.insert(tasks).values({ name: "Agents", slug: "agents", description: null }).returning();
    const [t3] = await db.insert(tasks).values({ name: "Image generation", slug: "image-generation", description: null }).returning();
    await db.insert(anchors).values([
      { kind: "task", entityId: t1.id, position: 0 },                                               // 빈 def
      { kind: "task", entityId: t2.id, position: 1, defVector: [9, 9, 9], defModel: "old-model" },  // 모델 바뀜
      { kind: "task", entityId: t3.id, position: 2, defVector: [7, 7, 7], defModel: MODEL },        // 최신
      { kind: "task", entityId: "00000000-0000-4000-8000-00000000dead", position: 3 },              // 태스크 없음(FK 없음 — R1)
      { kind: "method", entityId: "00000000-0000-4000-8000-00000000beef", position: 4 },            // 개념은 method_embeddings
    ]);
    const embed = vi.fn(async (_t: string) => [0, 1, 0]);
    expect(await refreshTaskAnchorDefs(db, { embed, model: MODEL })).toBe(2);
    expect(embed.mock.calls.map((c) => c[0])).toEqual(["Reasoning\n\n다단계 추론", "Agents"]);
    const byEntity = new Map((await db.select().from(anchors)).map((r) => [r.entityId, r]));
    expect(byEntity.get(t1.id)).toMatchObject({ defVector: [0, 1, 0], defModel: MODEL });
    expect(byEntity.get(t2.id)).toMatchObject({ defVector: [0, 1, 0], defModel: MODEL });
    expect(byEntity.get(t3.id)).toMatchObject({ defVector: [7, 7, 7], defModel: MODEL });
    expect(byEntity.get("00000000-0000-4000-8000-00000000beef")).toMatchObject({ defVector: null, defModel: null });
  });

  it("빈 벡터는 저장하지 않고 던진다 · 종료 요청이면 멈춘다", async () => {
    const db = await createTestDb();
    const [t] = await db.insert(tasks).values({ name: "Agents", slug: "agents" }).returning();
    await db.insert(anchors).values({ kind: "task", entityId: t.id, position: 0 });
    await expect(refreshTaskAnchorDefs(db, { embed: async () => [], model: MODEL })).rejects.toThrow("빈 임베딩");
    expect((await db.select().from(anchors))[0].defVector).toBeNull();
    const embed = vi.fn(async (_t: string) => [1]);
    expect(await refreshTaskAnchorDefs(db, { embed, model: MODEL, shouldStop: () => true })).toBe(0);
    expect(embed).not.toHaveBeenCalled();
  });
});

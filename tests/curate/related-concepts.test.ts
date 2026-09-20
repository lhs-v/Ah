/**
 * 개념 페이지 ⑤ "관련 개념"(스펙 §4) — method_embeddings 코사인 상위 5.
 *
 * 큐레이터 후보(candidates.ts)와 **같은 벡터를 읽지만 다른 계약**이라 따로 있다: 저쪽은 문턱
 * (CURATE_PAIR_MIN_SIM) 위 쌍을 모아 LLM에 넘기고, 여기는 문턱 없이 상위 N을 사람에게 보인다.
 * 한 함수로 뭉치면 문턱을 못 지나는 이웃이 화면에서도 사라진다(1편 개념일수록 그렇다).
 *
 * 모델이 다른 벡터를 섞지 않는 것이 이 함수의 유일한 함정 방어다 — 차원·척도가 달라 코사인이
 * 의미를 잃거나 길이 불일치로 NaN이 된다.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { loadRelatedConcepts } from "@/curate/embed";
import { methodEmbeddings, methods } from "@/db/schema";

const MODEL = "mxbai-embed-large";

describe("loadRelatedConcepts", () => {
  it("코사인 내림 상위 5 + 자기 자신 제외 + merged·discarded 제외", async () => {
    const db = await createTestDb();
    const rows = await db.insert(methods).values(
      Array.from({ length: 8 }, (_, i) => ({ name: `M${i}`, slug: `m${i}` })),
    ).returning();
    const [me, ...rest] = rows;
    await db.update(methods).set({ status: "merged" }).where(eq(methods.id, rest[0].id));
    await db.update(methods).set({ status: "discarded" }).where(eq(methods.id, rest[1].id));
    await db.insert(methodEmbeddings).values([
      { methodId: me.id, model: MODEL, vector: [1, 0], textHash: "h" },
      ...rest.map((r, i) => ({
        methodId: r.id, model: MODEL,
        // 각도를 벌려 결정적 순서를 만든다 — i가 클수록 멀다.
        vector: [Math.cos((i + 1) * 0.1), Math.sin((i + 1) * 0.1)],
        textHash: `h${i}`,
      })),
    ]);

    const related = await loadRelatedConcepts(db, me.id);
    expect(related).toHaveLength(5);
    expect(related.map((r) => r.slug)).toEqual(["m3", "m4", "m5", "m6", "m7"]); // m1·m2는 merged·discarded
    expect(related[0].sim).toBeGreaterThan(related[4].sim);
    expect(related[0].name).toBe("M3");
    expect(related.some((r) => r.id === me.id)).toBe(false);
  });

  it("모델이 다른 벡터는 비교하지 않는다(차원·척도가 다르다)", async () => {
    const db = await createTestDb();
    const [me] = await db.insert(methods).values({ name: "A", slug: "a" }).returning();
    const [other] = await db.insert(methods).values({ name: "B", slug: "b" }).returning();
    await db.insert(methodEmbeddings).values([
      { methodId: me.id, model: MODEL, vector: [1, 0], textHash: "h" },
      { methodId: other.id, model: "other-model", vector: [1, 0, 0], textHash: "h2" },
    ]);
    expect(await loadRelatedConcepts(db, me.id)).toEqual([]);
  });

  it("자기 임베딩이 없으면 빈 배열(화면은 블록째 생략)", async () => {
    const db = await createTestDb();
    const [me] = await db.insert(methods).values({ name: "A", slug: "a" }).returning();
    expect(await loadRelatedConcepts(db, me.id)).toEqual([]);
  });
});

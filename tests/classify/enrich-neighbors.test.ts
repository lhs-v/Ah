/**
 * TDD tests: classify/enrich-neighbors.ts (절 보강 related 절의 후보)
 *
 * 프롬프트가 "관련 개념"을 쓰려면 **내 서재에 실제로 있는 개념 slug**를 알아야 한다 — 모르면 LLM이
 * 그럴듯한 slug를 지어내고(벤치마크 links의 "추측 URL 금지"와 같은 실패형), 그 링크는 화면에서
 * 눌리는 순간까지 아무도 검증하지 않는다. 후보의 정의는 **같은 논문에 함께 걸린 개념**이다(임베딩
 * 이웃은 개념 페이지(T9)의 것 — 프롬프트가 Ollama에 의존하지 않게 한다).
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { papers, methods, paperMethods } from "@/db/schema";
import { collectRelatedConcepts, RELATED_CANDIDATE_MAX } from "@/classify/enrich-neighbors";

async function seedPaper(db: TestDb, title: string): Promise<string> {
  const [p] = await db.insert(papers).values({ title }).returning();
  return p.id;
}
async function seedMethod(db: TestDb, slug: string, over: { status?: "active" | "merged" } = {}) {
  const [m] = await db.insert(methods)
    .values({ name: slug.toUpperCase(), slug, status: over.status ?? "active" }).returning();
  return m.id;
}
const link = (db: TestDb, paperId: string, methodId: string) =>
  db.insert(paperMethods).values({ paperId, methodId });

describe("collectRelatedConcepts", () => {
  it("같은 논문에 함께 걸린 개념을 공유 편수 내림차순으로 준다 — 자기 자신은 뺀다", async () => {
    const db = await createTestDb();
    const [p1, p2] = [await seedPaper(db, "p1"), await seedPaper(db, "p2")];
    const self = await seedMethod(db, "flash-attention");
    const near = await seedMethod(db, "paged-attention");
    const far = await seedMethod(db, "rope");
    for (const p of [p1, p2]) { await link(db, p, self); await link(db, p, near); }
    await link(db, p1, far);

    expect(await collectRelatedConcepts(db, { kind: "method", id: self }, [p1, p2])).toEqual([
      { slug: "paged-attention", name: "PAGED-ATTENTION", sharedPapers: 2 },
      { slug: "rope", name: "ROPE", sharedPapers: 1 },
    ]);
  });

  it("🔴 보여주지 않은 논문의 개념은 후보가 아니다 — 상한(capEnrichTarget)과 같은 집합을 본다", async () => {
    const db = await createTestDb();
    const [shown, hidden] = [await seedPaper(db, "shown"), await seedPaper(db, "hidden")];
    const self = await seedMethod(db, "softmax");
    const other = await seedMethod(db, "gelu");
    await link(db, shown, self);
    await link(db, hidden, other);

    expect(await collectRelatedConcepts(db, { kind: "method", id: self }, [shown])).toEqual([]);
  });

  it("active가 아닌 개념(병합·폐기된 죽은 slug)은 후보가 아니다", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, "p");
    const self = await seedMethod(db, "mla");
    const dead = await seedMethod(db, "multi-latent-attention", { status: "merged" });
    await link(db, p, self);
    await link(db, p, dead);

    expect(await collectRelatedConcepts(db, { kind: "method", id: self }, [p])).toEqual([]);
  });

  it("분야·벤치마크 대상이면 자기 제외가 없다 — id 공간이 다르다(개념만 후보다)", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, "p");
    const m = await seedMethod(db, "attention");
    await link(db, p, m);

    const out = await collectRelatedConcepts(db, { kind: "task", id: m }, [p]); // id가 우연히 같아도
    expect(out.map((r) => r.slug)).toEqual(["attention"]);
  });

  it("논문 0편이면 조회 없이 빈 배열 · 상한은 RELATED_CANDIDATE_MAX(동수는 slug 오름차순)", async () => {
    const db = await createTestDb();
    expect(
      await collectRelatedConcepts(db, { kind: "method", id: "11111111-1111-1111-1111-111111111111" }, []),
    ).toEqual([]);

    const p = await seedPaper(db, "p");
    const self = await seedMethod(db, "self");
    await link(db, p, self);
    for (let i = 0; i < RELATED_CANDIDATE_MAX + 3; i++)
      await link(db, p, await seedMethod(db, `n-${String(i).padStart(2, "0")}`));

    const out = await collectRelatedConcepts(db, { kind: "method", id: self }, [p]);
    expect(out).toHaveLength(RELATED_CANDIDATE_MAX);
    expect(out.map((r) => r.slug)).toEqual(
      Array.from({ length: RELATED_CANDIDATE_MAX }, (_, i) => `n-${String(i).padStart(2, "0")}`),
    );
  });
});

/**
 * GET /api/anchors/preview?kind=&entityId= — 승격 미리보기(앵커 공간 /anchors 2부). 라우트 실물 + PGlite(tests/api 관례).
 * 앵커 1(태스크 Alpha — pA) + 후보(개념 Gamma — pC) → 소속 1편 · 잔여 3 → 2. 400 kind·entity_id · 404 not_found · 409 already_anchor.
 * DB 쓰기 없음 — 호출 전후 anchors 행이 같다.
 */
import { describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { anchors, embeddings, methods, paperMethods, papers, paperTasks, tasks } from "@/db/schema";
import { embedModelName } from "@/embeddings/model";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

import { GET, dynamic } from "@/app/api/anchors/preview/route";

const VEC: Record<string, number[]> = { pA: [1, 0, 0], pB: [0, 1, 0], pC: [0, 0, 1], pD: [0.6, 0.8, 0] };

let seeded: Promise<{ alpha: string; gamma: string; beta: string; merged: string }> | null = null;
function seed() {
  seeded ??= (async () => {
    const db = await dbPromise;
    const id: Record<string, string> = {};
    for (const [k, v] of Object.entries(VEC)) {
      const [p] = await db.insert(papers).values({ title: k, status: "ready" }).returning();
      id[k] = p.id;
      await db.insert(embeddings).values({ paperId: p.id, model: embedModelName(), vector: v });
    }
    const [alpha, beta] = await db.insert(tasks).values([{ slug: "alpha", name: "Alpha" }, { slug: "beta", name: "Beta" }]).returning();
    const [gamma, merged] = await db.insert(methods).values([{ slug: "gamma", name: "Gamma" }, { slug: "old", name: "Old", status: "merged" }]).returning();
    await db.insert(paperTasks).values([{ paperId: id.pA, taskId: alpha.id }, { paperId: id.pB, taskId: beta.id }]);
    await db.insert(paperMethods).values({ paperId: id.pC, methodId: gamma.id });
    await db.insert(anchors).values({ kind: "task", entityId: alpha.id, position: 0 });
    return { alpha: alpha.id, gamma: gamma.id, beta: beta.id, merged: merged.id };
  })();
  return seeded;
}

const call = async (qs: string) => {
  const res = await GET(new Request(`http://localhost/api/anchors/preview?${qs}`));
  return [res.status, await res.json()] as const;
};

describe("GET /api/anchors/preview", () => {
  it("force-dynamic", () => expect(dynamic).toBe("force-dynamic"));

  it("200 — 후보 이름 + 소속 K편 · 잔여 N → M · 겹침 · full · DB 쓰기 없음", async () => {
    const { gamma } = await seed();
    const db = await dbPromise;
    const before = await db.select().from(anchors);
    const [status, body] = await call(`kind=method&entityId=${gamma}`);
    expect(status).toBe(200);
    expect(body).toMatchObject({ name: "Gamma", kind: "method", entityId: gamma, candidateCount: 1, residualBefore: 3, residualAfter: 2, full: false, noMaterial: false });
    expect(body.overlaps).toHaveLength(1);
    expect(body.overlaps[0]).toMatchObject({ withName: "Alpha", warn: false });
    expect(await db.select().from(anchors)).toEqual(before);
  });

  it("400 {error:kind} · 400 {error:entity_id}", async () => {
    const { gamma } = await seed();
    expect(await call(`kind=area&entityId=${gamma}`)).toEqual([400, { error: "kind" }]);
    expect(await call(`entityId=${gamma}`)).toEqual([400, { error: "kind" }]);
    expect(await call("kind=method&entityId=nope")).toEqual([400, { error: "entity_id" }]);
    expect(await call("kind=task")).toEqual([400, { error: "entity_id" }]);
  });

  it("409 {error:already_anchor} · 404 {error:not_found}(없음·비활성 개념·종류 불일치)", async () => {
    const { alpha, merged, beta } = await seed();
    expect(await call(`kind=task&entityId=${alpha}`)).toEqual([409, { error: "already_anchor" }]);
    expect(await call(`kind=task&entityId=${randomUUID()}`)).toEqual([404, { error: "not_found" }]);
    expect(await call(`kind=method&entityId=${merged}`)).toEqual([404, { error: "not_found" }]);
    expect(await call(`kind=method&entityId=${beta}`)).toEqual([404, { error: "not_found" }]);
  });
});

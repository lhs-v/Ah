/**
 * anchors 저장소(스펙 §2) 테스트.
 * - 상한 6은 여기(API 검증)가 지킨다.
 * - position은 0..n−1 연속이다(색 = position).
 * - 순서 PATCH는 현재 집합과 정확히 같아야 한다.
 * - 큐레이터 연동 입구: moveAnchorEntity·dropAnchorEntity는 T4가 병합·폐기 트랜잭션에서 부른다.
 *   setTaskAnchorDef는 T4 큐레이션 ①이 부르며 task 행에만 쓴다.
 */
import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { anchors, methods, tasks } from "@/db/schema";
import { createTestDb, type TestDb } from "../helpers/db";
import {
  addAnchor, dropAnchorEntity, listAnchorSlots, listAnchors, moveAnchorEntity, removeAnchor, reorderAnchors, setTaskAnchorDef,
} from "@/anchors/store";

async function seed(db: TestDb, n: number) {
  const ts = await db.insert(tasks).values(Array.from({ length: n }, (_, i) => ({ name: `T${i}`, slug: `t${i}` }))).returning();
  return ts.map((t) => t.id);
}
const shape = async (db: TestDb) => (await listAnchors(db)).map((r) => [r.entityId, r.position]);

describe("anchors 저장소", () => {
  it("addAnchor — position = max+1 · 중복 · 엔티티 없음(삭제·비활성 개념 포함) · 상한 6", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ slug: "cot", name: "CoT" }).returning();
    const [merged] = await db.insert(methods).values({ slug: "old", name: "Old", status: "merged" }).returning();
    const r1 = await addAnchor(db, "method", m.id);
    expect(r1.ok && r1.row).toMatchObject({ kind: "method", entityId: m.id, position: 0, defVector: null });
    expect(await addAnchor(db, "method", m.id)).toEqual({ ok: false, reason: "duplicate" });
    expect(await addAnchor(db, "task", m.id)).toEqual({ ok: false, reason: "not_found" }); // kind가 다르면 다른 표를 본다
    expect(await addAnchor(db, "method", merged.id)).toEqual({ ok: false, reason: "not_found" });
    expect(await addAnchor(db, "method", randomUUID())).toEqual({ ok: false, reason: "not_found" });
    const t = await seed(db, 6);
    for (const id of t.slice(0, 5)) expect((await addAnchor(db, "task", id)).ok).toBe(true);
    expect(await addAnchor(db, "task", t[5])).toEqual({ ok: false, reason: "limit" });
    expect((await shape(db)).map(([, p]) => p)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("removeAnchor — 뒤 position을 당긴다 · 없는 id는 false", async () => {
    const db = await createTestDb();
    const t = await seed(db, 3);
    for (const id of t) await addAnchor(db, "task", id);
    const rows = await listAnchors(db);
    expect(await removeAnchor(db, rows[0].id)).toBe(true);
    expect(await shape(db)).toEqual([[t[1], 0], [t[2], 1]]);
    expect(await removeAnchor(db, rows[0].id)).toBe(false);
  });

  it("reorderAnchors — ids 순서가 곧 position · 부분집합·모르는 id·중복은 mismatch(아무것도 안 바뀜)", async () => {
    const db = await createTestDb();
    const t = await seed(db, 3);
    for (const id of t) await addAnchor(db, "task", id);
    const ids = (await listAnchors(db)).map((r) => r.id);
    for (const bad of [ids.slice(0, 2), [...ids.slice(0, 2), randomUUID()], [ids[0], ids[0], ids[1]]])
      expect(await reorderAnchors(db, bad)).toEqual({ ok: false, reason: "mismatch" });
    expect(await shape(db)).toEqual([[t[0], 0], [t[1], 1], [t[2], 2]]);
    expect(await reorderAnchors(db, [...ids].reverse())).toEqual({ ok: true });
    expect(await shape(db)).toEqual([[t[2], 0], [t[1], 1], [t[0], 2]]);
  });

  it("moveAnchorEntity — from만 앵커면 moved(자리·position 유지, def 비움) · to도 앵커면 from 행 삭제(dropped) · from 아님 none", async () => {
    const db = await createTestDb();
    const [a, b, c] = await db.insert(methods).values([{ slug: "a", name: "A" }, { slug: "b", name: "B" }, { slug: "c", name: "C" }]).returning();
    await addAnchor(db, "method", a.id);
    await addAnchor(db, "method", c.id);
    await db.update(anchors).set({ defVector: [1], defModel: "m" }); // 옮기면 옛 엔티티의 정의 벡터는 뜻을 잃는다
    expect(await moveAnchorEntity(db, "method", a.id, b.id)).toBe("moved");
    const [moved] = await listAnchors(db);
    expect(moved).toMatchObject({ entityId: b.id, position: 0, defVector: null, defModel: null });
    expect(await moveAnchorEntity(db, "method", c.id, b.id)).toBe("dropped");
    expect(await shape(db)).toEqual([[b.id, 0]]);
    expect(await moveAnchorEntity(db, "method", a.id, b.id)).toBe("none");
    expect(await moveAnchorEntity(db, "task", b.id, a.id)).toBe("none"); // kind가 다르면 남의 행
  });

  it("dropAnchorEntity — 있으면 삭제 + 당김 true · 없으면 false", async () => {
    const db = await createTestDb();
    const t = await seed(db, 2);
    for (const id of t) await addAnchor(db, "task", id);
    expect(await dropAnchorEntity(db, "task", t[0])).toBe(true);
    expect(await shape(db)).toEqual([[t[1], 0]]);
    expect(await dropAnchorEntity(db, "task", t[0])).toBe(false);
  });

  it("setTaskAnchorDef — task 행만 def_vector·def_model을 쓴다 · method 행·없는 id는 false(개념 정의는 method_embeddings)", async () => {
    const db = await createTestDb();
    const [t] = await seed(db, 1);
    const [m] = await db.insert(methods).values({ slug: "cot", name: "CoT" }).returning();
    const ta = await addAnchor(db, "task", t);
    const ma = await addAnchor(db, "method", m.id);
    if (!ta.ok || !ma.ok) throw new Error("seed");
    expect(await setTaskAnchorDef(db, ta.row.id, [0.1, 0.2], "mxbai-embed-large")).toBe(true);
    expect(await setTaskAnchorDef(db, ma.row.id, [0.3, 0.4], "mxbai-embed-large")).toBe(false);
    expect(await setTaskAnchorDef(db, randomUUID(), [1], "m")).toBe(false);
    expect((await listAnchors(db)).map((r) => [r.kind, r.position, r.defVector, r.defModel])).toEqual([
      ["task", 0, [0.1, 0.2], "mxbai-embed-large"], ["method", 1, null, null],
    ]);
  });

  it("listAnchors — position 오름차순(삽입 순서와 무관)", async () => {
    const db = await createTestDb();
    const t = await seed(db, 2);
    await db.insert(anchors).values([{ kind: "task", entityId: t[0], position: 1 }, { kind: "task", entityId: t[1], position: 0 }]);
    expect(await shape(db)).toEqual([[t[1], 0], [t[0], 1]]);
  });

  it("listAnchorSlots — id·kind·entityId·position만(정의 임베딩 없이) · listAnchors와 같은 순서", async () => {
    const db = await createTestDb();
    const t = await seed(db, 2);
    const [a] = await db.insert(anchors).values({ kind: "task", entityId: t[0], position: 1, defVector: [0.1, 0.2], defModel: "m" }).returning();
    const [b] = await db.insert(anchors).values({ kind: "task", entityId: t[1], position: 0 }).returning();
    const slots = await listAnchorSlots(db);
    expect(slots).toEqual([
      { id: b.id, kind: "task", entityId: t[1], position: 0 },
      { id: a.id, kind: "task", entityId: t[0], position: 1 },
    ]);
    expect(slots.map((s) => s.id)).toEqual((await listAnchors(db)).map((r) => r.id));
  });
});

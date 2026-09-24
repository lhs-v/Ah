/**
 * 큐레이터 ↔ 앵커 연동(앵커 묶음 A10 · 스펙 §2 "큐레이터 연동") — PGlite 왕복.
 *
 * 잡는 계약: ① 병합이 앵커 개념을 삼키면 anchors 행이 to로 **같은 행째** 따라간다 ② to도 이미 앵커면
 * from 행만 빠진다(6 상한 유지) ③ 병합이 거절되면 앵커는 무접촉 ④ 원장 before의 표지(anchor·anchorTo)가
 * 그 두 경우를 가른다 ⑤ 되돌리기가 표지대로 되감는다(to 앵커를 빼앗지 않고, 6개가 찼으면 건너뛴다)
 * ⑥ 사람이 누른 제안 적용(merge·discard)도 같은 규칙이다.
 */
import { describe, it, expect } from "vitest";
import { asc, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { createTestDb, type TestDb } from "../helpers/db";
import { anchors, methodRevisions, methods } from "@/db/schema";
import { applyCurateDecision } from "@/curate/apply";
import { applyProposal } from "@/curate/proposals";
import { revertMethodRevision } from "@/curate/revert";
import type { CurateDecision } from "@/curate/parse";

const decision = (over: Partial<CurateDecision>): CurateDecision =>
  ({ merge: [], rename: [], split: [], discard: [], ...over });
async function seedMethod(db: TestDb, slug: string) {
  // origin 'auto' — 둘 다 cwc면 cwc_pair 강등이라 자동 적용 경로를 못 탄다(apply.ts 머리주석).
  const [m] = await db.insert(methods).values({ slug, name: slug.toUpperCase(), origin: "auto" }).returning();
  return m;
}
const anchorRows = (db: TestDb) => db.select().from(anchors).orderBy(asc(anchors.position));
const onlyRevision = async (db: TestDb) => (await db.select().from(methodRevisions))[0];

describe("applyCurateDecision merge — 앵커 이전", () => {
  it("from이 앵커면 같은 행이 to로 따라간다 · 원장 before에 anchor 표지", async () => {
    const db = await createTestDb();
    const from = await seedMethod(db, "mla");
    const to = await seedMethod(db, "multi-latent-attention");
    const [a] = await db.insert(anchors).values({ kind: "method", entityId: from.id, position: 0 }).returning();

    const report = await applyCurateDecision(db, decision({ merge: [{ from: from.id, to: to.id, reason: "약어" }] }));
    expect(report.merged).toBe(1);
    expect((await anchorRows(db)).map((r) => [r.id, r.kind, r.entityId])).toEqual([[a.id, "method", to.id]]);
    expect((await onlyRevision(db)).before).toEqual({
      fromName: "MLA", fromSlug: "mla", toName: "MULTI-LATENT-ATTENTION", anchor: true,
    });
  });

  it("to도 앵커면 from 행만 빠진다 · 표지 anchor+anchorTo", async () => {
    const db = await createTestDb();
    const from = await seedMethod(db, "cot");
    const to = await seedMethod(db, "chain-of-thought");
    await db.insert(anchors).values([
      { kind: "method", entityId: from.id, position: 0 },
      { kind: "method", entityId: to.id, position: 1 },
    ]);
    await applyCurateDecision(db, decision({ merge: [{ from: from.id, to: to.id, reason: "같은 것" }] }));
    expect((await anchorRows(db)).map((r) => [r.entityId, r.position])).toEqual([[to.id, 0]]); // 뒤 position 당김(T3 compact)
    expect((await onlyRevision(db)).before).toMatchObject({ anchor: true, anchorTo: true });
  });

  it("병합이 거절되면(to가 merged) 앵커는 무접촉 · 원장 없음", async () => {
    const db = await createTestDb();
    const from = await seedMethod(db, "a");
    const dead = await seedMethod(db, "d");
    await db.update(methods).set({ status: "merged" }).where(eq(methods.id, dead.id));
    await db.insert(anchors).values({ kind: "method", entityId: from.id, position: 0 });
    const report = await applyCurateDecision(db, decision({ merge: [{ from: from.id, to: dead.id, reason: "r" }] }));
    expect(report.skipped[0].why).toMatch(/^merge_failed:/);
    expect((await anchorRows(db)).map((r) => r.entityId)).toEqual([from.id]);
    expect(await db.select().from(methodRevisions)).toHaveLength(0);
  });
});

describe("revertMethodRevision — 앵커도 되감는다", () => {
  it("anchor 표지: to로 갔던 행이 from으로 돌아온다(같은 행)", async () => {
    const db = await createTestDb();
    const from = await seedMethod(db, "mla");
    const to = await seedMethod(db, "mla-full");
    const [a] = await db.insert(anchors).values({ kind: "method", entityId: from.id, position: 0 }).returning();
    await applyCurateDecision(db, decision({ merge: [{ from: from.id, to: to.id, reason: "r" }] }));

    expect(await revertMethodRevision(db, (await onlyRevision(db)).id)).toEqual({ ok: true });
    expect((await anchorRows(db)).map((r) => [r.id, r.entityId])).toEqual([[a.id, from.id]]);
  });

  it("anchor+anchorTo 표지: to 앵커는 그대로, from을 다시 올린다", async () => {
    const db = await createTestDb();
    const from = await seedMethod(db, "cot");
    const to = await seedMethod(db, "chain-of-thought");
    await db.insert(anchors).values([
      { kind: "method", entityId: from.id, position: 0 },
      { kind: "method", entityId: to.id, position: 1 },
    ]);
    await applyCurateDecision(db, decision({ merge: [{ from: from.id, to: to.id, reason: "r" }] }));
    expect(await revertMethodRevision(db, (await onlyRevision(db)).id)).toEqual({ ok: true });
    expect((await anchorRows(db)).map((r) => r.entityId)).toEqual([to.id, from.id]); // from은 끝 position
  });

  it("그 사이 6개가 찼으면 from을 올리지 않는다 — 되돌리기는 성공(상한은 되돌리기도 넘지 않는다)", async () => {
    const db = await createTestDb();
    const from = await seedMethod(db, "cot");
    const to = await seedMethod(db, "chain-of-thought");
    await db.insert(anchors).values([
      { kind: "method", entityId: from.id, position: 0 },
      { kind: "method", entityId: to.id, position: 1 },
      ...[2, 3, 4, 5].map((position) => ({ kind: "task" as const, entityId: randomUUID(), position })),
    ]);
    await applyCurateDecision(db, decision({ merge: [{ from: from.id, to: to.id, reason: "r" }] }));
    // 병합 뒤 5행(0..4) — 사람이 빈자리를 채웠다
    await db.insert(anchors).values({ kind: "task", entityId: randomUUID(), position: 5 });
    expect(await revertMethodRevision(db, (await onlyRevision(db)).id)).toEqual({ ok: true });
    const rows = await anchorRows(db);
    expect(rows).toHaveLength(6);
    expect(rows.map((r) => r.entityId)).not.toContain(from.id);
  });
});

describe("applyProposal — 사람이 누른 적용도 같은 규칙", () => {
  it("merge 제안 적용: 앵커 이전 + applied before 표지", async () => {
    const db = await createTestDb();
    const from = await seedMethod(db, "flashattn");
    const to = await seedMethod(db, "flash-attention");
    await db.insert(anchors).values({ kind: "method", entityId: from.id, position: 0 });
    const [rev] = await db.insert(methodRevisions).values({
      methodId: from.id, action: "merge", status: "proposed", actor: "llm",
      before: { fromName: "FLASHATTN", fromSlug: "flashattn", toName: "FLASH-ATTENTION" },
      after: { to: to.id, toName: "FLASH-ATTENTION" }, reason: "r", evidence: { guard: "user_touched" },
    }).returning();
    expect(await applyProposal(db, rev.id)).toEqual({ ok: true });
    expect((await anchorRows(db)).map((r) => r.entityId)).toEqual([to.id]);
    expect((await onlyRevision(db)).before).toMatchObject({ anchor: true });
  });

  it("discard 제안 적용: 앵커 행 삭제 + before.anchor 표지", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "noise");
    await db.insert(anchors).values({ kind: "method", entityId: m.id, position: 0 });
    const [rev] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "discard", status: "proposed", actor: "llm", after: {}, reason: "논문 이름", evidence: {},
    }).returning();
    expect(await applyProposal(db, rev.id)).toEqual({ ok: true });
    expect(await anchorRows(db)).toHaveLength(0);
    expect((await onlyRevision(db)).before).toEqual({ name: "NOISE", aliases: [], status: "active", anchor: true });
  });
});

/**
 * anchors 표의 **유일한 입구**(스펙 §2·§3 · A1·A10) — 서버 전용(DB). "use client" 파일은 import하지 않는다.
 * anchors에 쓰는 코드는 이 파일에만 있다. 읽기도 여기 두 벌(listAnchors 전 칸 · listAnchorSlots 자리 칸만)을 거친다. 큐레이터 병합·폐기(T4 apply·revert·proposals)도, 큐레이션 회차 ①의 태스크 정의
 * 임베딩 채움(T4 refreshTaskAnchorDefs → setTaskAnchorDef)도 이 파일의 함수를 거친다. 다른 파일이 db.update(anchors)를
 * 직접 부르면 아래 불변식을 우회하게 된다.
 *
 * 불변식 둘:
 * ① 동시 앵커 ≤ ANCHOR_MAX. DB 제약이 아니라 여기(addAnchor)가 지킨다(정책 표 관례 — 화면이 스위치를 두 벌 갖지 않게).
 * ② position은 0..n−1 연속이다. 색이 hueForPosition(position)이라(R2) 구멍이 생기면 색이 건너뛴다. 그래서 행을 지우는
 *    세 경로(remove·move dropped·drop)가 모두 compactAfter를 거친다.
 * 큐레이터 연동(T4): 병합이 앵커 개념을 삼키면 moveAnchorEntity(from→to)를, 폐기면 dropAnchorEntity를 부른다. to가 이미
 * 앵커면 from 행을 지운다(6 상한 유지 · 같은 엔티티 두 행 금지). 트랜잭션 핸들(tx)을 Db로 받아도 된다. 안쪽 transaction은
 * savepoint로 내려간다(curate/apply.ts가 mergeMethod에 tx를 넘기는 것과 같은 경로).
 * 동시성: 두 요청이 동시에 5→6을 넘는 경합은 막지 않는다(단일 사용자다. 유니크 인덱스는 중복만 막는다).
 */
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { anchors, methods, tasks, type AnchorRow } from "@/db/schema";
import type { Db } from "@/db/client";
import { ANCHOR_MAX, type AnchorKind } from "./vocab";

export type AddAnchorResult = { ok: true; row: AnchorRow } | { ok: false; reason: "limit" | "duplicate" | "not_found" };

export async function listAnchors(db: Db): Promise<AnchorRow[]> {
  return db.select().from(anchors).orderBy(asc(anchors.position), asc(anchors.id));
}

/** 앵커 자리(이름·색 풀이에 드는 칸만) — listAnchors와 같은 순서. 정의 임베딩(def_vector)을 싣지 않는 얇은 읽기라
 *  요청마다 부르는 화면(홈 스포트라이트 — spotlight/load.ts)이 쓴다. */
export type AnchorSlot = Pick<AnchorRow, "id" | "kind" | "entityId" | "position">;
export async function listAnchorSlots(db: Db): Promise<AnchorSlot[]> {
  return db.select({ id: anchors.id, kind: anchors.kind, entityId: anchors.entityId, position: anchors.position })
    .from(anchors).orderBy(asc(anchors.position), asc(anchors.id));
}

/** 개념은 활성(active)만 본다. merged·discarded·pending은 앵커가 될 수 없다. 태스크에는 status가 없다. */
async function entityExists(db: Db, kind: AnchorKind, entityId: string): Promise<boolean> {
  const rows = kind === "method"
    ? await db.select({ id: methods.id }).from(methods).where(and(eq(methods.id, entityId), eq(methods.status, "active")))
    : await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, entityId));
  return rows.length > 0;
}

async function compactAfter(tx: Db, removedPosition: number): Promise<void> {
  await tx.update(anchors).set({ position: sql`${anchors.position} - 1` }).where(gt(anchors.position, removedPosition));
}

export async function addAnchor(db: Db, kind: AnchorKind, entityId: string): Promise<AddAnchorResult> {
  if (!(await entityExists(db, kind, entityId))) return { ok: false, reason: "not_found" };
  return db.transaction(async (tx): Promise<AddAnchorResult> => {
    const rows = await tx.select().from(anchors);
    // 중복을 상한보다 먼저 본다. 이미 앵커인 것을 다시 올리면 "꽉 찼다"보다 "이미 있다"가 맞는 답이다.
    if (rows.some((r) => r.kind === kind && r.entityId === entityId)) return { ok: false, reason: "duplicate" };
    if (rows.length >= ANCHOR_MAX) return { ok: false, reason: "limit" };
    const position = rows.reduce((m, r) => Math.max(m, r.position + 1), 0);
    const [row] = await tx.insert(anchors).values({ kind, entityId, position })
      .onConflictDoNothing({ target: [anchors.kind, anchors.entityId] }).returning();
    return row ? { ok: true, row } : { ok: false, reason: "duplicate" };
  });
}

export async function removeAnchor(db: Db, id: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [gone] = await tx.delete(anchors).where(eq(anchors.id, id)).returning();
    if (!gone) return false;
    await compactAfter(tx, gone.position);
    return true;
  });
}

export async function reorderAnchors(db: Db, ids: readonly string[]): Promise<{ ok: true } | { ok: false; reason: "mismatch" }> {
  return db.transaction(async (tx): Promise<{ ok: true } | { ok: false; reason: "mismatch" }> => {
    const current = new Set((await tx.select({ id: anchors.id }).from(anchors)).map((r) => r.id));
    if (ids.length !== current.size || new Set(ids).size !== ids.length || ids.some((id) => !current.has(id))) {
      return { ok: false, reason: "mismatch" };
    }
    for (const [i, id] of ids.entries()) await tx.update(anchors).set({ position: i }).where(eq(anchors.id, id));
    return { ok: true };
  });
}

export async function moveAnchorEntity(db: Db, kind: AnchorKind, fromId: string, toId: string): Promise<"moved" | "dropped" | "none"> {
  if (fromId === toId) return "none";
  return db.transaction(async (tx): Promise<"moved" | "dropped" | "none"> => {
    const [from] = await tx.select().from(anchors).where(and(eq(anchors.kind, kind), eq(anchors.entityId, fromId)));
    if (!from) return "none";
    const [to] = await tx.select({ id: anchors.id }).from(anchors).where(and(eq(anchors.kind, kind), eq(anchors.entityId, toId)));
    if (to) {
      await tx.delete(anchors).where(eq(anchors.id, from.id));
      await compactAfter(tx, from.position);
      return "dropped";
    }
    // 자리(position = 색)는 유지한다. 사용자에게는 "같은 앵커의 이름이 바뀐 것"으로 보인다. 정의 벡터는 옛 엔티티 것이라 비운다
    // (태스크 앵커는 다음 큐레이션 ①이 다시 채운다).
    await tx.update(anchors).set({ entityId: toId, defVector: null, defModel: null }).where(eq(anchors.id, from.id));
    return "moved";
  });
}

export async function dropAnchorEntity(db: Db, kind: AnchorKind, entityId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [gone] = await tx.delete(anchors).where(and(eq(anchors.kind, kind), eq(anchors.entityId, entityId))).returning();
    if (!gone) return false;
    await compactAfter(tx, gone.position);
    return true;
  });
}

/**
 * 태스크 앵커 정의 임베딩(이름+설명)을 쓴다. 부르는 쪽은 큐레이션 회차 ①(T4 refreshTaskAnchorDefs)뿐이다. 웹은 Ollama를 부르지 않는다.
 * task 행만 쓴다. method 앵커의 정의는 method_embeddings가 원천이라 여기에 두 벌을 두지 않는다(false를 돌려준다).
 * model은 논문 임베딩과 같은 embedModelName()이어야 로더가 읽는다(R12 — 다르면 무시된다).
 */
export async function setTaskAnchorDef(db: Db, id: string, vector: number[], model: string): Promise<boolean> {
  const rows = await db.update(anchors).set({ defVector: vector, defModel: model })
    .where(and(eq(anchors.id, id), eq(anchors.kind, "task"))).returning({ id: anchors.id });
  return rows.length > 0;
}

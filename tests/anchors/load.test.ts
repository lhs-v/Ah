/**
 * loadPaperAnchors(스펙 §2 서버 로더 · §4) 테스트.
 * - 조인 재료: anchors, embeddings(같은 모델만 — R12), 링크, 개념 임베딩
 * - assign은 1회 부른다. 그 결과를 view.assign으로 그대로 싣는지 본다(R9).
 * - Map 형상 · 태스크 def_vector가 null이거나 모델이 다른 경로
 * - 대상 없는 앵커(R1 — slug "" · noMaterial) · 벡터 없는 논문(R3)
 * - 앵커 0이면 전부 잔여 + 제안
 * - 미리보기 재료(/anchors 1부): view.inputs·view.paperVectors 노출 · loadCandidateInput(후보 하나의 AnchorInput — 앵커 조립과 같은 규칙)
 */
import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { anchors, embeddings, methodEmbeddings, methods, paperMethods, papers, paperTasks, tasks } from "@/db/schema";
import { createTestDb } from "../helpers/db";
import { embedModelName } from "@/embeddings/model";
import { loadCandidateInput, loadPaperAnchors, paperAnchorOf } from "@/anchors/load";
import { ANCHOR_HUES, RESIDUAL_HUE } from "@/anchors/palette";

const VEC: Record<string, number[]> = { pA: [1, 0, 0], pB: [0, 1, 0], pC: [0, 0, 1], pD: [0.6, 0.8, 0] };

async function world() {
  const db = await createTestDb();
  const model = embedModelName(); // 로더가 읽는 모델과 같은 이름 — 다른 이름으로 심으면 전부 byPaper 밖이다(R12)
  const id: Record<string, string> = {};
  for (const k of [...Object.keys(VEC), "noVec", "otherModel"]) {
    const [p] = await db.insert(papers).values({ title: k, status: "ready" }).returning();
    id[k] = p.id;
  }
  for (const [k, v] of Object.entries(VEC)) await db.insert(embeddings).values({ paperId: id[k], model, vector: v });
  await db.insert(embeddings).values({ paperId: id.otherModel, model: "other-model", vector: [9, 9] }); // 차원도 다르다 — 섞이면 NaN
  const [alpha, gamma] = await db.insert(methods).values([{ slug: "alpha", name: "Alpha" }, { slug: "gamma", name: "Gamma" }]).returning();
  const [beta] = await db.insert(tasks).values({ slug: "beta", name: "Beta" }).returning();
  await db.insert(paperMethods).values([{ paperId: id.pA, methodId: alpha.id }, { paperId: id.pC, methodId: gamma.id }]);
  await db.insert(paperTasks).values({ paperId: id.pB, taskId: beta.id });
  return { db, model, id, alpha, gamma, beta };
}

describe("loadPaperAnchors", () => {
  it("앵커 0 — 벡터 있는 논문 전부 잔여(회색)·제안 = 태스크 먼저 → 링크 편수 → 이름 순 · 다른 모델·벡터 없는 논문은 byPaper 밖", async () => {
    const { db, id } = await world();
    const v = await loadPaperAnchors(db);
    expect(v).toMatchObject({ anchors: [], overlaps: [], paperCount: 4, residualCount: 4 });
    expect(v.assign.byPaper.size).toBe(4);
    expect(v.byPaper.get(id.pA)).toEqual({ anchorId: null, name: null, slug: null, hue: RESIDUAL_HUE, sims: [], residual: true, fit: null });
    expect(v.byPaper.has(id.noVec) || v.byPaper.has(id.otherModel)).toBe(false);
    expect(v.proposals.map((p) => [p.name, p.residualCount])).toEqual([["Beta", 1], ["Alpha", 1], ["Gamma", 1]]); // 태스크 먼저
    expect(paperAnchorOf(v, id.noVec)).toEqual({ anchorId: null, name: null, slug: null, hue: RESIDUAL_HUE, sims: [], residual: true, fit: null });
  });

  it("제안 focus — 벡터 보유 논문의 30% 이상에 링크된 엔티티는 빠진다 · 총 링크는 벡터 보유 논문만 센다(분모와 같은 모집단)", async () => {
    const { db, id, alpha, gamma } = await world();
    await db.insert(paperMethods).values([
      { paperId: id.pB, methodId: alpha.id }, // Alpha 2/4 = 50% → 범용
      { paperId: id.noVec, methodId: gamma.id }, { paperId: id.otherModel, methodId: gamma.id }, // 벡터 밖 링크 — Gamma는 1/4로 남는다
    ]);
    const v = await loadPaperAnchors(db);
    expect(v.proposals.map((p) => [p.name, p.residualCount])).toEqual([["Beta", 1], ["Gamma", 1]]);
  });

  it("개념·태스크 앵커 — 1순위 이름·slug·색(position) · 잔여 논문의 링크만 제안 · def null이면 링크 합 · view.assign은 assign 원본(R9)", async () => {
    const { db, id, alpha, beta } = await world();
    const [a0] = await db.insert(anchors).values({ kind: "method", entityId: alpha.id, position: 0 }).returning();
    const [a1] = await db.insert(anchors).values({ kind: "task", entityId: beta.id, position: 1 }).returning();
    const v = await loadPaperAnchors(db);
    expect(v.anchors.map((a) => [a.id, a.name, a.slug, a.hue, a.count])).toEqual([
      [a0.id, "Alpha", "alpha", ANCHOR_HUES[0], 1], [a1.id, "Beta", "beta", ANCHOR_HUES[1], 2],
    ]);
    expect(v.byPaper.get(id.pA)).toMatchObject({ anchorId: a0.id, name: "Alpha", hue: ANCHOR_HUES[0], residual: false });
    expect(v.byPaper.get(id.pD)).toMatchObject({ anchorId: a1.id, slug: "beta", hue: ANCHOR_HUES[1] });
    expect(v.byPaper.get(id.pC)).toMatchObject({ anchorId: null, hue: RESIDUAL_HUE, residual: true });
    expect(v.byPaper.get(id.pC)!.sims).toHaveLength(2);
    expect(v.residualCount).toBe(1);
    expect(v.proposals.map((p) => [p.kind, p.name])).toEqual([["method", "Gamma"]]);
    // R9 — 배치(T6)가 쓰는 원본. 범례 칸과 같은 배열이고, 인덱스 계약(top = sims 위치)을 그대로 싣는다.
    expect(v.assign.anchors).toEqual(v.anchors);
    expect(v.assign.byPaper.size).toBe(v.paperCount);
    expect(v.assign.byPaper.get(id.pD)).toMatchObject({ anchorId: a1.id, top: 1, second: 0 });
    expect(v.assign.byPaper.get(id.pD)!.sims).toBe(v.byPaper.get(id.pD)!.sims); // 같은 배열 — 사본을 만들지 않는다
  });

  it("anchorRows를 넘기면 listAnchors를 다시 읽지 않고 그 행을 쓴다(태스크 상세가 한 요청에 한 번만 읽게)", async () => {
    const { db, alpha } = await world();
    await db.insert(anchors).values({ kind: "method", entityId: alpha.id, position: 0 });
    expect((await loadPaperAnchors(db, [])).anchors).toEqual([]); // DB엔 앵커가 있어도 넘긴 행만 본다
    expect((await loadPaperAnchors(db)).anchors.map((a) => a.name)).toEqual(["Alpha"]);
  });

  it("태스크 정의 벡터 — 같은 모델이면 ×3 프라이어(pC → Beta, pD 잔여) · 모델이 다르면 무시", async () => {
    const { db, model, id, alpha, beta } = await world();
    await db.insert(anchors).values({ kind: "method", entityId: alpha.id, position: 0 });
    const [t] = await db.insert(anchors).values({ kind: "task", entityId: beta.id, position: 1, defVector: [0, 0.6, 0.8], defModel: model }).returning();
    const v = await loadPaperAnchors(db);
    expect(v.byPaper.get(id.pC)!.anchorId).toBe(t.id);
    expect(v.byPaper.get(id.pD)!.residual).toBe(true);
    await db.update(anchors).set({ defModel: "old-model" }).where(eq(anchors.id, t.id));
    const w = await loadPaperAnchors(db);
    expect(w.byPaper.get(id.pC)!.residual).toBe(true);
    expect(w.byPaper.get(id.pD)!.anchorId).toBe(t.id);
  });

  it("재료 판정 — 대상 없음·비활성 개념은 자리표시 이름 + slug \"\" + noMaterial(R1·R12) · 링크 0이어도 개념 임베딩(같은 모델)이 있으면 재료", async () => {
    const { db, model } = await world();
    const [merged] = await db.insert(methods).values({ slug: "old", name: "Old", status: "merged" }).returning();
    const [lonely] = await db.insert(methods).values({ slug: "lonely", name: "Lonely" }).returning();
    await db.insert(methodEmbeddings).values({ methodId: lonely.id, model, vector: [0, 0, 1], textHash: "h" });
    await db.insert(anchors).values([
      { kind: "method", entityId: randomUUID(), position: 0 },
      { kind: "method", entityId: merged.id, position: 1 },
      { kind: "method", entityId: lonely.id, position: 2 },
      { kind: "task", entityId: randomUUID(), position: 3 },
    ]);
    const v = await loadPaperAnchors(db);
    expect(v.anchors.map((a) => [a.name, a.slug, a.noMaterial])).toEqual([
      ["(삭제된 개념)", "", true], ["(삭제된 개념)", "", true], ["Lonely", "lonely", false], ["(삭제된 태스크)", "", true],
    ]);
  });
  it("미리보기 재료 — view.inputs = assign에 넣은 앵커 입력(position 순) · view.paperVectors = 현재 모델 벡터(R12)", async () => {
    const { db, id, alpha, beta } = await world();
    const [a0] = await db.insert(anchors).values({ kind: "method", entityId: alpha.id, position: 0 }).returning();
    await db.insert(anchors).values({ kind: "task", entityId: beta.id, position: 1 });
    const v = await loadPaperAnchors(db);
    expect(v.inputs.map((i) => [i.name, i.position, i.linkedPaperIds])).toEqual([["Alpha", 0, [id.pA]], ["Beta", 1, [id.pB]]]);
    expect(v.inputs[0].id).toBe(a0.id);
    expect([...v.paperVectors.keys()].sort()).toEqual([id.pA, id.pB, id.pC, id.pD].sort());
    expect(v.paperVectors.get(id.pD)).toEqual(VEC.pD);
  });

  it("loadCandidateInput — 개념(활성 링크 + 같은 모델 정의 임베딩)·태스크(링크 · 정의 없음) · 없음·비활성이면 null", async () => {
    const { db, model, id, gamma, beta } = await world();
    await db.insert(methodEmbeddings).values({ methodId: gamma.id, model, vector: [0, 0, 1], textHash: "h" });
    const m = await loadCandidateInput(db, "method", gamma.id);
    expect(m).toMatchObject({ kind: "method", entityId: gamma.id, name: "Gamma", slug: "gamma", linkedPaperIds: [id.pC], defVector: [0, 0, 1] });
    const t = await loadCandidateInput(db, "task", beta.id);
    expect(t).toMatchObject({ kind: "task", entityId: beta.id, name: "Beta", slug: "beta", linkedPaperIds: [id.pB], defVector: null });
    const [merged] = await db.insert(methods).values({ slug: "gone", name: "Gone", status: "merged" }).returning();
    expect(await loadCandidateInput(db, "method", merged.id)).toBeNull();
    expect(await loadCandidateInput(db, "task", randomUUID())).toBeNull();
    expect(await loadCandidateInput(db, "method", beta.id)).toBeNull(); // 종류가 다르면 없는 것
  });
});

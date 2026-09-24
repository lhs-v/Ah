/**
 * 논문 허브 칩(앵커 묶음 §3) — 논문 앵커 칩(paperArea)과 태스크 칩의 앵커 표지.
 * paperArea = 그 논문의 앵커(벡터 유사도 1순위 — primary task와 무관) · kind를 실어 링크가 개념/태스크 페이지로 갈린다(m32).
 * 태스크 칩의 anchorId = 그 태스크가 **앵커 자신**일 때만(교차 표지 재료 — R17 키로 비교).
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, tasks, paperTasks, methods, paperMethods } from "@/db/schema";
import { loadPaperHubData } from "@/app/papers/[id]/paper-hub-data";
import { addAnchor } from "@/anchors/store";
import { RESIDUAL_HUE, hueForPosition } from "@/anchors/palette";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";

describe("loadPaperHubData — 앵커 칩", () => {
  it("논문 앵커 = paperArea(kind task) · 태스크 칩: 같은 앵커·다른 앵커(교차 재료)·앵커 아님(회색)", async () => {
    const db = await createTestDb();
    const mk = async (t: string) => (await db.insert(papers).values({ title: t }).returning())[0];
    const p = await mk("P"); const q = await mk("Q"); const r = await mk("R");
    await seedPaperVector(db, p.id, axis(0, 3)); await seedPaperVector(db, q.id, axis(1, 3)); await seedPaperVector(db, r.id, axis(2, 3));
    const a = await seedTaskAnchor(db, { slug: "task-a", name: "Task A", paperIds: [p.id] });   // position 0
    const b = await seedTaskAnchor(db, { slug: "task-b", name: "Task B", paperIds: [q.id] });   // position 1
    await db.insert(paperTasks).values({ paperId: p.id, taskId: b.taskId, isPrimary: false });  // p도 task-b에 걸린다(교차)
    const [c] = await db.insert(tasks).values({ name: "Task C", slug: "task-c" }).returning();
    await db.insert(paperTasks).values({ paperId: p.id, taskId: c.id, isPrimary: false });
    const hub = await loadPaperHubData(db, p.id);
    expect(hub.paperArea).toEqual({ anchorId: a.anchorId, kind: "task", name: "Task A", slug: "task-a", hue: hueForPosition(0) });
    const bySlug = new Map(hub.taskChips.map((t) => [t.slug, t]));
    expect([bySlug.get("task-a")!.anchorId, bySlug.get("task-a")!.hue]).toEqual([a.anchorId, hueForPosition(0)]);
    expect([bySlug.get("task-b")!.anchorId, bySlug.get("task-b")!.anchorName, bySlug.get("task-b")!.hue]).toEqual([b.anchorId, "Task B", hueForPosition(1)]);
    expect([bySlug.get("task-c")!.anchorId, bySlug.get("task-c")!.hue]).toEqual([null, RESIDUAL_HUE]);
  });

  it("개념 앵커 논문은 paperArea.kind = method(링크가 /concepts/<slug>로 간다)", async () => {
    const db = await createTestDb();
    const [x] = await db.insert(papers).values({ title: "X" }).returning();
    const [y] = await db.insert(papers).values({ title: "Y" }).returning();
    await seedPaperVector(db, x.id, axis(0, 2)); await seedPaperVector(db, y.id, axis(1, 2));
    const [m] = await db.insert(methods).values({ name: "Attention", slug: "attention" }).returning();
    await db.insert(paperMethods).values({ paperId: x.id, methodId: m.id });
    const res = await addAnchor(db, "method", m.id);
    if (!res.ok) throw new Error(res.reason);
    expect((await loadPaperHubData(db, x.id)).paperArea).toMatchObject({ anchorId: res.row.id, kind: "method", slug: "attention" });
  });

  it("잔여 논문(벡터 없음)은 paperArea null — 잔여는 이름 칩을 달지 않는다(A3)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    expect((await loadPaperHubData(db, p.id)).paperArea).toBeNull();
  });
});

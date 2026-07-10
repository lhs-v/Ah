import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, edges } from "@/db/schema";
import { loadGraph } from "@/graph/query";

describe("loadGraph", () => {
  it("노드(논문)와 엣지를 함께 반환한다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A", kind: "uploaded" }).returning();
    const [b] = await db.insert(papers).values({ title: "B", isMilestone: true }).returning();
    const [src, dst] = [a.id, b.id].sort();
    await db.insert(edges).values({ srcId: src, dstId: dst, type: "semantic", weight: 80 });
    const graph = await loadGraph(db);
    expect(graph.nodes).toHaveLength(2);
    expect(graph.nodes.find((n) => n.id === a.id)?.title).toBe("A");
    expect(graph.nodes.find((n) => n.id === b.id)?.isMilestone).toBe(true);
    expect(graph.links).toHaveLength(1);
    expect(graph.links[0]).toMatchObject({ source: src, target: dst, type: "semantic", weight: 80 });
  });

  it("엣지가 없는 고립 노드도 포함한다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ title: "Lonely" }).returning();
    const graph = await loadGraph(db);
    expect(graph.nodes).toHaveLength(1);
    expect(graph.links).toHaveLength(0);
  });

  it("제목 없는 논문은 '(제목 미상)'으로 표시한다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({}).returning();
    const graph = await loadGraph(db);
    expect(graph.nodes[0].title).toBe("(제목 미상)");
  });

  it("노드에 degree(연결도)·reception(반향수)·alias를 실어 보낸다", async () => {
    const { paperReception } = await import("@/db/schema");
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "BERT: Pre-training of X", isMilestone: true }).returning();
    const [b] = await db.insert(papers).values({ title: "Attention Is All You Need", kind: "uploaded" }).returning();
    const [c] = await db.insert(papers).values({ title: "Lonely Paper", kind: "uploaded" }).returning();
    // a-b 엣지 1개
    const [src, dst] = [a.id, b.id].sort();
    await db.insert(edges).values({ srcId: src, dstId: dst, type: "semantic", weight: 80 });
    // a에 reception 2건
    await db.insert(paperReception).values([
      { paperId: a.id, source: "s2_context", text: "x" },
      { paperId: a.id, source: "s2_context", text: "y" },
    ]);
    const graph = await loadGraph(db);
    const na = graph.nodes.find((n) => n.id === a.id)!;
    const nb = graph.nodes.find((n) => n.id === b.id)!;
    const nc = graph.nodes.find((n) => n.id === c.id)!;
    expect(na.degree).toBe(1);
    expect(nb.degree).toBe(1);
    expect(nc.degree).toBe(0); // 고립
    expect(na.reception).toBe(2);
    expect(nb.reception).toBe(0);
    expect(na.alias).toBe("BERT"); // 콜론 앞
    expect(nb.alias).toBe("Attention Is All You Need"); // 22자 이내(전체 반환)
  });
});

import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, edges } from "@/db/schema";
import { loadGraph } from "@/graph/query";

describe("loadGraph", () => {
  it("노드(논문)와 엣지를 함께 반환한다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A", kind: "uploaded" }).returning();
    const [b] = await db.insert(papers).values({ title: "B", kind: "milestone" }).returning();
    const [src, dst] = [a.id, b.id].sort();
    await db.insert(edges).values({ srcId: src, dstId: dst, type: "semantic", weight: 80 });
    const graph = await loadGraph(db);
    expect(graph.nodes).toHaveLength(2);
    expect(graph.nodes.find((n) => n.id === a.id)?.title).toBe("A");
    expect(graph.nodes.find((n) => n.id === b.id)?.kind).toBe("milestone");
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
});

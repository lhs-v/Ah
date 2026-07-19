import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { loadGraph2 } from "@/graph/query2";
import { papers } from "@/db/schema";

describe("venue 모드 추가 후 기존 파이프라인 무손상", () => {
  it("loadGraph2 노드에 venue 노드가 추가되지 않는다(kind는 paper/concept/stub만)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([{ title: "P", status: "ready" }]);
    const g = await loadGraph2(db);
    for (const n of g.nodes) expect(["paper", "concept", "stub"]).toContain(n.kind);
  });
  it("노드에 venueSlug 필드가 존재(venue 배치 입력)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([{ title: "P", status: "ready" }]);
    const g = await loadGraph2(db);
    const paper = g.nodes.find((n) => n.kind === "paper")!;
    expect("venueSlug" in paper).toBe(true);
  });
});

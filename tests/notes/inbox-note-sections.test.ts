import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, classifyInbox } from "@/db/schema";
import { loadInboxData } from "@/app/inbox/inbox-data";

describe("inbox-data note 섹션", () => {
  it("note_task_link·note_concept_link·note_benchmark_link는 로드하고 note_area_suggest는 제외(§5e)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", status: "ready" }).returning();
    await db.insert(classifyInbox).values([
      { kind: "note_task_link", status: "pending", payload: { paperId: p.id, slug: "retrieval", reason: "r", quotes: ["q"], isNew: false } },
      { kind: "note_concept_link", status: "pending", payload: { paperId: p.id, slug: "attention", reason: "r2", quotes: ["q2"], isNew: true } },
      // 벤치마크 채널(벤치마크 엔티티 Task 4·h1-6) — 개념 카드와 같은 payload 문법으로 노출된다.
      { kind: "note_benchmark_link", status: "pending", payload: { paperId: p.id, slug: "aime-2024", reason: "r4", quotes: ["q4"], isNew: true } },
      { kind: "note_area_suggest", status: "pending", payload: { paperId: p.id, slug: "lm", reason: "r3", quotes: [], isNew: false } },
    ]);
    const data = await loadInboxData(db);
    expect(data.noteTaskLinks).toHaveLength(1);
    expect(data.noteConceptLinks).toHaveLength(1);
    expect(data.noteConceptLinks[0].isNew).toBe(true);
    expect(data.noteTaskLinks[0].paperTitle).toBe("T");
    expect(data.noteBenchmarkLinks).toHaveLength(1);
    expect(data.noteBenchmarkLinks[0].slug).toBe("aime-2024");
    expect(data.noteBenchmarkLinks[0].paperTitle).toBe("T");
    expect(JSON.stringify(data)).not.toContain("note_area_suggest");
  });
});

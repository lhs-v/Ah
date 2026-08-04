import { describe, it, expect } from "vitest";
import { entitySections, entityRevisions } from "@/db/schema";
import { createTestDb } from "../helpers/db";

describe("entity_sections / entity_revisions", () => {
  it("같은 엔티티의 두 절이 공존한다(PK는 kind+id+sectionKey)", async () => {
    const db = await createTestDb();
    const id = crypto.randomUUID();
    await db.insert(entitySections).values([
      { entityKind: "method", entityId: id, sectionKey: "definition", text: "정의", actor: "llm" },
      { entityKind: "method", entityId: id, sectionKey: "usage", text: "쓰임", actor: "llm" },
    ]);
    const rows = await db.select().from(entitySections);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.sectionKey).sort()).toEqual(["definition", "usage"]);
  });

  it("lockedAt은 기본 null(잠기지 않음)", async () => {
    const db = await createTestDb();
    await db.insert(entitySections).values({
      entityKind: "task", entityId: crypto.randomUUID(), sectionKey: "definition", text: "t", actor: "llm",
    });
    const [row] = await db.select().from(entitySections);
    expect(row.lockedAt).toBeNull();
  });

  it("reviewedPaperIds는 기본 빈 배열", async () => {
    const db = await createTestDb();
    await db.insert(entityRevisions).values({
      entityKind: "method", entityId: crypto.randomUUID(), sectionKey: "definition",
      action: "no_change", actor: "llm",
    });
    const [row] = await db.select().from(entityRevisions);
    expect(row.reviewedPaperIds).toEqual([]);
  });
});

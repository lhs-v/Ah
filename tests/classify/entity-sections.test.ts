import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { entitySections, entityRevisions, papers } from "@/db/schema";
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

  // 08-05 리뷰 Important 4 — 첫 테스트는 다른 sectionKey 두 행만 넣어 "PK가 좁아지면"만 잡고
  // "PK가 아예 없어지면"은 못 잡는다. 같은 키로 재삽입을 시도해 PK 제약이 실제로 DB에 있는지 확인한다.
  it("같은 (entityKind, entityId, sectionKey) 재삽입은 거부된다(PK 제약)", async () => {
    const db = await createTestDb();
    const id = crypto.randomUUID();
    await db.insert(entitySections).values({
      entityKind: "method", entityId: id, sectionKey: "definition", text: "정의", actor: "llm",
    });
    await expect(
      db.insert(entitySections).values({
        entityKind: "method", entityId: id, sectionKey: "definition", text: "다른 텍스트", actor: "llm",
      }),
    ).rejects.toThrow();
  });

  // 08-05 리뷰 Important 4 — sourcePaperId의 onDelete:'set null'이 실제로 그렇게 동작하는지.
  // 이 리포 관례(tests/db/schema.test.ts:66-72, tests/db/references-schema.test.ts:19-20)를 따라
  // cascade를 실제로 실행해 본다 — 누가 나중에 'set null'을 'cascade'로 바꾸면 이 테스트가 잡는다.
  it("논문 삭제 시 entity_revisions 행은 남고 sourcePaperId만 null이 된다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ title: "T" }).returning();
    await db.insert(entityRevisions).values({
      entityKind: "method", entityId: crypto.randomUUID(), sectionKey: "definition",
      action: "create", actor: "llm", sourcePaperId: paper.id,
    });
    await db.delete(papers).where(eq(papers.id, paper.id));
    const rows = await db.select().from(entityRevisions);
    expect(rows).toHaveLength(1);
    expect(rows[0].sourcePaperId).toBeNull();
  });

  // 08-05 리뷰 Important 2 — passDVersion이 actor='llm' 이력에서 라운드트립되는지(no_change 포함).
  it("entity_revisions.passDVersion은 no_change 이력에서도 라운드트립된다", async () => {
    const db = await createTestDb();
    await db.insert(entityRevisions).values({
      entityKind: "task", entityId: crypto.randomUUID(), sectionKey: "usage",
      action: "no_change", actor: "llm", passDVersion: "pass-d-v1",
    });
    const [row] = await db.select().from(entityRevisions);
    expect(row.passDVersion).toBe("pass-d-v1");
  });
});

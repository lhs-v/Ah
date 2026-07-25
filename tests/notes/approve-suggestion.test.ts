import { describe, it, expect, beforeEach } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, tasks, paperTasks, classifyInbox, methods, paperMethods } from "@/db/schema";
import { approveNoteTaskLink, approveNoteConceptLink, rejectSuggestion } from "@/notes/approve-suggestion";

let db: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => { db = await createTestDb(); });

async function seedInbox(
  db: Awaited<ReturnType<typeof createTestDb>>,
  paperId: string,
  slug: string,
  isNew: boolean,
) {
  const [row] = await db
    .insert(classifyInbox)
    .values({
      kind: "note_task_link",
      status: "pending",
      payload: { paperId, slug, reason: "r", quotes: ["q"], isNew },
    })
    .returning();
  return row.id;
}

describe("approveNoteTaskLink", () => {
  it("기존 task slug: paperTasks에 source=manual·isPrimary=true(선행 primary 없음)로 삽입, 인박스 approved", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [t] = await db.insert(tasks).values({ name: "Language Modelling", slug: "language-modelling" }).returning();
    const inboxId = await seedInbox(db, p.id, "language-modelling", false);

    const result = await approveNoteTaskLink(db, inboxId);
    expect(result).toEqual({ ok: true });

    const links = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, p.id), eq(paperTasks.taskId, t.id)));
    expect(links).toHaveLength(1);
    expect(links[0].source).toBe("manual");
    expect(links[0].isPrimary).toBe(true);

    const [inboxRow] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
    expect(inboxRow.status).toBe("approved");
  });

  it("isNew task slug: tasks에 origin=approved·cwcId=null로 새로 생성 후 연결", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const inboxId = await seedInbox(db, p.id, "new-task-slug", true);

    const result = await approveNoteTaskLink(db, inboxId);
    expect(result).toEqual({ ok: true });

    const [newTask] = await db.select().from(tasks).where(eq(tasks.slug, "new-task-slug"));
    expect(newTask).toBeDefined();
    expect(newTask.origin).toBe("approved");
    expect(newTask.cwcId).toBeNull();
    // C-2③: name은 slug 그대로가 아니라 labelFromSlug 표시명(칩·정렬 품질).
    expect(newTask.name).toBe("New Task Slug");

    const links = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, p.id), eq(paperTasks.taskId, newTask.id)));
    expect(links).toHaveLength(1);
    expect(links[0].source).toBe("manual");
    expect(links[0].isPrimary).toBe(true);
  });

  it("isNew=false인데 slug가 존재하지 않으면 태스크를 생성하거나 연결하지 않고 실패를 반환한다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const inboxId = await seedInbox(db, p.id, "ghost-slug", false);

    const result = await approveNoteTaskLink(db, inboxId);
    expect(result.ok).toBe(false);

    const ghostTask = await db.select().from(tasks).where(eq(tasks.slug, "ghost-slug"));
    expect(ghostTask).toHaveLength(0);

    const links = await db.select().from(paperTasks).where(eq(paperTasks.paperId, p.id));
    expect(links).toHaveLength(0);

    const [inboxRow] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
    expect(inboxRow.status).toBe("pending");
  });

  it("존재하지 않는 인박스 id → {ok:false}", async () => {
    const result = await approveNoteTaskLink(db, "00000000-0000-0000-0000-000000000000");
    expect(result.ok).toBe(false);
  });

  it("이미 처리된(approved) 인박스 행 → {ok:false}", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [row] = await db
      .insert(classifyInbox)
      .values({
        kind: "note_task_link",
        status: "approved",
        payload: { paperId: p.id, slug: "language-modelling", reason: "r", quotes: ["q"], isNew: false },
      })
      .returning();

    const result = await approveNoteTaskLink(db, row.id);
    expect(result.ok).toBe(false);
  });

  it("kind 불일치(note_concept_link 행에 approveNoteTaskLink 호출) → {ok:false}, 부작용 없음(여전히 pending)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const inboxId = await seedConcept(db, p.id, "attention", false);

    const result = await approveNoteTaskLink(db, inboxId);
    expect(result.ok).toBe(false);

    const [inboxRow] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
    expect(inboxRow.status).toBe("pending");
  });

  it("이미 primary paperTask가 있는 논문에 기존 task slug 승인 → 새 행 isPrimary=false", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [existingTask] = await db.insert(tasks).values({ name: "Vision", slug: "vision" }).returning();
    await db.insert(paperTasks).values({ paperId: p.id, taskId: existingTask.id, isPrimary: true, source: "cwc" });

    const [t] = await db.insert(tasks).values({ name: "Language Modelling", slug: "language-modelling" }).returning();
    const inboxId = await seedInbox(db, p.id, "language-modelling", false);

    const result = await approveNoteTaskLink(db, inboxId);
    expect(result).toEqual({ ok: true });

    const links = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, p.id), eq(paperTasks.taskId, t.id)));
    expect(links).toHaveLength(1);
    expect(links[0].isPrimary).toBe(false);
  });

  it("기존 cwc paper_task를 note_task_link 승인 시 source=manual로 승격(G — provenance)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [t] = await db.insert(tasks).values({ cwcId: "c1", name: "LM", slug: "language-modeling" }).returning();
    await db.insert(paperTasks).values({ paperId: p.id, taskId: t.id, isPrimary: true, source: "cwc" });
    const inboxId = await seedInbox(db, p.id, "language-modeling", false);

    const result = await approveNoteTaskLink(db, inboxId);
    expect(result.ok).toBe(true);

    const [link] = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, p.id), eq(paperTasks.taskId, t.id)));
    expect(link.source).toBe("manual"); // 승격
    expect(link.isPrimary).toBe(true);  // primary 보존
  });
});

async function seedConcept(
  db: Awaited<ReturnType<typeof createTestDb>>,
  paperId: string,
  slug: string,
  isNew: boolean,
) {
  const [row] = await db
    .insert(classifyInbox)
    .values({
      kind: "note_concept_link",
      status: "pending",
      payload: { paperId, slug, reason: "r", quotes: ["q"], isNew },
    })
    .returning();
  return row.id;
}

describe("approveNoteConceptLink", () => {
  it("기존 method slug: paperMethods에 source=note로 삽입, 인박스 approved", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [m] = await db.insert(methods).values({ name: "Attention", slug: "attention" }).returning();
    const inboxId = await seedConcept(db, p.id, "attention", false);

    const result = await approveNoteConceptLink(db, inboxId);
    expect(result).toEqual({ ok: true });

    const links = await db.select().from(paperMethods).where(and(eq(paperMethods.paperId, p.id), eq(paperMethods.methodId, m.id)));
    expect(links).toHaveLength(1);
    expect(links[0].source).toBe("note");

    const [inboxRow] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
    expect(inboxRow.status).toBe("approved");
  });

  it("isNew concept: methods에 origin=promoted·status=active·cwcId=null로 새로 생성 후 연결", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const inboxId = await seedConcept(db, p.id, "new-concept-slug", true);

    const result = await approveNoteConceptLink(db, inboxId);
    expect(result).toEqual({ ok: true });

    const [newMethod] = await db.select().from(methods).where(eq(methods.slug, "new-concept-slug"));
    expect(newMethod).toBeDefined();
    expect(newMethod.origin).toBe("promoted");
    expect(newMethod.status).toBe("active");
    expect(newMethod.cwcId).toBeNull();
    // C-2③: name은 slug 그대로가 아니라 labelFromSlug 표시명(칩·정렬 품질).
    expect(newMethod.name).toBe("New Concept Slug");

    const links = await db.select().from(paperMethods).where(and(eq(paperMethods.paperId, p.id), eq(paperMethods.methodId, newMethod.id)));
    expect(links).toHaveLength(1);
    expect(links[0].source).toBe("note");
  });

  it("승인 시 dedup — false-new 개념은 기존 active에 링크(새 methods 생성 없음, B)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [exist] = await db.insert(methods).values({
      cwcId: "m1", name: "Multi-latent Attention (MLA)", slug: "multi-latent-attention-mla",
    }).returning();
    const inboxId = await seedConcept(db, p.id, "multi-latent-attention", true);

    const before = (await db.select().from(methods)).length;
    const res = await approveNoteConceptLink(db, inboxId);
    expect(res.ok).toBe(true);
    expect((await db.select().from(methods)).length).toBe(before); // 새 개념 없음
    const links = await db.select().from(paperMethods).where(eq(paperMethods.methodId, exist.id));
    expect(links).toHaveLength(1); // 기존에 링크
  });

  it("merged 개념 slug(isNew=false)는 승인 실패(dead pointer 방지, D)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(methods).values({ name: "dead", slug: "dead-concept", origin: "promoted", status: "merged" });
    const inboxId = await seedConcept(db, p.id, "dead-concept", false);

    const res = await approveNoteConceptLink(db, inboxId);
    expect(res.ok).toBe(false);
    expect(await db.select().from(paperMethods)).toHaveLength(0);
  });
});

describe("rejectSuggestion", () => {
  it("사유가 있으면 payload.rejectReason에 저장하고 status를 rejected로 바꾼다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const inboxId = await seedInbox(db, p.id, "language-modelling", false);

    const result = await rejectSuggestion(db, inboxId, "안 맞음");
    expect(result).toEqual({ ok: true });

    const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
    expect(row.status).toBe("rejected");
    expect((row.payload as { rejectReason?: string }).rejectReason).toBe("안 맞음");
  });

  it("사유가 빈 문자열/미제공이면 rejectReason 키를 추가하지 않고 payload 원형을 유지한다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const inboxId = await seedInbox(db, p.id, "language-modelling", false);
    const [before] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));

    const result = await rejectSuggestion(db, inboxId);
    expect(result).toEqual({ ok: true });

    const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
    expect(row.status).toBe("rejected");
    expect(row.payload).toEqual(before.payload);
    expect(Object.prototype.hasOwnProperty.call(row.payload as object, "rejectReason")).toBe(false);
  });

  it("존재하지 않는 인박스 id → {ok:false, status:404}", async () => {
    const result = await rejectSuggestion(db, "00000000-0000-0000-0000-000000000000", "r");
    expect(result).toEqual({ ok: false, status: 404, error: expect.any(String) });
  });

  it("이미 처리된(approved) 행 → {ok:false, status:409}", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [row] = await db
      .insert(classifyInbox)
      .values({
        kind: "note_task_link",
        status: "approved",
        payload: { paperId: p.id, slug: "language-modelling", reason: "r", quotes: ["q"], isNew: false },
      })
      .returning();

    const result = await rejectSuggestion(db, row.id, "r");
    expect(result).toEqual({ ok: false, status: 409, error: expect.any(String) });
  });
});

import { describe, it, expect, beforeEach } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, tasks, paperTasks, classifyInbox, methods, paperMethods, benchmarks, paperBenchmarks } from "@/db/schema";
import { approveNoteTaskLink, approveNoteConceptLink, approveNoteBenchmarkLink, rejectSuggestion } from "@/notes/approve-suggestion";

let db: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => { db = await createTestDb(); });

async function seedInbox(
  db: Awaited<ReturnType<typeof createTestDb>>,
  paperId: string,
  slug: string,
  isNew: boolean,
  quotes: string[] = ["q"],
) {
  const [row] = await db
    .insert(classifyInbox)
    .values({
      kind: "note_task_link",
      status: "pending",
      payload: { paperId, slug, reason: "r", quotes, isNew },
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

  // E-1 Task 2: task도 concept과 동일하게 override 확장(정경 명칭 교정).
  it("승인 시 slug override로 다른 기존 태스크에 연결한다(신규 생성 없음)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [exist] = await db.insert(tasks).values({ name: "Natural Language Inference", slug: "natural-language-inference" }).returning();
    const inboxId = await seedInbox(db, p.id, "nli-task", true);

    const before = (await db.select().from(tasks)).length;
    const res = await approveNoteTaskLink(db, inboxId, { slug: "natural-language-inference" });
    expect(res.ok).toBe(true);
    expect((await db.select().from(tasks)).length).toBe(before); // nli-task는 생성되지 않음
    const links = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, p.id), eq(paperTasks.taskId, exist.id)));
    expect(links).toHaveLength(1);

    const [inboxRow] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
    expect((inboxRow.payload as { approvedAs?: { slug: string; name: string } }).approvedAs).toEqual({
      slug: "natural-language-inference", name: "Natural Language Inference",
    });
  });

  it("승인 시 name override로 표시명을 지정한다(신규 생성, 태스크도 concept과 동일)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const inboxId = await seedInbox(db, p.id, "new-task-x", true);

    const res = await approveNoteTaskLink(db, inboxId, { name: "New Task X (Custom)" });
    expect(res.ok).toBe(true);

    const [newTask] = await db.select().from(tasks).where(eq(tasks.slug, "new-task-x"));
    expect(newTask.name).toBe("New Task X (Custom)");
  });

  // ── 링크 quotes(링크 quotes Task 1) — 승인 시 카드 payload의 근거 인용 동승 ──────────────
  it("승인 시 payload quotes가 신규 링크에 실린다(task)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [t] = await db.insert(tasks).values({ name: "LM", slug: "language-modelling" }).returning();
    const inboxId = await seedInbox(db, p.id, "language-modelling", false, ["승인 근거 문장"]);

    const res = await approveNoteTaskLink(db, inboxId);
    expect(res.ok).toBe(true);
    const [link] = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, p.id), eq(paperTasks.taskId, t.id)));
    expect(link.quotes).toEqual(["승인 근거 문장"]);
  });

  it("기존 note_auto 링크(quotes null)에 승인이 겹치면 payload quotes로 채운다(coalesce·source 승격 병행)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [t] = await db.insert(tasks).values({ name: "LM", slug: "language-modelling" }).returning();
    await db.insert(paperTasks).values({ paperId: p.id, taskId: t.id, isPrimary: false, source: "note_auto" });
    const inboxId = await seedInbox(db, p.id, "language-modelling", false, ["카드 인용"]);

    const res = await approveNoteTaskLink(db, inboxId);
    expect(res.ok).toBe(true);
    const [link] = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, p.id), eq(paperTasks.taskId, t.id)));
    expect(link.quotes).toEqual(["카드 인용"]);
    expect(link.source).toBe("manual"); // 기존 승격 동작 유지
  });

  it("기존 링크에 이미 quotes가 있으면 승인이 덮지 않는다(coalesce 기존 우선)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [t] = await db.insert(tasks).values({ name: "LM", slug: "language-modelling" }).returning();
    await db.insert(paperTasks).values({ paperId: p.id, taskId: t.id, isPrimary: false, source: "note_auto", quotes: ["원본"] });
    const inboxId = await seedInbox(db, p.id, "language-modelling", false, ["다른 인용"]);

    const res = await approveNoteTaskLink(db, inboxId);
    expect(res.ok).toBe(true);
    const [link] = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, p.id), eq(paperTasks.taskId, t.id)));
    expect(link.quotes).toEqual(["원본"]);
  });

  it("payload quotes가 빈 배열이면 []가 아니라 null로 착지한다(reason만 있는 카드)", async () => {
    // task 한쪽으로 충분: task·concept 승인 둘 다 같은 quotesOf 헬퍼(단일 원천)를 지나므로
    // 정규화는 호출부 하나로 고정된다. []를 저장하면 coalesce가 non-null로 보고 이후 재충전을 막는다.
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [t] = await db.insert(tasks).values({ name: "LM", slug: "language-modelling" }).returning();
    const inboxId = await seedInbox(db, p.id, "language-modelling", false, []);

    const res = await approveNoteTaskLink(db, inboxId);
    expect(res.ok).toBe(true);
    const [link] = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, p.id), eq(paperTasks.taskId, t.id)));
    expect(link.quotes).toBeNull();
  });

  it("quotes 필드가 없는 구형 payload는 null로 착지한다(task)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [t] = await db.insert(tasks).values({ name: "LM", slug: "language-modelling" }).returning();
    const [row] = await db.insert(classifyInbox).values({
      kind: "note_task_link", status: "pending",
      payload: { paperId: p.id, slug: "language-modelling", reason: "r", isNew: false }, // quotes 키 자체가 없음
    }).returning();

    const res = await approveNoteTaskLink(db, row.id);
    expect(res.ok).toBe(true);
    const [link] = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, p.id), eq(paperTasks.taskId, t.id)));
    expect(link.quotes).toBeNull();
  });
});

async function seedConcept(
  db: Awaited<ReturnType<typeof createTestDb>>,
  paperId: string,
  slug: string,
  isNew: boolean,
  quotes: string[] = ["q"],
) {
  const [row] = await db
    .insert(classifyInbox)
    .values({
      kind: "note_concept_link",
      status: "pending",
      payload: { paperId, slug, reason: "r", quotes, isNew },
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

  // E-1 Task 2: 승인 시점 override — dedup(보수적 결정론)이 일부러 놓치는 "의미 유사"를 사람이 교정.
  it("승인 시 slug override로 다른 기존 개념에 연결한다(정경 명칭 교정)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [exist] = await db.insert(methods).values({ name: "Dilated Convolution", slug: "dilated-convolution" }).returning();
    const inboxId = await seedConcept(db, p.id, "atrous-algorithm", true);

    const before = (await db.select().from(methods)).length;
    const res = await approveNoteConceptLink(db, inboxId, { slug: "dilated-convolution" });
    expect(res.ok).toBe(true);
    expect((await db.select().from(methods)).length).toBe(before); // atrous-algorithm은 생성되지 않음
    const ghost = await db.select().from(methods).where(eq(methods.slug, "atrous-algorithm"));
    expect(ghost).toHaveLength(0);
    const links = await db.select().from(paperMethods).where(and(eq(paperMethods.paperId, p.id), eq(paperMethods.methodId, exist.id)));
    expect(links).toHaveLength(1);

    const [inboxRow] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
    expect((inboxRow.payload as { approvedAs?: { slug: string; name: string } }).approvedAs).toEqual({
      slug: "dilated-convolution", name: "Dilated Convolution",
    });
  });

  it("승인 시 name override로 표시명을 지정한다(신규 생성)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const inboxId = await seedConcept(db, p.id, "atrous-algorithm", true);

    const res = await approveNoteConceptLink(db, inboxId, { name: "Atrous (Dilated) Convolution" });
    expect(res.ok).toBe(true);

    const [newMethod] = await db.select().from(methods).where(eq(methods.slug, "atrous-algorithm"));
    expect(newMethod).toBeDefined();
    expect(newMethod.name).toBe("Atrous (Dilated) Convolution"); // labelFromSlug 기본값 대체

    const [inboxRow] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
    expect((inboxRow.payload as { approvedAs?: { slug: string; name: string } }).approvedAs).toEqual({
      slug: "atrous-algorithm", name: "Atrous (Dilated) Convolution",
    });
  });

  it("override 없으면 기존 동작 그대로(회귀 방지) — 기존 slug 그대로 링크·approvedAs는 최종 slug/name", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [m] = await db.insert(methods).values({ name: "Attention", slug: "attention" }).returning();
    const inboxId = await seedConcept(db, p.id, "attention", false);

    const result = await approveNoteConceptLink(db, inboxId);
    expect(result).toEqual({ ok: true });

    const links = await db.select().from(paperMethods).where(and(eq(paperMethods.paperId, p.id), eq(paperMethods.methodId, m.id)));
    expect(links).toHaveLength(1);

    const [inboxRow] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
    expect((inboxRow.payload as { approvedAs?: { slug: string; name: string } }).approvedAs).toEqual({
      slug: "attention", name: "Attention",
    });
  });

  it("override.slug가 미존재 + 원 제안 isNew=false면 오류(실존 검증 유지 — override가 우회로 아님)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const inboxId = await seedConcept(db, p.id, "attention", false);

    const res = await approveNoteConceptLink(db, inboxId, { slug: "ghost-concept" });
    expect(res.ok).toBe(false);
    expect(await db.select().from(methods).where(eq(methods.slug, "ghost-concept"))).toHaveLength(0);
    expect(await db.select().from(paperMethods)).toHaveLength(0);
  });

  it("override.slug가 merged 개념이면(status!=active) 연결·생성 둘 다 실패(merged 가드는 override에도 적용)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(methods).values({ name: "dead", slug: "dead-concept", origin: "promoted", status: "merged" });
    const inboxId = await seedConcept(db, p.id, "atrous-algorithm", true);

    const res = await approveNoteConceptLink(db, inboxId, { slug: "dead-concept" });
    // isNew=true 원 제안이므로 신규 생성 경로로 가지만, slug unique 제약(merged 행이 이미 점유)에 막혀 실패해야 함.
    expect(res.ok).toBe(false);
    const rows = await db.select().from(methods).where(eq(methods.slug, "dead-concept"));
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("merged"); // 여전히 merged, active로 바뀌지 않음
    expect(await db.select().from(paperMethods)).toHaveLength(0);
  });

  // ── 링크 quotes(링크 quotes Task 1) — 승인 시 카드 payload의 근거 인용 동승 ──────────────
  it("승인 시 payload quotes가 신규 링크에 실린다(concept — isNew 신규 생성 갈래 포함)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const inboxId = await seedConcept(db, p.id, "brand-new-concept", true, ["개념 근거 문장"]);

    const res = await approveNoteConceptLink(db, inboxId);
    expect(res.ok).toBe(true);
    const [newMethod] = await db.select().from(methods).where(eq(methods.slug, "brand-new-concept"));
    const [link] = await db.select().from(paperMethods).where(and(eq(paperMethods.paperId, p.id), eq(paperMethods.methodId, newMethod.id)));
    expect(link.quotes).toEqual(["개념 근거 문장"]);
  });

  it("기존 note_auto 링크(quotes null)에 개념 승인이 겹치면 payload quotes로 채우고, 이미 있으면 덮지 않는다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [m1] = await db.insert(methods).values({ name: "Attention", slug: "attention" }).returning();
    const [m2] = await db.insert(methods).values({ name: "MoE", slug: "moe" }).returning();
    await db.insert(paperMethods).values({ paperId: p.id, methodId: m1.id, source: "note_auto" }); // quotes null
    await db.insert(paperMethods).values({ paperId: p.id, methodId: m2.id, source: "note_auto", quotes: ["원본 m"] });

    const idFill = await seedConcept(db, p.id, "attention", false, ["카드 인용"]);
    const idKeep = await seedConcept(db, p.id, "moe", false, ["다른 인용"]);
    expect((await approveNoteConceptLink(db, idFill)).ok).toBe(true);
    expect((await approveNoteConceptLink(db, idKeep)).ok).toBe(true);

    const [l1] = await db.select().from(paperMethods).where(and(eq(paperMethods.paperId, p.id), eq(paperMethods.methodId, m1.id)));
    expect(l1.quotes).toEqual(["카드 인용"]); // null → 채움
    expect(l1.source).toBe("note_auto"); // 개념 승인은 source를 승격하지 않는 기존 동작 유지
    const [l2] = await db.select().from(paperMethods).where(and(eq(paperMethods.paperId, p.id), eq(paperMethods.methodId, m2.id)));
    expect(l2.quotes).toEqual(["원본 m"]); // 기존 quotes 보존
  });
});

// ── 벤치마크 채널(벤치마크 엔티티 Task 4·h1-6) — approveNoteConceptLink와 완전 동형 ──────────────
async function seedBenchmarkCard(
  db: Awaited<ReturnType<typeof createTestDb>>,
  paperId: string,
  slug: string,
  isNew: boolean,
  quotes: string[] = ["q"],
) {
  const [row] = await db
    .insert(classifyInbox)
    .values({
      kind: "note_benchmark_link",
      status: "pending",
      payload: { paperId, slug, reason: "r", quotes, isNew },
    })
    .returning();
  return row.id;
}

describe("approveNoteBenchmarkLink", () => {
  it("기존 벤치마크 slug: paperBenchmarks에 source=note·quotes 동승으로 삽입, 인박스 approved + approvedAs", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [b] = await db.insert(benchmarks).values({ name: "AIME 2024", slug: "aime-2024", origin: "cwc" }).returning();
    const inboxId = await seedBenchmarkCard(db, p.id, "aime-2024", false, ["승인 근거 b"]);

    const result = await approveNoteBenchmarkLink(db, inboxId);
    expect(result).toEqual({ ok: true });

    const links = await db.select().from(paperBenchmarks).where(and(eq(paperBenchmarks.paperId, p.id), eq(paperBenchmarks.benchmarkId, b.id)));
    expect(links).toHaveLength(1);
    expect(links[0].source).toBe("note");
    expect(links[0].quotes).toEqual(["승인 근거 b"]);

    const [inboxRow] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
    expect(inboxRow.status).toBe("approved");
    expect((inboxRow.payload as { approvedAs?: { slug: string; name: string } }).approvedAs).toEqual({
      slug: "aime-2024", name: "AIME 2024",
    });
  });

  it("isNew 벤치마크: benchmarks에 origin=promoted·status=active로 생성 후 연결(name은 labelFromSlug)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const inboxId = await seedBenchmarkCard(db, p.id, "brand-new-bench", true);

    const result = await approveNoteBenchmarkLink(db, inboxId);
    expect(result).toEqual({ ok: true });

    const [newBench] = await db.select().from(benchmarks).where(eq(benchmarks.slug, "brand-new-bench"));
    expect(newBench).toBeDefined();
    expect(newBench.origin).toBe("promoted");
    expect(newBench.status).toBe("active");
    expect(newBench.name).toBe("Brand New Bench"); // C-2③ 동형: 사람이 읽는 표시명

    const links = await db.select().from(paperBenchmarks).where(and(eq(paperBenchmarks.paperId, p.id), eq(paperBenchmarks.benchmarkId, newBench.id)));
    expect(links).toHaveLength(1);
    expect(links[0].source).toBe("note");
  });

  it("승인 시 dedup — false-new 벤치마크는 기존 active에 링크(새 benchmarks 생성 없음)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [exist] = await db.insert(benchmarks).values({ name: "AIME 2024", slug: "aime-2024", origin: "cwc" }).returning();
    // 토큰집합 동일(순서 무관) — 벤치마크 해소는 exact·alias만 쓴다(prefix 접기 없음 — 리뷰 반영).
    const inboxId = await seedBenchmarkCard(db, p.id, "2024-aime", true);

    const before = (await db.select().from(benchmarks)).length;
    const res = await approveNoteBenchmarkLink(db, inboxId);
    expect(res.ok).toBe(true);
    expect((await db.select().from(benchmarks)).length).toBe(before); // 새 벤치마크 없음
    const links = await db.select().from(paperBenchmarks).where(eq(paperBenchmarks.benchmarkId, exist.id));
    expect(links).toHaveLength(1); // 기존에 링크
  });

  it("승인 시 벤치마크 패밀리 접미는 기존에 접지 않고 새로 생성한다(prefix 접기 없음 — 리뷰 실측 5쌍 반영)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [base] = await db.insert(benchmarks).values({ name: "SWE-bench", slug: "swe-bench", origin: "cwc" }).returning();
    const inboxId = await seedBenchmarkCard(db, p.id, "swe-bench-verified", true);

    const res = await approveNoteBenchmarkLink(db, inboxId);
    expect(res.ok).toBe(true);
    // Verified는 SWE-bench의 표기 변형이 아니라 별개 벤치마크 — 기존으로 접으면 잘못된 링크가 된다.
    const [created] = await db.select().from(benchmarks).where(eq(benchmarks.slug, "swe-bench-verified"));
    expect(created).toBeDefined();
    expect(created.origin).toBe("promoted");
    const links = await db.select().from(paperBenchmarks).where(and(eq(paperBenchmarks.paperId, p.id), eq(paperBenchmarks.benchmarkId, created.id)));
    expect(links).toHaveLength(1);
    expect(await db.select().from(paperBenchmarks).where(eq(paperBenchmarks.benchmarkId, base.id))).toHaveLength(0);
  });

  it("merged 벤치마크 slug(isNew=false)는 승인 실패(dead pointer 방지 — 개념 동형)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(benchmarks).values({ name: "dead", slug: "dead-bench", origin: "promoted", status: "merged" });
    const inboxId = await seedBenchmarkCard(db, p.id, "dead-bench", false);

    const res = await approveNoteBenchmarkLink(db, inboxId);
    expect(res.ok).toBe(false);
    expect(await db.select().from(paperBenchmarks)).toHaveLength(0);
  });

  it("승인 시 slug override로 다른 기존 벤치마크에 연결한다(E-1 교정 동형 — 신규 생성 없음·approvedAs 기록)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [exist] = await db.insert(benchmarks).values({ name: "GSM8K", slug: "gsm8k", origin: "cwc" }).returning();
    const inboxId = await seedBenchmarkCard(db, p.id, "grade-school-math", true);

    const before = (await db.select().from(benchmarks)).length;
    const res = await approveNoteBenchmarkLink(db, inboxId, { slug: "gsm8k" });
    expect(res.ok).toBe(true);
    expect((await db.select().from(benchmarks)).length).toBe(before); // grade-school-math는 생성되지 않음
    const links = await db.select().from(paperBenchmarks).where(and(eq(paperBenchmarks.paperId, p.id), eq(paperBenchmarks.benchmarkId, exist.id)));
    expect(links).toHaveLength(1);

    const [inboxRow] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
    expect((inboxRow.payload as { approvedAs?: { slug: string; name: string } }).approvedAs).toEqual({
      slug: "gsm8k", name: "GSM8K",
    });
  });

  it("override.slug가 merged 벤치마크면 연결·생성 둘 다 실패(merged 가드는 override에도 적용)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(benchmarks).values({ name: "dead", slug: "dead-bench", origin: "promoted", status: "merged" });
    const inboxId = await seedBenchmarkCard(db, p.id, "brand-new-bench", true);

    const res = await approveNoteBenchmarkLink(db, inboxId, { slug: "dead-bench" });
    // isNew=true라 신규 생성 경로로 가지만 slug unique 제약(merged 행이 점유)에 막혀 실패해야 한다.
    expect(res.ok).toBe(false);
    const rows = await db.select().from(benchmarks).where(eq(benchmarks.slug, "dead-bench"));
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("merged"); // active로 부활하지 않는다
    expect(await db.select().from(paperBenchmarks)).toHaveLength(0);
  });

  it("기존 note_auto 링크(quotes null)에 승인이 겹치면 coalesce로 채우고, 이미 있으면 덮지 않는다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [b1] = await db.insert(benchmarks).values({ name: "AIME 2024", slug: "aime-2024", origin: "cwc" }).returning();
    const [b2] = await db.insert(benchmarks).values({ name: "GSM8K", slug: "gsm8k", origin: "cwc" }).returning();
    await db.insert(paperBenchmarks).values({ paperId: p.id, benchmarkId: b1.id, source: "note_auto" }); // quotes null
    await db.insert(paperBenchmarks).values({ paperId: p.id, benchmarkId: b2.id, source: "note_auto", quotes: ["원본 b"] });

    const idFill = await seedBenchmarkCard(db, p.id, "aime-2024", false, ["카드 인용 b"]);
    const idKeep = await seedBenchmarkCard(db, p.id, "gsm8k", false, ["다른 인용 b"]);
    expect((await approveNoteBenchmarkLink(db, idFill)).ok).toBe(true);
    expect((await approveNoteBenchmarkLink(db, idKeep)).ok).toBe(true);

    const [l1] = await db.select().from(paperBenchmarks).where(and(eq(paperBenchmarks.paperId, p.id), eq(paperBenchmarks.benchmarkId, b1.id)));
    expect(l1.quotes).toEqual(["카드 인용 b"]); // null → 채움
    expect(l1.source).toBe("note_auto"); // 개념 동형: 승인이 source를 승격하지 않는다
    const [l2] = await db.select().from(paperBenchmarks).where(and(eq(paperBenchmarks.paperId, p.id), eq(paperBenchmarks.benchmarkId, b2.id)));
    expect(l2.quotes).toEqual(["원본 b"]); // 기존 quotes 보존
  });

  it("kind 불일치(note_benchmark_link 행에 approveNoteConceptLink 호출) → {ok:false}, 부작용 없음", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const inboxId = await seedBenchmarkCard(db, p.id, "aime-2024", false);

    const result = await approveNoteConceptLink(db, inboxId);
    expect(result.ok).toBe(false);

    const [inboxRow] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
    expect(inboxRow.status).toBe("pending");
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

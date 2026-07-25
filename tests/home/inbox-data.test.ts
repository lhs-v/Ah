/**
 * TDD tests: app/inbox/inbox-data.ts (E-4 Task 1)
 * loadInboxData — 4섹션 초기 상태 로드. nav 뱃지는 W2-2부터 ops/status-data.loadOpsQueueCounts 합산.
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { loadInboxData } from "@/app/inbox/inbox-data";
import { loadOpsQueueCounts } from "@/ops/status-data";
import { seedMyAreas } from "@/classify/my-areas";
import { papers, tasks, classifyInbox, methods, paperTasks } from "@/db/schema";

describe("loadInboxData — 4섹션 분류", () => {
  it("kind별로 섹션을 나눈다(unmapped·unclassified·evolution)", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const [task] = await db.insert(tasks).values({ cwcId: "t1", name: "benchmark task", slug: "bench", level: 0 }).returning();
    const [paper] = await db.insert(papers).values({ title: "Unclassified P" }).returning();
    // F-1 Task 2 Step 5: unmapped 표시는 논문 0편 고아를 숨긴다 — 이 태스크는 표시 대상이라 논문 1편을 붙인다.
    const [usedPaper] = await db.insert(papers).values({ title: "used by bench" }).returning();
    await db.insert(paperTasks).values({ paperId: usedPaper.id, taskId: task.id, isPrimary: true });

    await db.insert(classifyInbox).values([
      { kind: "unmapped_task", payload: { taskId: task.id, taskName: "benchmark task", taskSlug: "bench" }, status: "pending" },
      { kind: "unclassified_paper", payload: { paperId: paper.id, title: "Unclassified P", candidateTaskId: task.id, signal: "paper_methods" }, status: "pending" },
      { kind: "split_proposal", payload: { areaSlug: "lm", areaId: "x", reason: "과밀" }, status: "pending" },
      { kind: "merge_proposal", payload: { areaSlug: "audio", areaId: "y", neighborSlug: "lm", reason: "위축" }, status: "pending" },
    ]);

    const data = await loadInboxData(db);
    expect(data.unmapped).toHaveLength(1);
    expect(data.unmapped[0].taskName).toBe("benchmark task");
    expect(data.unclassified).toHaveLength(1);
    // 후보 태스크명이 해소된다
    expect(data.unclassified[0].candidateTaskName).toBe("benchmark task");
    expect(data.evolution).toHaveLength(2);
    expect(data.totalPending).toBe(4);
  });

  // F-1 Task 2 Step 5: 25건 중 20건이 코퍼스 0편 고아라는 실측 감사와 일치 — 인박스는 편수 있는 것만 보여준다.
  it("① 미매핑 태스크: 논문 0편인 고아는 목록에서 숨기고 숨김 수로 정직하게 집계한다", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const [orphanTask] = await db.insert(tasks).values({ cwcId: "orphan1", name: "orphan task", slug: "orphan", level: 0 }).returning();
    const [usedTask] = await db.insert(tasks).values({ cwcId: "used1", name: "used task", slug: "used", level: 0 }).returning();
    const [paper] = await db.insert(papers).values({ title: "P" }).returning();
    await db.insert(paperTasks).values({ paperId: paper.id, taskId: usedTask.id, isPrimary: true });

    await db.insert(classifyInbox).values([
      { kind: "unmapped_task", payload: { taskId: orphanTask.id, taskName: "orphan task", taskSlug: "orphan" }, status: "pending" },
      { kind: "unmapped_task", payload: { taskId: usedTask.id, taskName: "used task", taskSlug: "used" }, status: "pending" },
    ]);

    const data = await loadInboxData(db);
    expect(data.unmapped).toHaveLength(1);
    expect(data.unmapped[0].taskId).toBe(usedTask.id);
    expect(data.unmappedHiddenOrphans).toBe(1);
    // 숨긴 고아도 여전히 pending 행이므로 totalPending은 그대로 정직하게 2.
    expect(data.totalPending).toBe(2);
  });

  it("① 미매핑 태스크: primary가 아닌 paperTasks 링크만 있어도 고아로 치지 않는다(코퍼스에서 쓰이면 충분)", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const [task] = await db.insert(tasks).values({ cwcId: "secondary1", name: "secondary task", slug: "secondary", level: 0 }).returning();
    const [paper] = await db.insert(papers).values({ title: "P2" }).returning();
    await db.insert(paperTasks).values({ paperId: paper.id, taskId: task.id, isPrimary: false });

    await db.insert(classifyInbox).values({
      kind: "unmapped_task", payload: { taskId: task.id, taskName: "secondary task" }, status: "pending",
    });

    const data = await loadInboxData(db);
    expect(data.unmapped).toHaveLength(1);
    expect(data.unmappedHiddenOrphans).toBe(0);
  });

  it("① 미매핑 태스크: 고아가 없으면 숨김 수는 0", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const [task] = await db.insert(tasks).values({ cwcId: "used2", name: "used task 2", slug: "used-2", level: 0 }).returning();
    const [paper] = await db.insert(papers).values({ title: "P3" }).returning();
    await db.insert(paperTasks).values({ paperId: paper.id, taskId: task.id, isPrimary: true });
    await db.insert(classifyInbox).values({
      kind: "unmapped_task", payload: { taskId: task.id, taskName: "used task 2" }, status: "pending",
    });

    const data = await loadInboxData(db);
    expect(data.unmapped).toHaveLength(1);
    expect(data.unmappedHiddenOrphans).toBe(0);
  });

  it("승인용 Area는 active만·position順, 태스크 datalist는 이름 오름", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    await db.insert(tasks).values([
      { cwcId: "tb", name: "beta", slug: "beta", level: 0 },
      { cwcId: "ta", name: "alpha", slug: "alpha", level: 0 },
    ]);
    const data = await loadInboxData(db);
    // 시드 8 Area 전부 active
    expect(data.areaChoices).toHaveLength(8);
    expect(data.areaChoices[0].slug).toBe("rl-agents"); // position 0
    // datalist 이름 오름
    expect(data.taskOptions.map((t) => t.name)).toEqual(["alpha", "beta"]);
  });

  it("④ 재개 대기: needs_review 또는 (failed && pdf 없음)만", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { title: "review me", status: "needs_review" },
      { title: "failed no pdf", status: "failed" }, // pdfPath null → 포함
      { title: "failed with pdf", status: "failed", pdfPath: "/some.pdf" }, // 제외
      { title: "ready one", status: "ready" }, // 제외
    ]);
    const data = await loadInboxData(db);
    const titles = data.stalled.map((s) => s.title).sort();
    expect(titles).toEqual(["failed no pdf", "review me"]);
    const review = data.stalled.find((s) => s.title === "review me");
    expect(review!.status).toBe("needs_review");
  });

  it("처리된(approved/rejected) 행은 제외한다", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const [task] = await db.insert(tasks).values({ cwcId: "t1", name: "t", slug: "t", level: 0 }).returning();
    const [paper] = await db.insert(papers).values({ title: "uses t" }).returning();
    await db.insert(paperTasks).values({ paperId: paper.id, taskId: task.id, isPrimary: true });
    await db.insert(classifyInbox).values([
      { kind: "unmapped_task", payload: { taskId: task.id, taskName: "t" }, status: "approved" },
      { kind: "unmapped_task", payload: { taskId: task.id, taskName: "t2" }, status: "pending" },
    ]);
    const data = await loadInboxData(db);
    expect(data.unmapped).toHaveLength(1);
    expect(data.totalPending).toBe(1);
  });

  // E-1 Task 3: note_concept_link 제안 행에 유사 후보(similar) 동봉 — 승인 시점 파편화 판단 재료.
  it("noteConceptLinks 각 행에 similar(토큰 겹치는 active methods 최대 3개)가 채워진다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(methods).values({ name: "Dilated Convolution", slug: "dilated-convolution" });
    await db.insert(classifyInbox).values({
      kind: "note_concept_link", status: "pending",
      payload: { paperId: p.id, slug: "atrous-convolution", reason: "r", quotes: ["q"], isNew: true },
    });

    const data = await loadInboxData(db);
    expect(data.noteConceptLinks).toHaveLength(1);
    expect(data.noteConceptLinks[0].similar).toEqual([{ slug: "dilated-convolution", name: "Dilated Convolution" }]);
  });

  it("noteTaskLinks에는 similar를 채우지 않는다(task는 CWC 고정 어휘라 불요)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(classifyInbox).values({
      kind: "note_task_link", status: "pending",
      payload: { paperId: p.id, slug: "language-modelling", reason: "r", quotes: ["q"], isNew: false },
    });

    const data = await loadInboxData(db);
    expect(data.noteTaskLinks).toHaveLength(1);
    expect(data.noteTaskLinks[0].similar).toBeUndefined();
  });
});

describe("loadOpsQueueCounts — nav 뱃지 합산 소스(W2-2)", () => {
  it("분류 인박스 pending 총계를 센다(approved 제외·note_task_link/concept_link는 포함·note_area_suggest만 제외 — H-2a)", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const [task] = await db.insert(tasks).values({ cwcId: "t1", name: "t", slug: "t", level: 0 }).returning();
    await db.insert(classifyInbox).values([
      { kind: "unmapped_task", payload: { taskId: task.id }, status: "pending" },
      { kind: "split_proposal", payload: { areaSlug: "lm", areaId: "x" }, status: "pending" },
      { kind: "unmapped_task", payload: { taskId: task.id }, status: "approved" }, // 제외
      // H-2a: note_task_link·note_concept_link는 /inbox에서 승인·거절 가능해졌으니 뱃지에 셈.
      { kind: "note_task_link", payload: { paperId: "p1", slug: "lm" }, status: "pending" }, // 포함
      // note_area_suggest만 §5e에 따라 개별 승인 대상이 아니라 여전히 제외.
      { kind: "note_area_suggest", payload: { paperId: "p1", slug: "lm" }, status: "pending" }, // 제외
    ]);
    const counts = await loadOpsQueueCounts(db);
    expect(counts.classify).toBe(3);
    expect(counts.citations).toBe(0);
  });

  it("출처 확정 후보: venueId null + 유의미 게재처 문자열만(arXiv·빈 문자열 제외)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { title: "candidate", venue: "NeurIPS 2024" }, // 후보
      { title: "preprint", venue: "arXiv preprint" }, // 제외
      { title: "no venue", venue: null }, // 제외(미게재)
    ]);
    const counts = await loadOpsQueueCounts(db);
    expect(counts.venueCandidates).toBe(1);
  });

  it("비어 있으면 전부 0", async () => {
    const db = await createTestDb();
    const counts = await loadOpsQueueCounts(db);
    expect(counts).toEqual({ citations: 0, classify: 0, venueCandidates: 0 });
  });
});

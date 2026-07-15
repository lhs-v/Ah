/**
 * TDD: Fix 4 — 후보 제안 편향 개선 (다수결)
 * proposeForPaper: 메서드 공유 코퍼스 논문들의 primary task 다수결 우선.
 *
 * 시나리오: Adam·GAN·Neural ODE 논문들이 모두 language-modeling primary —
 * 새 논문(Adam 사용)의 후보는 "agents" 아닌 "language-modeling" 이어야 한다.
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import {
  seedMyAreas,
  proposeForPaper,
  majorityTaskForMethods,
} from "@/classify/my-areas";
import {
  papers,
  tasks,
  methods,
  paperMethods,
  paperTasks,
  classifyInbox,
  taskAreaMap,
  myAreas,
} from "@/db/schema";
import { eq } from "drizzle-orm";

describe("majorityTaskForMethods — 메서드 공유 논문의 primary task 다수결", () => {
  it("Adam을 사용하는 코퍼스 논문 3편이 language-modeling primary → language-modeling 반환", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);

    // Adam 메서드
    const [adamMethod] = await db
      .insert(methods)
      .values({ cwcId: "m-adam-1", name: "Adam", slug: "adam", origin: "cwc" })
      .returning();

    // language-modeling 태스크
    const [lmTask] = await db
      .insert(tasks)
      .values({ cwcId: "t-lm-maj-1", name: "language modeling", slug: "language-modeling", level: 0 })
      .returning();

    // agents 태스크 (편향 대상)
    const [agentsTask] = await db
      .insert(tasks)
      .values({ cwcId: "t-ag-maj-1", name: "agents", slug: "agents", level: 0 })
      .returning();

    // 코퍼스 논문 3편 — Adam 사용 + language-modeling primary
    for (let i = 0; i < 3; i++) {
      const [cp] = await db.insert(papers).values({ title: `LM Corpus ${i}` }).returning();
      await db.insert(paperMethods).values({ paperId: cp.id, methodId: adamMethod.id, source: "cwc" });
      await db.insert(paperTasks).values({ paperId: cp.id, taskId: lmTask.id, isPrimary: true, source: "cwc" });
    }

    // 코퍼스 논문 1편 — Adam 사용 + agents primary (소수)
    const [agentPaper] = await db.insert(papers).values({ title: "Agent Corpus" }).returning();
    await db.insert(paperMethods).values({ paperId: agentPaper.id, methodId: adamMethod.id, source: "cwc" });
    await db.insert(paperTasks).values({ paperId: agentPaper.id, taskId: agentsTask.id, isPrimary: true, source: "cwc" });

    // 대상 메서드 ID 목록으로 다수결 조회
    const result = await majorityTaskForMethods(db, [adamMethod.id]);

    expect(result).not.toBeNull();
    expect(result!.taskId).toBe(lmTask.id);
  });

  it("동률 → 서재 논문 수 많은 태스크 승 (lm=2, agents=2 이고 lm이 전체 서재 논문 더 많으면 lm)", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);

    const [ganMethod] = await db
      .insert(methods)
      .values({ cwcId: "m-gan-1", name: "GAN", slug: "gan", origin: "cwc" })
      .returning();

    const [lmTask] = await db
      .insert(tasks)
      .values({ cwcId: "t-lm-tie-1", name: "language modeling", slug: "lm-tie", level: 0 })
      .returning();
    const [agentsTask] = await db
      .insert(tasks)
      .values({ cwcId: "t-ag-tie-1", name: "agents", slug: "agents-tie", level: 0 })
      .returning();

    // lm 태스크에 5편 (전체 서재)
    for (let i = 0; i < 5; i++) {
      const [p] = await db.insert(papers).values({ title: `LM Paper ${i}` }).returning();
      await db.insert(paperTasks).values({ paperId: p.id, taskId: lmTask.id, isPrimary: true, source: "cwc" });
    }

    // GAN을 사용하는 코퍼스 논문: lm 2편, agents 2편 (동률)
    for (let i = 0; i < 2; i++) {
      const [p] = await db.insert(papers).values({ title: `LM GAN ${i}` }).returning();
      await db.insert(paperMethods).values({ paperId: p.id, methodId: ganMethod.id, source: "cwc" });
      await db.insert(paperTasks).values({ paperId: p.id, taskId: lmTask.id, isPrimary: true, source: "cwc" });
    }
    for (let i = 0; i < 2; i++) {
      const [p] = await db.insert(papers).values({ title: `Agent GAN ${i}` }).returning();
      await db.insert(paperMethods).values({ paperId: p.id, methodId: ganMethod.id, source: "cwc" });
      await db.insert(paperTasks).values({ paperId: p.id, taskId: agentsTask.id, isPrimary: true, source: "cwc" });
    }

    const result = await majorityTaskForMethods(db, [ganMethod.id]);

    expect(result).not.toBeNull();
    expect(result!.taskId).toBe(lmTask.id); // lm이 전체 서재 논문 더 많음
  });

  it("메서드 공유 논문이 없으면 null", async () => {
    const db = await createTestDb();
    const [m] = await db
      .insert(methods)
      .values({ cwcId: "m-novel-1", name: "Novel Method", slug: "novel", origin: "cwc" })
      .returning();
    const result = await majorityTaskForMethods(db, [m.id]);
    expect(result).toBeNull();
  });
});

describe("proposeForPaper — 다수결 후보 우선 적용", () => {
  it("Adam류 시나리오: 옵티마이저 메서드 공유 논문들이 language-modeling primary → language-modeling 후보 단언", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);

    const [adamMethod] = await db
      .insert(methods)
      .values({ cwcId: "m-adam-2", name: "Adam Optimizer", slug: "adam-opt", origin: "cwc" })
      .returning();

    const [lmTask] = await db
      .insert(tasks)
      .values({ cwcId: "t-lm-prop-1", name: "language modeling", slug: "lm-prop", level: 0, areaCwcId: "lm-area" })
      .returning();

    // areaCwcId 기반으로도 agents가 잡힐 수 있는 상황 (편향 시나리오)
    const [agentsTask] = await db
      .insert(tasks)
      .values({ cwcId: "t-ag-prop-1", name: "agents", slug: "agents-prop", level: 0, areaCwcId: "lm-area" })
      .returning();

    // 코퍼스: Adam 사용 + language-modeling primary × 3
    for (let i = 0; i < 3; i++) {
      const [cp] = await db.insert(papers).values({ title: `Corpus LM ${i}` }).returning();
      await db.insert(paperMethods).values({ paperId: cp.id, methodId: adamMethod.id, source: "cwc" });
      await db.insert(paperTasks).values({ paperId: cp.id, taskId: lmTask.id, isPrimary: true, source: "cwc" });
    }

    // 대상 논문: Adam 사용, 분류 안 됨
    const [targetPaper] = await db
      .insert(papers)
      .values({ title: "New Adam Paper (Optimizer Focus)" })
      .returning();
    await db.insert(paperMethods).values({ paperId: targetPaper.id, methodId: adamMethod.id, source: "cwc" });

    await proposeForPaper(db, targetPaper.id);

    const inbox = await db.select().from(classifyInbox).where(eq(classifyInbox.kind, "unclassified_paper"));
    const row = inbox.find((r) => (r.payload as { paperId: string }).paperId === targetPaper.id);
    expect(row).toBeDefined();

    const payload = row!.payload as { candidateTaskId: string | null };
    // 다수결: language-modeling이어야 한다 (agents 아님)
    expect(payload.candidateTaskId).toBe(lmTask.id);
  });
});

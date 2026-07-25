/**
 * TDD tests: classify/my-areas.ts
 * Plan E-3 §1.10 — 내 Area 진화 레이어
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import {
  MY_AREA_SEED,
  seedRuleArea,
  seedMyAreas,
  mapAllTasks,
  evolutionProposals,
  proposeTasksForUnclassified,
  paperMyArea,
} from "@/classify/my-areas";
import { papers, tasks, paperTasks, areas, myAreas, taskAreaMap, classifyInbox } from "@/db/schema";
import { eq, and } from "drizzle-orm";

// ── seedRuleArea 우선순위 케이스 ──────────────────────────────────────────
describe("seedRuleArea — 첫 매치 승 (순서 중요)", () => {
  it("reinforcement learning → rl-agents (lm 키워드보다 앞에 있음)", () => {
    expect(seedRuleArea("reinforcement learning policy", "reinforcement-learning")).toBe("rl-agents");
  });

  it("robot → rl-agents", () => {
    expect(seedRuleArea("robot manipulation", "robot-manipulation")).toBe("rl-agents");
  });

  it("image generation → generative (3위 generative가 5위 vision보다 먼저)", () => {
    expect(seedRuleArea("image generation with diffusion", "image-generation")).toBe("generative");
  });

  it("audio classification → audio (image 키워드 없어도 audio가 잡힘)", () => {
    expect(seedRuleArea("audio classification", "audio-classification")).toBe("audio");
  });

  it("visual question answering → multimodal (vision보다 multimodal 규칙이 앞)", () => {
    expect(seedRuleArea("visual question answering vqa", "vqa")).toBe("multimodal");
  });

  it("captioning → multimodal", () => {
    expect(seedRuleArea("image captioning grounding", "image-captioning")).toBe("multimodal");
  });

  it("language translation → lm", () => {
    expect(seedRuleArea("language translation", "language-translation")).toBe("lm");
  });

  it("attention mechanism optimization → foundations (attention→lm보다 foundations가 늦지만 architecture/attention→foundations)", () => {
    expect(seedRuleArea("attention architecture optimization", "attention")).toBe("foundations");
  });

  it("미매치 → misc", () => {
    expect(seedRuleArea("benchmark evaluation leaderboard", "benchmark")).toBe("misc");
  });

  it("비어있는 이름·슬러그 → misc", () => {
    expect(seedRuleArea("", "")).toBe("misc");
  });
});

// ── MY_AREA_SEED 상수 검증 ────────────────────────────────────────────────
describe("MY_AREA_SEED 상수", () => {
  it("8종 slug가 존재한다", () => {
    const slugs = MY_AREA_SEED.map((a) => a.slug);
    expect(slugs).toContain("lm");
    expect(slugs).toContain("vision");
    expect(slugs).toContain("generative");
    expect(slugs).toContain("rl-agents");
    expect(slugs).toContain("multimodal");
    expect(slugs).toContain("audio");
    expect(slugs).toContain("foundations");
    expect(slugs).toContain("misc");
  });

  it("각 항목에 hue 색이 있다", () => {
    for (const area of MY_AREA_SEED) {
      expect(area.hue).toMatch(/^#[0-9a-fA-F]{6}$/);
    }
  });
});

// ── seedMyAreas 멱등 ─────────────────────────────────────────────────────
describe("seedMyAreas — 멱등 upsert", () => {
  it("두 번 호출해도 myAreas 행이 8개이다", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    await seedMyAreas(db);
    const rows = await db.select().from(myAreas);
    expect(rows).toHaveLength(8);
  });

  it("slug, name, hue, position이 채워진다", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const rows = await db.select().from(myAreas);
    for (const row of rows) {
      expect(row.slug).toBeTruthy();
      expect(row.name).toBeTruthy();
      expect(row.hue).toMatch(/^#[0-9a-fA-F]{6}$/);
      expect(row.position).toBeTypeOf("number");
      expect(row.status).toBe("active");
    }
  });
});

// ── mapAllTasks — 인박스 생성 + 중복 방지 ────────────────────────────────
describe("mapAllTasks — misc는 인박스, 중복 방지", () => {
  it("rl-agents에 해당하는 태스크는 taskAreaMap에 매핑된다", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    // tasks 테이블에 테스트용 태스크 삽입
    const [rlTask] = await db.insert(tasks).values({
      cwcId: "t-rl-1", name: "reinforcement learning policy", slug: "reinforcement-learning",
      level: 0,
    }).returning();
    await mapAllTasks(db);
    const maps = await db.select().from(taskAreaMap).where(eq(taskAreaMap.taskId, rlTask.id));
    expect(maps).toHaveLength(1);
    // myArea slug가 rl-agents여야 함
    const area = await db.select().from(myAreas).where(eq(myAreas.id, maps[0].myAreaId));
    expect(area[0].slug).toBe("rl-agents");
  });

  it("misc 매치 태스크는 taskAreaMap 대신 classifyInbox unmapped_task 행 생성", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const [miscTask] = await db.insert(tasks).values({
      cwcId: "t-misc-1", name: "benchmark evaluation leaderboard", slug: "benchmark-eval",
      level: 0,
    }).returning();
    await mapAllTasks(db);
    // taskAreaMap에 없어야 함
    const maps = await db.select().from(taskAreaMap).where(eq(taskAreaMap.taskId, miscTask.id));
    expect(maps).toHaveLength(0);
    // classifyInbox에 unmapped_task 행이 있어야 함
    const inbox = await db.select().from(classifyInbox);
    const found = inbox.find(
      (r) => r.kind === "unmapped_task" && (r.payload as { taskId: string }).taskId === miscTask.id
    );
    expect(found).toBeDefined();
    expect(found!.status).toBe("pending");
  });

  it("같은 태스크를 두 번 mapAllTasks 해도 중복 인박스 행이 생기지 않는다", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    await db.insert(tasks).values({
      cwcId: "t-misc-2", name: "misc unrelated task", slug: "misc-unrelated",
      level: 0,
    });
    await mapAllTasks(db);
    await mapAllTasks(db);
    const inbox = await db.select().from(classifyInbox).where(eq(classifyInbox.kind, "unmapped_task"));
    expect(inbox).toHaveLength(1);
  });

  it("같은 태스크를 두 번 mapAllTasks 해도 taskAreaMap 중복이 생기지 않는다", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    await db.insert(tasks).values({
      cwcId: "t-lm-1", name: "language model text generation", slug: "language-model",
      level: 0,
    });
    await mapAllTasks(db);
    await mapAllTasks(db);
    const maps = await db.select().from(taskAreaMap);
    expect(maps).toHaveLength(1);
  });
});

// ── mapAllTasks — CWC 사실 우선(F-1 Task 2, area-bridge.ts) ────────────────
describe("mapAllTasks — CWC 사실(areaCwcId) 우선, regex는 콜드스타트 폴백", () => {
  it("areaCwcId가 결정론 매핑되면 이름 regex와 무관하게 cwc_area로 매핑된다", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    // 이름은 regex 규칙 어디에도 안 걸리는 misc성 이름 — areaCwcId=1(Vision)이 우선해야 함.
    const [task] = await db.insert(tasks).values({
      cwcId: "t-cwc-1", name: "benchmark leaderboard thing", slug: "benchmark-thing",
      areaCwcId: "1", level: 0,
    }).returning();
    await mapAllTasks(db);

    const [map] = await db.select().from(taskAreaMap).where(eq(taskAreaMap.taskId, task.id));
    expect(map).toBeDefined();
    expect(map.source).toBe("cwc_area");
    const [area] = await db.select().from(myAreas).where(eq(myAreas.id, map.myAreaId));
    expect(area.slug).toBe("vision");
    // 인박스에는 올라가지 않는다(결정론으로 해소됐으므로).
    const inbox = await db.select().from(classifyInbox).where(eq(classifyInbox.kind, "unmapped_task"));
    expect(inbox.find((r) => (r.payload as { taskId: string }).taskId === task.id)).toBeUndefined();
  });

  it("areaCwcId가 없는 태스크는 기존처럼 이름 regex(seed)로 매핑된다", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const [task] = await db.insert(tasks).values({
      cwcId: "t-seed-1", name: "reinforcement learning policy", slug: "rl-policy",
      areaCwcId: null, level: 0,
    }).returning();
    await mapAllTasks(db);

    const [map] = await db.select().from(taskAreaMap).where(eq(taskAreaMap.taskId, task.id));
    expect(map.source).toBe("seed");
    const [area] = await db.select().from(myAreas).where(eq(myAreas.id, map.myAreaId));
    expect(area.slug).toBe("rl-agents");
  });

  it("areaCwcId가 모호(General=3)면 결정론을 걸지 않고 regex 폴백을 탄다", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const [task] = await db.insert(tasks).values({
      cwcId: "t-general-1", name: "image classification", slug: "image-classification",
      areaCwcId: "3", level: 0,
    }).returning();
    await mapAllTasks(db);

    const [map] = await db.select().from(taskAreaMap).where(eq(taskAreaMap.taskId, task.id));
    expect(map.source).toBe("seed"); // cwc_area 아님 — regex 폴백
    const [area] = await db.select().from(myAreas).where(eq(myAreas.id, map.myAreaId));
    expect(area.slug).toBe("vision"); // "image" regex 매치
  });

  it("areaCwcId가 모호(General=3)하고 regex도 미매치면 인박스로 간다", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const [task] = await db.insert(tasks).values({
      cwcId: "t-general-2", name: "benchmark leaderboard thing", slug: "benchmark-thing-2",
      areaCwcId: "3", level: 0,
    }).returning();
    await mapAllTasks(db);

    const maps = await db.select().from(taskAreaMap).where(eq(taskAreaMap.taskId, task.id));
    expect(maps).toHaveLength(0);
    const inbox = await db.select().from(classifyInbox).where(eq(classifyInbox.kind, "unmapped_task"));
    expect(inbox.find((r) => (r.payload as { taskId: string }).taskId === task.id)).toBeDefined();
  });

  it("이미 매핑된 행 중 source=manual·inbox는 재실행해도 절대 건드리지 않는다(가드레일)", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const [visionArea] = await db.select().from(myAreas).where(eq(myAreas.slug, "vision"));
    const [lmArea] = await db.select().from(myAreas).where(eq(myAreas.slug, "lm"));

    // manual로 lm에 수동 배정된 태스크 — areaCwcId는 vision(1)을 가리킴(불일치 상황을 일부러 만듦).
    const [manualTask] = await db.insert(tasks).values({
      cwcId: "t-manual-1", name: "some task", slug: "manual-task", areaCwcId: "1", level: 0,
    }).returning();
    await db.insert(taskAreaMap).values({ taskId: manualTask.id, myAreaId: lmArea.id, source: "manual" });

    // inbox로 vision에 사람이 승인한 태스크 — areaCwcId는 lm(2)을 가리킴.
    const [inboxTask] = await db.insert(tasks).values({
      cwcId: "t-inbox-1", name: "another task", slug: "inbox-task", areaCwcId: "2", level: 0,
    }).returning();
    await db.insert(taskAreaMap).values({ taskId: inboxTask.id, myAreaId: visionArea.id, source: "inbox" });

    await mapAllTasks(db);

    const [manualMap] = await db.select().from(taskAreaMap).where(eq(taskAreaMap.taskId, manualTask.id));
    expect(manualMap.myAreaId).toBe(lmArea.id);
    expect(manualMap.source).toBe("manual");

    const [inboxMap] = await db.select().from(taskAreaMap).where(eq(taskAreaMap.taskId, inboxTask.id));
    expect(inboxMap.myAreaId).toBe(visionArea.id);
    expect(inboxMap.source).toBe("inbox");
  });

  it("기존 source=seed 행은 더 강한 근거(cwc_area)가 있으면 승격된다(myAreaId·source 갱신)", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const [generativeArea] = await db.select().from(myAreas).where(eq(myAreas.slug, "generative"));
    // 실측 사례 재현: "Image generation" — regex는 "generation"에 먼저 걸려 generative로 갔지만
    // CWC는 areaCwcId=1(Vision)로 분류한다. cwc_area가 근거가 더 강하므로 승격되어야 한다.
    const [task] = await db.insert(tasks).values({
      cwcId: "t-promote-1", name: "image generation", slug: "image-generation",
      areaCwcId: "1", level: 0,
    }).returning();
    await db.insert(taskAreaMap).values({ taskId: task.id, myAreaId: generativeArea.id, source: "seed" });

    await mapAllTasks(db);

    const [map] = await db.select().from(taskAreaMap).where(eq(taskAreaMap.taskId, task.id));
    expect(map.source).toBe("cwc_area");
    const [area] = await db.select().from(myAreas).where(eq(myAreas.id, map.myAreaId));
    expect(area.slug).toBe("vision");
  });

  it("기존 source=seed 행이 cwc_area와 이미 같은 Area를 가리키면 source만 정직하게 갱신된다", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const [visionArea] = await db.select().from(myAreas).where(eq(myAreas.slug, "vision"));
    const [task] = await db.insert(tasks).values({
      cwcId: "t-agree-1", name: "image classification", slug: "image-classification-2",
      areaCwcId: "1", level: 0,
    }).returning();
    await db.insert(taskAreaMap).values({ taskId: task.id, myAreaId: visionArea.id, source: "seed" });

    await mapAllTasks(db);

    const [map] = await db.select().from(taskAreaMap).where(eq(taskAreaMap.taskId, task.id));
    expect(map.myAreaId).toBe(visionArea.id); // Area는 그대로(이미 맞았음)
    expect(map.source).toBe("cwc_area"); // provenance는 더 강한 근거로 정직하게 갱신
  });

  it("cwc_area 다리로 새로 해소된 태스크의 낡은 unmapped_task pending 인박스 행은 approved로 정리된다", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    // 과거 실행에서 misc(regex 미매치)로 인박스에 올라간 태스크 — 이제 areaCwcId=1(Vision)로 해소 가능.
    const [task] = await db.insert(tasks).values({
      cwcId: "t-stale-1", name: "benchmark leaderboard thing", slug: "benchmark-thing-3",
      areaCwcId: "1", level: 0,
    }).returning();
    const [inboxRow] = await db.insert(classifyInbox).values({
      kind: "unmapped_task",
      payload: { taskId: task.id, taskName: task.name, taskSlug: task.slug },
      status: "pending",
    }).returning();

    await mapAllTasks(db);

    const [map] = await db.select().from(taskAreaMap).where(eq(taskAreaMap.taskId, task.id));
    expect(map.source).toBe("cwc_area");
    const [refreshedInbox] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxRow.id));
    expect(refreshedInbox.status).toBe("approved");
  });

  it("여전히 미해소(misc)인 태스크의 인박스 행은 정리 대상이 아니다(pending 유지)", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const [task] = await db.insert(tasks).values({
      cwcId: "t-stillmisc-1", name: "benchmark leaderboard thing 2", slug: "benchmark-thing-4",
      areaCwcId: "8", level: 0, // Other — 모호, regex도 미매치
    }).returning();
    const [inboxRow] = await db.insert(classifyInbox).values({
      kind: "unmapped_task",
      payload: { taskId: task.id, taskName: task.name, taskSlug: task.slug },
      status: "pending",
    }).returning();

    await mapAllTasks(db);

    const maps = await db.select().from(taskAreaMap).where(eq(taskAreaMap.taskId, task.id));
    expect(maps).toHaveLength(0);
    const [refreshedInbox] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxRow.id));
    expect(refreshedInbox.status).toBe("pending");
  });
});

// ── evolutionProposals — 결정적 케이스 ───────────────────────────────────
describe("evolutionProposals — 과밀·미매핑·병합 제안", () => {
  it("area가 전체 논문의 35%+ and 12편+ 이면 split_proposal 인박스 행 생성", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);

    // lm area 조회
    const [lmArea] = await db.select().from(myAreas).where(eq(myAreas.slug, "lm"));

    // 태스크 14개를 lm에 매핑, 총 논문 30편 중 14개 = 46% (35%+ AND 12+)
    for (let i = 0; i < 14; i++) {
      const [paper] = await db.insert(papers).values({ title: `LM Paper ${i}` }).returning();
      const [task] = await db.insert(tasks).values({
        cwcId: `t-lm-ev-${i}`, name: `language model task ${i}`, slug: `lm-task-${i}`,
        level: 0,
      }).returning();
      await db.insert(taskAreaMap).values({ taskId: task.id, myAreaId: lmArea.id, source: "seed" });
      await db.insert(paperTasks).values({ paperId: paper.id, taskId: task.id, isPrimary: true });
    }
    // 나머지 16편은 vision에 배치 (총 30편)
    const [visionArea] = await db.select().from(myAreas).where(eq(myAreas.slug, "vision"));
    for (let i = 0; i < 16; i++) {
      const [paper] = await db.insert(papers).values({ title: `Vision Paper ${i}` }).returning();
      const [task] = await db.insert(tasks).values({
        cwcId: `t-vi-ev-${i}`, name: `image detection task ${i}`, slug: `vi-task-${i}`,
        level: 0,
      }).returning();
      await db.insert(taskAreaMap).values({ taskId: task.id, myAreaId: visionArea.id, source: "seed" });
      await db.insert(paperTasks).values({ paperId: paper.id, taskId: task.id, isPrimary: true });
    }

    await evolutionProposals(db);

    const inbox = await db.select().from(classifyInbox).where(eq(classifyInbox.kind, "split_proposal"));
    expect(inbox.length).toBeGreaterThan(0);
    const lmSplit = inbox.find((r) => (r.payload as { areaSlug: string }).areaSlug === "lm");
    expect(lmSplit).toBeDefined();
    expect(lmSplit!.status).toBe("pending");
  });

  it("2편 이하 Area → merge_proposal 인박스 행 생성", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);

    // audio area에 1편만 배치
    const [audioArea] = await db.select().from(myAreas).where(eq(myAreas.slug, "audio"));
    const [paper] = await db.insert(papers).values({ title: "Audio Paper 1" }).returning();
    const [task] = await db.insert(tasks).values({
      cwcId: "t-audio-ev-1", name: "speech recognition audio", slug: "audio-ev-task",
      level: 0,
    }).returning();
    await db.insert(taskAreaMap).values({ taskId: task.id, myAreaId: audioArea.id, source: "seed" });
    await db.insert(paperTasks).values({ paperId: paper.id, taskId: task.id, isPrimary: true });

    await evolutionProposals(db);

    const inbox = await db.select().from(classifyInbox).where(eq(classifyInbox.kind, "merge_proposal"));
    expect(inbox.length).toBeGreaterThan(0);
    const audioMerge = inbox.find((r) => (r.payload as { areaSlug: string }).areaSlug === "audio");
    expect(audioMerge).toBeDefined();
  });

  it("evolutionProposals 멱등 — 두 번 호출해도 동일 area에 split 제안이 중복 생성되지 않는다", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);

    const [lmArea] = await db.select().from(myAreas).where(eq(myAreas.slug, "lm"));
    for (let i = 0; i < 14; i++) {
      const [paper] = await db.insert(papers).values({ title: `LM Paper ${i}` }).returning();
      const [task] = await db.insert(tasks).values({
        cwcId: `t-lm-idem-${i}`, name: `language model task ${i}`, slug: `lm-idem-${i}`,
        level: 0,
      }).returning();
      await db.insert(taskAreaMap).values({ taskId: task.id, myAreaId: lmArea.id, source: "seed" });
      await db.insert(paperTasks).values({ paperId: paper.id, taskId: task.id, isPrimary: true });
    }

    await evolutionProposals(db);
    await evolutionProposals(db);

    const inbox = await db.select().from(classifyInbox).where(eq(classifyInbox.kind, "split_proposal"));
    const lmSplits = inbox.filter((r) => (r.payload as { areaSlug: string }).areaSlug === "lm");
    expect(lmSplits).toHaveLength(1);
  });
});

// ── proposeTasksForUnclassified ──────────────────────────────────────────
describe("proposeTasksForUnclassified — 태스크 없는 논문 → unclassified_paper 인박스", () => {
  it("paperTasks 행이 없는 논문에 대해 unclassified_paper 인박스 행을 생성한다", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);

    // 분류되지 않은 논문 (paperTasks 없음)
    const [unclassifiedPaper] = await db.insert(papers).values({
      title: "Unclassified Paper",
      fieldsOfStudy: ["Computer Science", "Artificial Intelligence"],
    }).returning();

    // 분류된 논문 (paperTasks 있음)
    const [classifiedPaper] = await db.insert(papers).values({ title: "Classified Paper" }).returning();
    const [task] = await db.insert(tasks).values({
      cwcId: "t-cls-1", name: "language model nlp", slug: "lang-nlp",
      level: 0, areaCwcId: "1",
    }).returning();
    await db.insert(paperTasks).values({ paperId: classifiedPaper.id, taskId: task.id, isPrimary: true });

    await proposeTasksForUnclassified(db);

    const inbox = await db.select().from(classifyInbox).where(eq(classifyInbox.kind, "unclassified_paper"));
    // unclassifiedPaper만 인박스에 들어가야 함
    const found = inbox.find((r) => (r.payload as { paperId: string }).paperId === unclassifiedPaper.id);
    expect(found).toBeDefined();
    expect(found!.status).toBe("pending");

    // classifiedPaper는 인박스에 없어야 함
    const notFound = inbox.find((r) => (r.payload as { paperId: string }).paperId === classifiedPaper.id);
    expect(notFound).toBeUndefined();
  });

  it("proposeTasksForUnclassified 멱등 — 같은 논문을 두 번 제안하지 않는다", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);

    const [paper] = await db.insert(papers).values({ title: "Unclassified 2" }).returning();

    await proposeTasksForUnclassified(db);
    await proposeTasksForUnclassified(db);

    const inbox = await db.select().from(classifyInbox).where(eq(classifyInbox.kind, "unclassified_paper"));
    const forPaper = inbox.filter((r) => (r.payload as { paperId: string }).paperId === paper.id);
    expect(forPaper).toHaveLength(1);
  });
});

// ── paperMyArea ───────────────────────────────────────────────────────────
describe("paperMyArea — 논문 → primary task → myArea", () => {
  it("primary task가 있는 논문의 myArea를 반환한다", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);

    const [paper] = await db.insert(papers).values({ title: "RL Paper" }).returning();
    const [task] = await db.insert(tasks).values({
      cwcId: "t-pm-1", name: "reinforcement learning agent", slug: "rl-agent-pm",
      level: 0,
    }).returning();

    // myAreas에서 rl-agents 조회
    const [rlArea] = await db.select().from(myAreas).where(eq(myAreas.slug, "rl-agents"));
    await db.insert(taskAreaMap).values({ taskId: task.id, myAreaId: rlArea.id, source: "seed" });
    await db.insert(paperTasks).values({ paperId: paper.id, taskId: task.id, isPrimary: true });

    const result = await paperMyArea(db, paper.id);
    expect(result).toBeDefined();
    expect(result!.slug).toBe("rl-agents");
  });

  it("primary task가 없는 논문은 null을 반환한다", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);

    const [paper] = await db.insert(papers).values({ title: "No Task Paper" }).returning();
    const result = await paperMyArea(db, paper.id);
    expect(result).toBeNull();
  });
});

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

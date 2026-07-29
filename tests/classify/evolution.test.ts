/**
 * TDD tests: classify/evolution.ts (E-4 §1.10)
 * executeSplit / executeMerge — 분화·병합 실행.
 *
 * 계약:
 *  - executeSplit: 새 myArea 생성(지배 태스크명·미사용 팔레트·말미 position), TOP_CAP=6 강제(misc 제외),
 *    지배 태스크군 재배치(source 불변), 제안 approved.
 *    F-1: 팔레트 소진 시 회색(MISC_HUE)으로 조용히 성공하지 않고 정직 실패({ok:false, error:"색 자리 없음"}).
 *  - executeMerge: 위축 Area taskAreaMap 전부를 이웃으로, myArea.status='merged', 멱등.
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { seedMyAreas } from "@/classify/my-areas";
import { executeSplit, executeMerge, computeSplitLine } from "@/classify/evolution";
import { papers, tasks, paperTasks, myAreas, taskAreaMap, classifyInbox } from "@/db/schema";
import { eq, inArray } from "drizzle-orm";

// ── 공용 픽스처: 한 Area에 태스크 N개(각 논문 1편) 매핑 ─────────────────────
async function seedAreaWithTasks(
  db: Awaited<ReturnType<typeof createTestDb>>,
  areaSlug: string,
  taskNames: string[],
  source: "seed" | "manual" | "inbox" = "seed",
): Promise<string[]> {
  const [area] = await db.select().from(myAreas).where(eq(myAreas.slug, areaSlug));
  const taskIds: string[] = [];
  for (let i = 0; i < taskNames.length; i++) {
    const [paper] = await db.insert(papers).values({ title: `${areaSlug} paper ${i}` }).returning();
    const [task] = await db.insert(tasks).values({
      cwcId: `t-${areaSlug}-${i}-${Math.random().toString(36).slice(2, 7)}`,
      name: taskNames[i],
      slug: `${areaSlug}-task-${i}-${Math.random().toString(36).slice(2, 7)}`,
      level: 0,
    }).returning();
    await db.insert(taskAreaMap).values({ taskId: task.id, myAreaId: area.id, source });
    await db.insert(paperTasks).values({ paperId: paper.id, taskId: task.id, isPrimary: true });
    taskIds.push(task.id);
  }
  return taskIds;
}

// split_proposal 인박스 행을 만든다(payload.areaSlug·areaId). splitTaskIds는 새 Area로 옮길 태스크군.
async function makeSplitProposal(
  db: Awaited<ReturnType<typeof createTestDb>>,
  areaSlug: string,
  splitTaskIds: string[],
  dominantName: string,
): Promise<string> {
  const [area] = await db.select().from(myAreas).where(eq(myAreas.slug, areaSlug));
  const [row] = await db.insert(classifyInbox).values({
    kind: "split_proposal",
    payload: { areaSlug, areaId: area.id, splitTaskIds, dominantName },
    status: "pending",
  }).returning();
  return row.id;
}

async function makeMergeProposal(
  db: Awaited<ReturnType<typeof createTestDb>>,
  areaSlug: string,
  neighborSlug: string,
): Promise<string> {
  const [area] = await db.select().from(myAreas).where(eq(myAreas.slug, areaSlug));
  const [row] = await db.insert(classifyInbox).values({
    kind: "merge_proposal",
    payload: { areaSlug, areaId: area.id, neighborSlug },
    status: "pending",
  }).returning();
  return row.id;
}

// F-1 실측: seedMyAreas 직후만으로 이미 AREA_PALETTE 6색이 전부 소진된다(비-misc 7개 중 audio가
// multimodal과 색을 공유 — 6개 고유 색이 6색 팔레트를 정확히 다 씀). 그래서 "성공하는 split" 시나리오를
// 만들려면 먼저 색 자리를 연다 — 대상 외 Area 2개를 merged로 비활성화(활성 비-misc 7→5,
// TOP_CAP=6 이내로도 들어오고 고유 색 2자리도 함께 열린다). foundations·rl-agents는 어느 성공 테스트의
// 분화 대상도 아니라 안전하게 고른다.
async function freeColorSlots(
  db: Awaited<ReturnType<typeof createTestDb>>,
  slugs: string[] = ["foundations", "rl-agents"],
): Promise<void> {
  await db.update(myAreas).set({ status: "merged" }).where(inArray(myAreas.slug, slugs));
}

// ── executeSplit ──────────────────────────────────────────────────────────
describe("executeSplit — 분화 실행", () => {
  it("새 myArea를 만들고 지배 태스크명을 이름으로 쓴다(position 말미)", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    await freeColorSlots(db); // 색 자리 확보(실측: 시드 직후 팔레트 이미 소진) — 활성 비-misc 7→5
    // lm에 5개 태스크 — 그중 2개를 분화
    const taskIds = await seedAreaWithTasks(db, "lm", ["language a", "language b", "reasoning c", "reasoning d", "translation e"]);
    const splitIds = [taskIds[2], taskIds[3]];
    const pid = await makeSplitProposal(db, "lm", splitIds, "reasoning");

    const res = await executeSplit(db, pid);
    expect(res.ok).toBe(true);

    const areasAfter = await db.select().from(myAreas).where(eq(myAreas.status, "active"));
    // 8 시드 - 2 비활성화 + 1 신규 = 7
    expect(areasAfter).toHaveLength(7);
    const created = areasAfter.find((a) => a.name === "reasoning");
    expect(created).toBeDefined();
    // 말미 position — 기존 최대(7, misc)보다 큼
    const maxSeedPos = Math.max(...MY_SEED_POSITIONS);
    expect(created!.position).toBeGreaterThan(maxSeedPos);
  });

  it("지배 태스크군을 새 Area로 재배치하고 source를 보존한다", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    await freeColorSlots(db); // 색 자리 확보(vision은 대상이라 손대지 않음)
    // source=manual 로 매핑 → 재배치 후에도 manual 유지
    const taskIds = await seedAreaWithTasks(db, "vision", ["image a", "image b", "detection c", "detection d"], "manual");
    const splitIds = [taskIds[2], taskIds[3]];
    const pid = await makeSplitProposal(db, "vision", splitIds, "detection");

    await executeSplit(db, pid);

    const [created] = await db.select().from(myAreas).where(eq(myAreas.name, "detection"));
    for (const tid of splitIds) {
      const [map] = await db.select().from(taskAreaMap).where(eq(taskAreaMap.taskId, tid));
      expect(map.myAreaId).toBe(created.id); // 새 Area로 이동
      expect(map.source).toBe("manual"); // source 불변
    }
    // 옮기지 않은 태스크는 원래 vision에 남는다
    const [visionArea] = await db.select().from(myAreas).where(eq(myAreas.slug, "vision"));
    const [stay] = await db.select().from(taskAreaMap).where(eq(taskAreaMap.taskId, taskIds[0]));
    expect(stay.myAreaId).toBe(visionArea.id);
  });

  it("최상위 상한은 6(비-misc)이다 — 7번째 신설은 거부", async () => {
    const db = await createTestDb();
    // 팔레트 소진과 상한 초과를 분리해서 검증하기 위해 seedMyAreas 대신 커스텀(비-팔레트) 색상으로
    // misc 1개 + 비-misc 6개(=TOP_CAP)를 직접 구성한다 — 팔레트 6색은 전부 미사용으로 남아
    // 오직 "상한" 사유로만 거부되는지 확인한다.
    await db.insert(myAreas).values({ slug: "misc", name: "기타", hue: "#6b7280", position: 6, status: "active" });
    for (let i = 0; i < 6; i++) {
      await db.insert(myAreas).values({
        slug: `cap-${i}`, name: `cap ${i}`, hue: `#10101${i}`, position: i, status: "active",
      });
    }
    // 이제 misc 제외 활성 = 6 (TOP_CAP). split 시도는 7번째가 되므로 거부.
    const taskIds = await seedAreaWithTasks(db, "cap-0", ["language a", "reasoning b"]);
    const pid = await makeSplitProposal(db, "cap-0", [taskIds[1]], "reasoning");

    const res = await executeSplit(db, pid);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/상한/); // "상한 6 초과 — 병합 먼저"
    expect(res.error).toMatch(/6/);

    // 새 Area 생성 안 됨
    const created = await db.select().from(myAreas).where(eq(myAreas.name, "reasoning"));
    expect(created).toHaveLength(0);
    // 제안은 여전히 pending
    const [prop] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, pid));
    expect(prop.status).toBe("pending");
  });

  it("팔레트 소진 시 executeSplit은 회색으로 성공하지 않고 거부한다(색 자리 없음)", async () => {
    const db = await createTestDb();
    // 실측(2026-07-25): seedMyAreas 직후만으로 이미 AREA_PALETTE 6색이 전부 소진된다(비-misc 7개 중
    // audio가 multimodal과 색을 공유 — 6개 고유 색이 팔레트 6색을 정확히 다 씀). 색 자리를 별도로
    // 비우지 않고 그대로 split을 시도 — 회색(MISC_HUE)으로 조용히 성공해서는 안 된다.
    await seedMyAreas(db);
    const taskIds = await seedAreaWithTasks(db, "lm", ["language a", "reasoning b"]);
    const pid = await makeSplitProposal(db, "lm", [taskIds[1]], "reasoning");

    const res = await executeSplit(db, pid);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/색 자리/);

    // my_areas가 늘지 않았음(회색 신규 생성 없음) — 시드 8 그대로.
    const allAreas = await db.select().from(myAreas);
    expect(allAreas).toHaveLength(8);
    const created = await db.select().from(myAreas).where(eq(myAreas.name, "reasoning"));
    expect(created).toHaveLength(0);
    // 새로 생긴 회색(MISC_HUE) Area도 없어야 함.
    const grayAreas = allAreas.filter((a) => a.hue === "#6b7280");
    expect(grayAreas).toHaveLength(1); // misc 하나뿐(신규 회색 없음)
  });

  it("실행 후 제안 행이 approved 로 바뀐다", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    await freeColorSlots(db); // 색 자리 확보(generative는 대상이라 손대지 않음)
    const taskIds = await seedAreaWithTasks(db, "generative", ["generation a", "diffusion b"]);
    const pid = await makeSplitProposal(db, "generative", [taskIds[1]], "diffusion");

    await executeSplit(db, pid);
    const [prop] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, pid));
    expect(prop.status).toBe("approved");
  });

  it("paperMyArea 조인이 즉시 새 Area를 반영한다(재배치 논문)", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    await freeColorSlots(db); // 색 자리 확보(lm은 대상이라 손대지 않음)
    const taskIds = await seedAreaWithTasks(db, "lm", ["language a", "reasoning b"]);
    // reasoning b 태스크의 논문 조회
    const [pt] = await db.select().from(paperTasks).where(eq(paperTasks.taskId, taskIds[1]));
    const pid = await makeSplitProposal(db, "lm", [taskIds[1]], "reasoning");

    await executeSplit(db, pid);

    // 조인: paperTasks → taskAreaMap → myAreas 로 새 Area가 잡혀야 함
    const joined = await db
      .select({ areaName: myAreas.name })
      .from(paperTasks)
      .innerJoin(taskAreaMap, eq(taskAreaMap.taskId, paperTasks.taskId))
      .innerJoin(myAreas, eq(myAreas.id, taskAreaMap.myAreaId))
      .where(eq(paperTasks.paperId, pt.paperId));
    expect(joined[0].areaName).toBe("reasoning");
  });

  it("존재하지 않는 제안 id면 에러 반환", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const res = await executeSplit(db, "00000000-0000-0000-0000-000000000000");
    expect(res.ok).toBe(false);
  });
});

// ── executeMerge ────────────────────────────────────────────────────────────
describe("executeMerge — 병합 실행", () => {
  it("위축 Area의 taskAreaMap 전부를 이웃 Area로 옮기고 status=merged", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const audioTasks = await seedAreaWithTasks(db, "audio", ["speech a"]);
    const [lmArea] = await db.select().from(myAreas).where(eq(myAreas.slug, "lm"));
    const pid = await makeMergeProposal(db, "audio", "lm");

    const res = await executeMerge(db, pid);
    expect(res.ok).toBe(true);

    // audio 태스크가 lm으로 이동
    const [map] = await db.select().from(taskAreaMap).where(eq(taskAreaMap.taskId, audioTasks[0]));
    expect(map.myAreaId).toBe(lmArea.id);

    // audio Area는 merged
    const [audioArea] = await db.select().from(myAreas).where(eq(myAreas.slug, "audio"));
    expect(audioArea.status).toBe("merged");
  });

  it("재배치도 source를 보존한다", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const audioTasks = await seedAreaWithTasks(db, "audio", ["speech a"], "manual");
    const pid = await makeMergeProposal(db, "audio", "lm");

    await executeMerge(db, pid);
    const [map] = await db.select().from(taskAreaMap).where(eq(taskAreaMap.taskId, audioTasks[0]));
    expect(map.source).toBe("manual");
  });

  it("멱등 — 이미 merged면 no-op(재호출해도 안전)", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    await seedAreaWithTasks(db, "audio", ["speech a"]);
    const pid = await makeMergeProposal(db, "audio", "lm");

    const first = await executeMerge(db, pid);
    expect(first.ok).toBe(true);
    // 두 번째 호출 — merged 상태이므로 no-op이지만 ok
    const second = await executeMerge(db, pid);
    expect(second.ok).toBe(true);

    const [audioArea] = await db.select().from(myAreas).where(eq(myAreas.slug, "audio"));
    expect(audioArea.status).toBe("merged");
  });

  it("이웃이 없으면(neighborSlug null) 에러 반환", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    await seedAreaWithTasks(db, "audio", ["speech a"]);
    const [area] = await db.select().from(myAreas).where(eq(myAreas.slug, "audio"));
    const [row] = await db.insert(classifyInbox).values({
      kind: "merge_proposal",
      payload: { areaSlug: "audio", areaId: area.id, neighborSlug: null },
      status: "pending",
    }).returning();

    const res = await executeMerge(db, row.id);
    expect(res.ok).toBe(false);
  });

  it("실행 후 제안 행이 approved 로 바뀐다", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    await seedAreaWithTasks(db, "audio", ["speech a"]);
    const pid = await makeMergeProposal(db, "audio", "lm");
    await executeMerge(db, pid);
    const [prop] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, pid));
    expect(prop.status).toBe("approved");
  });
});

// ── computeSplitLine ────────────────────────────────────────────────────────
describe("computeSplitLine — 분화선 결정(결정론)", () => {
  it("편수 내림 → 상위 절반(ceil)이 분화군, 지배명은 1위 태스크", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const [lmArea] = await db.select().from(myAreas).where(eq(myAreas.slug, "lm"));

    // 4개 태스크: A(3편)·B(2편)·C(1편)·D(0편) — 편수 내림 정렬 후 상위 2(ceil(4/2))가 분화군.
    const specs = [
      { name: "task A", papers: 3 },
      { name: "task B", papers: 2 },
      { name: "task C", papers: 1 },
      { name: "task D", papers: 0 },
    ];
    const taskByName = new Map<string, string>();
    for (let i = 0; i < specs.length; i++) {
      const [task] = await db.insert(tasks).values({
        cwcId: `t-csl-${i}`, name: specs[i].name, slug: `csl-task-${i}`, level: 0,
      }).returning();
      taskByName.set(specs[i].name, task.id);
      await db.insert(taskAreaMap).values({ taskId: task.id, myAreaId: lmArea.id, source: "seed" });
      for (let p = 0; p < specs[i].papers; p++) {
        const [paper] = await db.insert(papers).values({ title: `${specs[i].name} paper ${p}` }).returning();
        await db.insert(paperTasks).values({ paperId: paper.id, taskId: task.id, isPrimary: true });
      }
    }

    const line = await computeSplitLine(db, lmArea.id);
    expect(line).not.toBeNull();
    expect(line!.dominantName).toBe("task A");
    expect(line!.splitTaskIds).toHaveLength(2);
    expect(line!.splitTaskIds).toContain(taskByName.get("task A"));
    expect(line!.splitTaskIds).toContain(taskByName.get("task B"));
  });

  it("태스크 1개면 분화 불가(null)", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const [lmArea] = await db.select().from(myAreas).where(eq(myAreas.slug, "lm"));
    const [task] = await db.insert(tasks).values({ cwcId: "t-solo", name: "solo", slug: "solo", level: 0 }).returning();
    await db.insert(taskAreaMap).values({ taskId: task.id, myAreaId: lmArea.id, source: "seed" });
    expect(await computeSplitLine(db, lmArea.id)).toBeNull();
  });
});

// 시드 position 최대값(말미 계산 검증용)
const MY_SEED_POSITIONS = [0, 1, 2, 3, 4, 5, 6, 7];

/**
 * 큐레이터 안전장치(개념 층 스펙 §3.2 K5) — "사용자가 손댄 개념"의 판정 한 벌.
 * 참이면 merge from·rename·discard가 자동 적용 대신 제안으로 강등된다(판정의 소비는 apply.ts).
 *
 * 네 조건이 서로 다른 층에 흩어져 있는 이유: 개념을 만든 주체는 methods.created_by에, 절 편집·잠금은
 * entity_sections/entity_revisions(다형 저장소)에, 개념 이름의 사람 손길은 method_revisions(개념 층
 * 원장)에 남는다. 그 넷을 합치는 자리가 여기 하나여야 "어디를 봐야 사람 흔적인가"가 두 벌이 되지 않는다.
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { entityRevisions, entitySections, methodRevisions, methods } from "@/db/schema";
import { userTouched } from "@/curate/guards";

const seedMethod = async (db: TestDb, slug: string) =>
  (await db.insert(methods).values({ name: slug.toUpperCase(), slug, origin: "auto" }).returning())[0];

describe("userTouched", () => {
  it("흔적이 없으면 false — 자동 적용이 기본 경로다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "a");
    expect(await userTouched(db, m.id)).toBe(false);
  });

  // 최종 리뷰 M2 — 분리 제안 적용이 낳은 자식 개념(proposals.ts: created_by 'user')과 사람이 승격한
  // 개념은 갓 태어나 절도 원장 행도 없다. 세 조건만 보던 구 판정에서는 전부 거짓이라, 다음 회차
  // 큐레이터가 사람이 방금 쪼갠 조각을 자동 병합의 from으로 집어 분리를 조용히 되돌릴 수 있었다.
  it("⓪ 사람이 만든 개념(methods.created_by='user')은 흔적 없이도 자동 대상에서 빠진다", async () => {
    const db = await createTestDb();
    const [mine] = await db.insert(methods)
      .values({ name: "Split Child", slug: "split-child", origin: "auto", createdBy: "user" }).returning();
    expect(await userTouched(db, mine.id)).toBe(true);
    // auto·cwc 생성분은 그대로 자동 경로다(created_by는 origin과 다른 축 — schema.ts methods 도크).
    const [robot] = await db.insert(methods)
      .values({ name: "Auto", slug: "auto-born", origin: "auto", createdBy: "auto" }).returning();
    expect(await userTouched(db, robot.id)).toBe(false);
  });

  it("① 사용자가 잠근 절(entity_sections.lockedAt)", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "a");
    await db.insert(entitySections).values({
      entityKind: "method", entityId: m.id, sectionKey: "definition",
      text: "내가 쓴 정의", actor: "user", lockedAt: new Date("2026-09-01T00:00:00Z"),
    });
    expect(await userTouched(db, m.id)).toBe(true);
  });

  it("① 잠기지 않은 절은 흔적이 아니다 — 잠금 해제(unlockSection)를 되돌리기로 읽지 않는다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "a");
    await db.insert(entitySections).values({
      entityKind: "method", entityId: m.id, sectionKey: "definition", text: "LLM이 쓴 정의", actor: "llm", lockedAt: null,
    });
    expect(await userTouched(db, m.id)).toBe(false);
  });

  it("② 사용자 절 편집 이력(entity_revisions.action='user_edit')", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "a");
    await db.insert(entityRevisions).values({
      entityKind: "method", entityId: m.id, sectionKey: "usage", action: "user_edit", actor: "user",
      before: "옛", after: "새", reason: "내가 고침",
    });
    expect(await userTouched(db, m.id)).toBe(true);
    // 다른 action(create·update·no_change)은 LLM의 흔적이라 게이트가 아니다.
    const n = await seedMethod(db, "b");
    await db.insert(entityRevisions).values({
      entityKind: "method", entityId: n.id, sectionKey: "usage", action: "update", actor: "llm",
      before: null, after: "새", reason: "보강",
    });
    expect(await userTouched(db, n.id)).toBe(false);
  });

  it("③ 사람이 남긴 개념 원장 행(method_revisions.actor='user')", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "a");
    // 원장 픽스처는 R8 형상(rename before/after = {name, aliases} · applied evidence {})으로 심는다.
    await db.insert(methodRevisions).values({
      methodId: m.id, action: "rename", status: "applied", actor: "user",
      before: { name: "옛 이름", aliases: [] }, after: { name: "내가 고친 이름", aliases: [] },
      reason: "사람이 개명", evidence: {},
    });
    expect(await userTouched(db, m.id)).toBe(true);
    // llm 행은 흔적이 아니다 — 그렇지 않으면 첫 자동 병합 뒤 그 개념이 영구히 잠긴다.
    const n = await seedMethod(db, "b");
    await db.insert(methodRevisions).values({
      methodId: n.id, action: "rename", status: "applied", actor: "llm",
      before: { name: "옛", aliases: [] }, after: { name: "새", aliases: ["옛"] },
      reason: "표기 정규화", evidence: {},
    });
    expect(await userTouched(db, n.id)).toBe(false);
  });

  it("다형 표라 kind를 건다 — 같은 uuid를 쓰는 task의 절·이력은 개념의 흔적이 아니다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "a");
    await db.insert(entitySections).values({
      entityKind: "task", entityId: m.id, sectionKey: "definition",
      text: "분야 절", actor: "user", lockedAt: new Date("2026-09-01T00:00:00Z"),
    });
    await db.insert(entityRevisions).values({
      entityKind: "task", entityId: m.id, sectionKey: "usage", action: "user_edit", actor: "user",
      before: null, after: "x", reason: "분야 편집",
    });
    expect(await userTouched(db, m.id)).toBe(false);
  });
});
